import { DurableObject } from 'cloudflare:workers'
import { Table } from '../shared/game'
import { EMPTY_PROFILE, SEAT_LIMIT, cleanName, validSkin } from '../shared/protocol'
import type { Profile } from '../shared/protocol'
import type { Env } from './index'

type Peer = {
  id: string
  sub: string | null
  joined: boolean
  tokens: number
  refill: number
  connected: number
  lastMessage: number
}
const IDLE_MS = 15 * 60_000
const BOT_DELAY_MS = 900

export class Arena extends DurableObject<Env> {
  private table = new Table()
  private peers = new Map<WebSocket, Peer>()
  private timer: ReturnType<typeof setInterval> | null = null
  private botAt = 0

  async getProfile(sub: string): Promise<Profile> {
    return (
      (await this.ctx.storage.get<Profile>(`user:${sub}`)) ?? {
        ...EMPTY_PROFILE,
      }
    )
  }
  async saveSkin(sub: string, skin: number) {
    return this.ctx.storage.transaction(async (tx) => {
      const p = (await tx.get<Profile>(`user:${sub}`)) ?? { ...EMPTY_PROFILE }
      p.skin = skin
      await tx.put(`user:${sub}`, p)
      return p
    })
  }
  async recordResult(sub: string, won: boolean) {
    await this.ctx.storage.transaction(async (tx) => {
      const p = (await tx.get<Profile>(`user:${sub}`)) ?? { ...EMPTY_PROFILE }
      p.games++
      if (won) p.wins++
      await tx.put(`user:${sub}`, p)
    })
  }
  async population() {
    return {
      online: [...this.peers.values()].filter((p) => p.joined).length,
      capacity: SEAT_LIMIT,
    }
  }
  async fetch(request: Request) {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket')
      return new Response('WebSocket required', { status: 426 })
    if (this.peers.size >= SEAT_LIMIT)
      return new Response('Table full', { status: 429 })
    const pair = new WebSocketPair(),
      [client, server] = Object.values(pair)
    server.accept()
    const now = Date.now()
    const peer: Peer = {
      id: crypto.randomUUID(),
      sub: request.headers.get('x-bluff-sub'),
      joined: false,
      tokens: 30,
      refill: now,
      connected: now,
      lastMessage: now,
    }
    this.peers.set(server, peer)
    server.addEventListener('message', (event) =>
      this.message(server, event.data),
    )
    server.addEventListener('close', () => this.remove(server))
    server.addEventListener('error', () => this.remove(server))
    this.send(server, { type: 'welcome', id: peer.id })
    this.start()
    return new Response(null, { status: 101, webSocket: client })
  }
  private message(ws: WebSocket, data: string | ArrayBuffer) {
    const p = this.peers.get(ws)
    if (!p) return
    const now = Date.now()
    p.tokens = Math.min(30, p.tokens + (now - p.refill) * 0.05)
    p.refill = now
    p.lastMessage = now
    if (typeof data !== 'string' || data.length > 512 || --p.tokens < 0) {
      ws.close(1008, 'Input limit')
      this.remove(ws)
      return
    }
    let m: Record<string, unknown>
    try {
      const parsed: unknown = JSON.parse(data)
      if (!parsed || typeof parsed !== 'object') return
      m = parsed as Record<string, unknown>
    } catch {
      return
    }
    if (m.type === 'join' && !p.joined) {
      if (
        !this.table.phase ||
        this.table.phase !== 'lobby' ||
        !this.table.join(
          p.id,
          cleanName(m.name),
          validSkin(m.skin) ? m.skin : 0,
        )
      ) {
        this.send(ws, { type: 'refused', message: 'This table is not open.' })
        ws.close(1008, 'Closed')
        this.remove(ws)
        return
      }
      p.joined = true
      this.broadcast()
      return
    }
    if (!p.joined) return
    if (m.type === 'start') {
      this.apply(() => this.table.start(p.id))
    } else if (m.type === 'again') {
      if (this.table.phase !== 'ended') return
      this.apply(() => this.table.start(p.id))
    } else if (m.type === 'add-bot' || m.type === 'remove-bot') {
      if (this.table.host !== p.id) return
      this.apply(() =>
        m.type === 'add-bot' ? this.table.addBot() : this.table.removeBot(),
      )
    } else if (
      m.type === 'play' ||
      m.type === 'pass' ||
      m.type === 'challenge'
    ) {
      this.apply(() => this.act(p.id, m))
    } else if (m.type === 'ping' && typeof m.at === 'number')
      this.send(ws, { type: 'pong', at: m.at })
  }
  private act(id: string, m: Record<string, unknown>) {
    if (m.type === 'play') return this.table.play(id, m.cards)
    if (m.type === 'pass') return this.table.pass(id)
    if (m.type === 'challenge') return this.table.challenge(id)
    return false
  }
  private apply(mutate: () => boolean) {
    const before = this.table.phase
    if (!mutate()) return
    this.broadcast()
    if (before !== 'ended' && this.table.phase === 'ended') this.recordRound()
  }
  private recordRound() {
    const winner =
      this.table.winner === null ? null : this.table.seats[this.table.winner]
    for (const [ws, p] of this.peers) {
      if (!p.joined || !p.sub) continue
      const won = !!winner && winner.id === p.id
      this.ctx.waitUntil(
        this.env.ARENA.get(this.env.ARENA.idFromName('profiles'))
          .recordResult(p.sub, won)
          .catch(() => this.send(ws, { type: 'save-error' })),
      )
    }
  }
  private send(ws: WebSocket, data: unknown) {
    try {
      ws.send(JSON.stringify(data))
    } catch {
      this.remove(ws)
    }
  }
  private broadcast() {
    for (const [ws, p] of this.peers) {
      if (!p.joined) continue
      this.send(ws, this.table.stateFor(p.id))
    }
  }
  private remove(ws: WebSocket) {
    const p = this.peers.get(ws)
    if (!p) return
    this.peers.delete(ws)
    if (p.joined) this.table.markAway(p.id)
    this.broadcast()
    if (!this.peers.size) {
      if (this.timer) clearInterval(this.timer)
      this.timer = null
      this.table = new Table()
    }
  }
  private start() {
    if (this.timer) return
    this.botAt = 0
    this.timer = setInterval(() => {
      const now = Date.now()
      for (const [ws, p] of this.peers) {
        if (
          (!p.joined && now - p.connected > 15_000) ||
          now - p.lastMessage > IDLE_MS
        ) {
          ws.close(1000, 'Session ended')
          this.remove(ws)
        }
      }
      if (this.table.phase !== 'playing') return
      const seat = this.table.seats[this.table.turn]
      if (!seat?.bot || now < this.botAt) return
      const action = this.table.botAction(seat.id)
      if (!action) return
      this.botAt = now + BOT_DELAY_MS
      this.apply(() => this.act(seat.id, action))
    }, 500)
  }
}
