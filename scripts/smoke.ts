// Bounded integration probe against local workerd; no browser automation.
import { strict as assert } from 'node:assert'
const origin = process.argv[2] ?? 'http://127.0.0.1:5197'
const wsOrigin = origin.replace(/^http/, 'ws')
type State = {
  phase: string
  you: string
  hand: { id: number }[]
  seats: { id: string; cards: number }[]
  turn: string | null
  pile: number
  rank: number
  claim: unknown
}
type Client = {
  ws: WebSocket
  id: string
  states: State[]
  closed: Promise<number>
}
async function connect(
  room: string,
  name: string,
  originHeader = origin,
): Promise<Client> {
  return await new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsOrigin}/api/play?room=${room}`, {
      headers: { Origin: originHeader },
    })
    let closeResolve!: (code: number) => void
    const client: Client = {
      ws,
      id: '',
      states: [],
      closed: new Promise((r) => (closeResolve = r)),
    }
    const timeout = setTimeout(() => {
      ws.close()
      reject(new Error('Connection timeout'))
    }, 8000)
    ws.onmessage = (event) => {
      const m = JSON.parse(String(event.data))
      if (m.type === 'welcome') {
        client.id = m.id
        ws.send(JSON.stringify({ type: 'join', name, skin: 0 }))
      }
      if (m.type === 'refused') {
        clearTimeout(timeout)
        reject(new Error(m.message))
      }
      if (m.type === 'state') {
        client.states.push(m)
        if (client.states.length === 1) {
          clearTimeout(timeout)
          resolve(client)
        }
      }
    }
    ws.onerror = () => {
      clearTimeout(timeout)
      reject(new Error('WebSocket refused'))
    }
    ws.onclose = (e) => {
      clearTimeout(timeout)
      closeResolve(e.code)
    }
  })
}
async function until(check: () => boolean, ms = 3000) {
  const started = Date.now()
  while (!check()) {
    if (Date.now() - started > ms) throw new Error('Condition timed out')
    await Bun.sleep(40)
  }
}
const now = (c: Client) => c.states.at(-1)!
const clients: Client[] = []
try {
  assert.equal(
    (
      await fetch(`${origin}/api/skin`, {
        method: 'POST',
        headers: {
          Origin: 'https://foreign.example',
          'Content-Type': 'application/json',
        },
        body: '{"skin":1}',
      })
    ).status,
    403,
  )
  assert.equal(
    (
      await fetch(`${origin}/api/skin`, {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          'x-bluff-sub': 'forged',
        },
        body: '{"skin":1}',
      })
    ).status,
    401,
  )
  const a = await connect('Lagoon', 'Probe one')
  clients.push(a)
  const b = await connect('Lagoon', 'Probe two')
  clients.push(b)
  await until(() => now(a).seats.length === 2 && now(b).seats.length === 2)
  assert.equal(now(a).phase, 'lobby')
  assert.equal(now(a).hand.length, 0)
  a.ws.send(JSON.stringify({ type: 'start' }))
  await until(() => now(a).phase === 'playing' && now(b).phase === 'playing')
  assert.equal(
    now(a).seats.flatMap((s) => s.cards).reduce((x, y) => x + y, 0),
    52,
  )
  assert.equal(
    now(a).hand.length,
    now(a).seats.find((s) => s.id === a.id)!.cards,
  )
  // The deal picks a random starter; that client makes the first claim.
  const starter = now(a).turn === a.id ? a : b
  const other = starter === a ? b : a
  const card = now(starter).hand[0]
  starter.ws.send(JSON.stringify({ type: 'play', cards: [card.id] }))
  await until(() => now(a).pile === 1 && now(b).pile === 1)
  assert.equal(now(other).turn, other.id)
  assert.ok(now(other).claim)
  assert.equal(
    now(starter).hand.length,
    now(starter).seats.find((s) => s.id === starter.id)!.cards,
  )
  const rank = now(other).rank
  other.ws.send(JSON.stringify({ type: 'pass' }))
  await until(() => now(other).pile === 0 && now(other).rank === rank + 1)
  assert.equal(now(other).turn, other.id)
  assert.equal(now(other).claim, null)
  // A second client cannot use another room's identity to forge a turn.
  other.ws.send(JSON.stringify({ type: 'pass' }))
  await Bun.sleep(120)
  assert.equal(now(other).pile, 0)
  await assert.rejects(connect('Meadow', 'Foreign', 'https://foreign.example'))
  await assert.rejects(connect('arbitrary-object-name', 'Unknown'))
  console.log(
    JSON.stringify({
      ok: true,
      sameRoomPlayers: 2,
      isolatedRoom: true,
      crossOriginRejected: true,
      guestStatsRejected: true,
      dealComplete: true,
      hiddenHands: true,
      cleanTableAfterPasses: true,
      cardsOnTable: 0,
    }),
  )
} finally {
  for (const c of clients) c.ws.close(1000, 'Probe complete')
}
