import { describe, expect, test } from 'bun:test'
import { Table } from '../src/shared/game'
import { createDeck, PLAY_LIMIT, RANKS, SUITS } from '../src/shared/protocol'
import type { Card } from '../src/shared/protocol'

function seeded(seed = 42) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
}
function tableWith(players = 3) {
  const t = new Table(seeded())
  for (let i = 0; i < players; i++) t.join(`p${i}`, `P${i}`, i % 6)
  expect(t.start('p0')).toBe(true)
  return t
}
function cardsOf(rank: number, n: number): Card[] {
  return createDeck()
    .filter((c) => c.rank === rank)
    .slice(0, n)
}
function press(t: Table, id: string) {
  const action = t.botAction(id)
  expect(action).not.toBeNull()
  if (!action) return
  if (action.type === 'play') expect(t.play(id, action.cards)).toBe(true)
  else if (action.type === 'pass') expect(t.pass(id)).toBe(true)
  else expect(t.challenge(id)).toBe(true)
}

describe('dealing', () => {
  test('deals a complete 52-card deck to every seat', () => {
    for (const players of [2, 3, 4, 5, 6]) {
      const t = tableWith(players)
      const hands = t.seats.flatMap((s) => s.hand)
      expect(hands.length).toBe(52)
      expect(new Set(hands.map((c) => c.id)).size).toBe(52)
      for (const seat of t.seats)
        expect(Math.abs(seat.hand.length - 52 / players)).toBeLessThan(1)
      expect(t.phase).toBe('playing')
      expect(t.pile.length).toBe(0)
      expect(t.rank).toBe(0)
    }
  })
  test('a lobby needs two players and only the host can start', () => {
    const t = new Table(seeded())
    t.join('a', 'A', 0)
    expect(t.start('a')).toBe(false)
    t.addBot()
    expect(t.start('a')).toBe(true)
    const t2 = new Table(seeded())
    t2.join('a', 'A', 0)
    t2.join('b', 'B', 1)
    expect(t2.start('b')).toBe(false)
    expect(t2.start('a')).toBe(true)
  })
  test('state hides every hand but your own', () => {
    const t = tableWith(3)
    const mine = t.stateFor('p1')
    expect(mine.hand).toEqual(t.seats[1].hand)
    const other = t.seats[0].hand.map((c) => c.id)
    expect(mine.hand.some((c) => other.includes(c.id))).toBe(false)
    expect(mine.seats[0].cards).toBe(t.seats[0].hand.length)
  })
})

describe('turns and claims', () => {
  test('playing cards moves them to the table and passes the turn', () => {
    const t = tableWith(3)
    t.turn = 0
    const card = t.seats[0].hand[0]
    expect(t.play('p0', [card.id])).toBe(true)
    expect(t.pile.length).toBe(1)
    expect(t.seats[0].hand.some((c) => c.id === card.id)).toBe(false)
    expect(t.turn).toBe(1)
    expect(t.lastPlay?.seat).toBe(0)
    expect(t.stateFor('p1').claim).toMatchObject({
      by: 'p0',
      count: 1,
      rank: 0,
    })
  })
  test('rejects cards you do not hold, too many cards and out-of-turn plays', () => {
    const t = tableWith(3)
    t.turn = 0
    const ids = t.seats[1].hand.slice(0, 1).map((c) => c.id)
    expect(t.play('p0', ids)).toBe(false)
    expect(t.play('p1', [t.seats[1].hand[0].id])).toBe(false)
    expect(t.play('p0', [])).toBe(false)
    expect(
      t.play(
        'p0',
        t.seats[0].hand.slice(0, PLAY_LIMIT + 1).map((c) => c.id),
      ),
    ).toBe(false)
    expect(t.play('p0', [t.seats[0].hand[0].id, t.seats[0].hand[0].id])).toBe(
      false,
    )
  })
  test('a full round of passes clears the table and raises the rank', () => {
    const t = tableWith(3)
    t.turn = 0
    expect(
      t.play('p0', [t.seats[0].hand[0].id]),
    ).toBe(true)
    expect(t.pass('p1')).toBe(true)
    expect(t.pass('p2')).toBe(true)
    expect(t.pile.length).toBe(0)
    expect(t.lastPlay).toBeNull()
    expect(t.rank).toBe(1)
    expect(t.turn).toBe(1)
    expect(t.passes).toBe(0)
  })
})

