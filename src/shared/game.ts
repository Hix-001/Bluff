import {
  PLAY_LIMIT,
  RANKS,
  SEAT_LIMIT,
  SUITS,
  cardLabel,
  createDeck,
  rankName,
} from './protocol'
import type { Card, GameState } from './protocol'

export type Seat = {
  id: string
  name: string
  skin: number
  bot: boolean
  connected: boolean
  hand: Card[]
}
export type BotAction =
  | { type: 'play'; cards: number[] }
  | { type: 'pass' }
  | { type: 'challenge' }
const BOT_NAMES = ['Fern', 'Miso', 'Pebble', 'Clover', 'Mochi', 'Fig']
const MAX_LOG = 6

const byCard = (a: Card, b: Card) => a.rank - b.rank || a.suit - b.suit
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/**
 * One table of Bluff, independent of sockets. The server owns every hand and
 * only `stateFor` exposes the viewer's own cards.
 */
export class Table {
  seats: Seat[] = []
  phase: 'lobby' | 'playing' | 'ended' = 'lobby'
  turn = 0
  rank = 0
  pile: Card[] = []
  lastPlay: { seat: number; cards: Card[] } | null = null
  passes = 0
  winner: number | null = null
  log: string[] = []
  private botSeq = 0

  constructor(private random: () => number = Math.random) {}

