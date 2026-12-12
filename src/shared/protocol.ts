export const ROOMS = ['Meadow', 'Lagoon', 'Dusk'] as const
export const SEAT_LIMIT = 6
export const PLAY_LIMIT = 4
export const SKINS = [
  { name: 'Mint', light: '#defee7', main: '#9fdfbd', dark: '#4c9f83' },
  { name: 'Tide', light: '#d6f3ff', main: '#89c7e7', dark: '#4a81b8' },
  { name: 'Peach', light: '#fff0d7', main: '#efb58e', dark: '#b87461' },
  { name: 'Lilac', light: '#f5e5ff', main: '#c3aceb', dark: '#8265b2' },
  { name: 'Honey', light: '#fff5c2', main: '#e9d177', dark: '#b4934b' },
  { name: 'Rose', light: '#ffe3ee', main: '#e7a2bc', dark: '#a55f86' },
] as const
export const RANKS = [
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '10',
  'J',
  'Q',
  'K',
  'A',
] as const
export const SUITS = ['♠', '♥', '♦', '♣'] as const
export const RANK_NAMES = [
  'Twos',
  'Threes',
  'Fours',
  'Fives',
  'Sixes',
  'Sevens',
  'Eights',
  'Nines',
  'Tens',
  'Jacks',
  'Queens',
  'Kings',
  'Aces',
] as const

export type Card = { id: number; rank: number; suit: number }
export type SeatView = {
  id: string
  name: string
  skin: number
  bot: boolean
  connected: boolean
  cards: number
  turn: boolean
  host: boolean
}
export type Claim = { by: string; name: string; count: number; rank: number }
export type GameState = {
  type: 'state'
  phase: 'lobby' | 'playing' | 'ended'
  you: string
  seats: SeatView[]
  hand: Card[]
  turn: string | null
  rank: number
  pile: number
  claim: Claim | null
  canChallenge: boolean
  host: string | null
  winner: { id: string; name: string } | null
  log: string[]
  capacity: number
}
export type Profile = { games: number; wins: number; skin: number }
export const EMPTY_PROFILE: Profile = { games: 0, wins: 0, skin: 0 }

export function createDeck(): Card[] {
  const deck: Card[] = []
  for (let suit = 0; suit < SUITS.length; suit++)
    for (let rank = 0; rank < RANKS.length; rank++)
      deck.push({ id: suit * RANKS.length + rank, rank, suit })
  return deck
}
export function cardLabel(card: Card) {
  return `${RANKS[card.rank]}${SUITS[card.suit]}`
}
export function rankName(rank: number) {
  return RANK_NAMES[rank] ?? RANK_NAMES[0]
}
export function cleanName(value: unknown) {
  return typeof value === 'string'
    ? value
        .replace(/[\p{C}<>]/gu, '')
        .trim()
        .slice(0, 18) || 'Player'
    : 'Player'
}
export function validSkin(value: unknown): value is number {
  return (
    Number.isInteger(value) &&
    (value as number) >= 0 &&
    (value as number) < SKINS.length
  )
}