describe('bluff calls', () => {
  test('a caught lie sends the whole table back to the liar', () => {
    const t = tableWith(2)
    t.turn = 0
    t.rank = 0
    const lie = t.seats[0].hand.find((c) => c.rank !== 0)!
    const before = t.seats[0].hand.length
    expect(t.play('p0', [lie.id])).toBe(true)
    expect(t.challenge('p1')).toBe(true)
    expect(t.seats[0].hand.length).toBe(before)
    expect(t.seats[1].hand.length).toBe(26)
    expect(t.pile.length).toBe(0)
    expect(t.turn).toBe(1)
    expect(t.log.join(' ')).toContain('Caught')
  })
  test('a wrong call sends the table to the caller and the turn back', () => {
    const t = tableWith(2)
    t.turn = 0
    t.rank = 0
    const honest = t.seats[0].hand.find((c) => c.rank === 0)!
    expect(t.play('p0', [honest.id])).toBe(true)
    expect(t.challenge('p1')).toBe(true)
    expect(t.seats[0].hand.some((c) => c.id === honest.id)).toBe(false)
    expect(t.seats[1].hand.length).toBe(27)
    expect(t.turn).toBe(0)
    expect(t.log.join(' ')).toContain('Honest')
  })
  test('the last player cannot call bluff on themselves', () => {
    const t = tableWith(2)
    t.turn = 0
    expect(t.play('p0', [t.seats[0].hand[0].id])).toBe(true)
    expect(t.challenge('p0')).toBe(false)
    expect(t.challenge('p1')).toBe(true)
  })
})

describe('winning', () => {
  test('emptying your hand ends the hand', () => {
    const t = tableWith(2)
    t.turn = 0
    t.rank = 0
    const one = t.seats[0].hand.find((c) => c.rank === 0)!
    t.seats[0].hand = [one]
    expect(t.play('p0', [one.id])).toBe(true)
    expect(t.phase).toBe('ended')
    expect(t.winner).toBe(0)
    expect(t.stateFor('p1').winner).toEqual({ id: 'p0', name: 'P0' })
  })
  test('a host can deal another hand after a win', () => {
    const t = tableWith(2)
    t.turn = 0
    t.seats[0].hand = [cardsOf(0, 1)[0]]
    expect(t.play('p0', [t.seats[0].hand[0].id])).toBe(true)
    expect(t.start('p1')).toBe(false)
    expect(t.start('p0')).toBe(true)
    expect(t.phase).toBe('playing')
    expect(t.pile.length).toBe(0)
    expect(t.seats.flatMap((s) => s.hand).length).toBe(52)
  })
})

test('bots finish a hand with legal moves', () => {
  const t = tableWith(3)
  t.seats.forEach((s) => (s.bot = true))
  let moves = 0
  while (t.phase === 'playing' && moves < 400) {
    press(t, t.seats[t.turn].id)
    moves++
  }
  expect(t.phase).toBe('ended')
  expect(t.winner).not.toBeNull()
  expect(t.seats[t.winner!].hand.length).toBe(0)
  expect(moves).toBeLessThan(400)
})

test('deck helper matches the ranks and suits', () => {
  const deck = createDeck()
  expect(deck.length).toBe(52)
  expect(RANKS.length).toBe(13)
  expect(SUITS.length).toBe(4)
  expect(new Set(deck.map((c) => `${c.rank}-${c.suit}`)).size).toBe(52)
})