  get host(): string | null {
    return this.seats.find((s) => !s.bot)?.id ?? this.seats[0]?.id ?? null
  }
  seatIndex(id: string) {
    return this.seats.findIndex((s) => s.id === id)
  }
  private push(line: string) {
    this.log.push(line)
    if (this.log.length > MAX_LOG) this.log.shift()
  }
  join(id: string, name: string, skin: number) {
    if (this.seatIndex(id) >= 0) return true
    if (this.phase !== 'lobby' || this.seats.length >= SEAT_LIMIT) return false
    this.seats.push({ id, name, skin, bot: false, connected: true, hand: [] })
    this.push(`${name} takes a seat.`)
    return true
  }
  leave(id: string) {
    const i = this.seatIndex(id)
    if (i < 0) return false
    this.push(`${this.seats[i].name} leaves the table.`)
    this.seats.splice(i, 1)
    return true
  }
  /** A dropped player keeps their cards and a bot finishes the hand. */
  markAway(id: string) {
    const seat = this.seats[this.seatIndex(id)]
    if (!seat) return false
    if (this.phase === 'lobby') this.seats.splice(this.seatIndex(id), 1)
    else if (!seat.bot) {
      seat.bot = true
      seat.connected = false
      this.push(`${seat.name} leaves. A bot takes the seat.`)
    }
    return true
  }
  addBot() {
    if (this.phase !== 'lobby' || this.seats.length >= SEAT_LIMIT) return false
    const name =
      BOT_NAMES.find((n) => !this.seats.some((s) => s.name === n)) ??
      `Bot ${this.seats.length + 1}`
    const id = `bot-${++this.botSeq}`
    this.seats.push({
      id,
      name,
      skin: (this.seats.length + 2) % 6,
      bot: true,
      connected: true,
      hand: [],
    })
    this.push(`${name} sits down.`)
    return true
  }
  removeBot() {
    if (this.phase !== 'lobby') return false
    const i = this.seats.map((s) => s.bot).lastIndexOf(true)
    if (i < 0) return false
    this.push(`${this.seats[i].name} leaves.`)
    this.seats.splice(i, 1)
    return true
  }
  start(id: string) {
    if ((this.phase !== 'lobby' && this.phase !== 'ended') || this.host !== id)
      return false
    if (this.seats.length < 2) return false
    this.deal()
    return true
  }
  private deal() {
    const deck = createDeck()
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1))
      ;[deck[i], deck[j]] = [deck[j], deck[i]]
    }
    this.seats.forEach((s) => (s.hand = []))
    deck.forEach((card, i) => this.seats[i % this.seats.length].hand.push(card))
    this.seats.forEach((s) => s.hand.sort(byCard))
    this.phase = 'playing'
    this.turn = Math.floor(this.random() * this.seats.length)
    this.rank = 0
    this.pile = []
    this.lastPlay = null
    this.passes = 0
    this.winner = null
    this.log = []
    this.push(
      `All 52 cards are dealt. ${this.seats[this.turn].name} starts with ${rankName(this.rank)}.`,
    )
  }
  reset() {
    this.seats = []
    this.phase = 'lobby'
    this.turn = 0
    this.rank = 0
    this.pile = []
    this.lastPlay = null
    this.passes = 0
    this.winner = null
    this.log = []
  }
  private nextTurn(from: number) {
    return (from + 1) % this.seats.length
  }
  play(id: string, ids: unknown) {
    if (this.phase !== 'playing') return false
    const me = this.seatIndex(id)
    if (me < 0 || me !== this.turn || !Array.isArray(ids)) return false
    if (ids.length < 1 || ids.length > PLAY_LIMIT) return false
    const unique = new Set(ids)
    if (unique.size !== ids.length) return false
    if (!ids.every((v) => Number.isInteger(v))) return false
    const seat = this.seats[me]
    const cards: Card[] = []
    for (const cardId of ids as number[]) {
      const card = seat.hand.find((c) => c.id === cardId)
      if (!card) return false
      cards.push(card)
    }
    seat.hand = seat.hand.filter((c) => !unique.has(c.id))
    this.pile.push(...cards)
    this.lastPlay = { seat: me, cards }
    this.passes = 0
    this.push(
      `${seat.name} plays ${count(cards.length, 'card')} as ${rankName(this.rank)}.`,
    )
    if (!seat.hand.length) {
      this.phase = 'ended'
      this.winner = me
      this.turn = me
      this.push(`${seat.name} has no cards left and wins the hand.`)
      return true
    }
    this.turn = this.nextTurn(me)
    return true
  }
  pass(id: string) {
    if (this.phase !== 'playing' || !this.lastPlay) return false
    const me = this.seatIndex(id)
    if (me < 0 || me !== this.turn) return false
    const last = this.lastPlay.seat
    this.push(`${this.seats[me].name} passes.`)
    this.passes++
    const next = this.nextTurn(me)
    if (next === last) {
      this.pile = []
      this.lastPlay = null
      this.passes = 0
      this.rank = (this.rank + 1) % RANKS.length
      this.turn = this.nextTurn(last)
      this.push(
        `Everyone else passed, so the table is cleared. Now ${rankName(this.rank)}.`,
      )
    } else {
      this.turn = next
    }
    return true
  }
  challenge(id: string) {
    if (this.phase !== 'playing' || !this.lastPlay) return false
    const me = this.seatIndex(id)
    if (me < 0 || me === this.lastPlay.seat) return false
    const caller = this.seats[me]
    const owner = this.seats[this.lastPlay.seat]
    const taken = this.pile.length
    const shown = this.lastPlay.cards.map(cardLabel).join(' ')
    const caught = this.lastPlay.cards.some((c) => c.rank !== this.rank)
    if (caught) {
      owner.hand.push(...this.pile)
      owner.hand.sort(byCard)
      this.pile = []
      this.turn = me
      this.push(
        `${caller.name} calls bluff on ${owner.name} (${shown}). Caught! ${owner.name} takes ${count(taken, 'card')}.`,
      )
    } else {
      caller.hand.push(...this.pile)
      caller.hand.sort(byCard)
      this.pile = []
      this.turn = this.lastPlay.seat
      this.push(
        `${caller.name} calls bluff on ${owner.name} (${shown}). Honest! ${caller.name} takes ${count(taken, 'card')}.`,
      )
    }
    this.lastPlay = null
    this.passes = 0
    return true
  }
  /** A simple but legal opponent: follows when it can, bluffs now and then. */
  botAction(id: string): BotAction | null {
    if (this.phase !== 'playing') return null
    const me = this.seatIndex(id)
    if (me < 0 || me !== this.turn) return null
    const seat = this.seats[me]
    if (this.lastPlay && this.lastPlay.seat !== me) {
      const claimSize = this.lastPlay.cards.length
      const own = seat.hand.filter((c) => c.rank === this.rank).length
      const chance = Math.min(
        0.5,
        0.08 + claimSize * 0.11 + (own === 0 ? 0.14 : 0),
      )
      if (this.random() < chance) return { type: 'challenge' }
    }
    const matching = seat.hand.filter((c) => c.rank === this.rank)
    if (matching.length) {
      const many = matching.length > 1 && this.random() < 0.5
      const take = many
        ? Math.min(matching.length, 2)
        : Math.min(matching.length, 1)
      return { type: 'play', cards: matching.slice(0, take).map((c) => c.id) }
    }
    if (this.pile.length && this.random() < 0.12) return { type: 'pass' }
    const low = [...seat.hand].sort(byCard)
    const take = Math.min(low.length, this.random() < 0.6 ? 1 : 2)
    return { type: 'play', cards: low.slice(0, take).map((c) => c.id) }
  }
  stateFor(id: string): GameState {
    const me = this.seatIndex(id)
    const visible = (seat: Seat, i: number): GameState['seats'][number] => ({
      id: seat.id,
      name: seat.name,
      skin: seat.skin,
      bot: seat.bot,
      connected: seat.connected,
      cards: seat.hand.length,
      turn: this.phase === 'playing' && i === this.turn,
      host: seat.id === this.host,
    })
    const last = this.lastPlay ? this.seats[this.lastPlay.seat] : null
    return {
      type: 'state',
      phase: this.phase,
      you: id,
      seats: this.seats.map(visible),
      hand: me >= 0 ? [...this.seats[me].hand] : [],
      turn:
        this.phase !== 'lobby' && this.seats[this.turn]
          ? this.seats[this.turn].id
          : null,
      rank: this.rank,
      pile: this.pile.length,
      claim:
        this.lastPlay && last
          ? {
              by: last.id,
              name: last.name,
              count: this.lastPlay.cards.length,
              rank: this.rank,
            }
          : null,
      canChallenge: !!last && last.id !== id && this.phase === 'playing',
      host: this.host,
      winner:
        this.winner !== null && this.seats[this.winner]
          ? {
              id: this.seats[this.winner].id,
              name: this.seats[this.winner].name,
            }
          : null,
      log: [...this.log],
      capacity: SEAT_LIMIT,
    }
  }
}

export { SUITS, RANKS }
