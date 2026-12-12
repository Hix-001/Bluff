import '@fontsource-variable/dm-sans'
import '@fontsource-variable/space-grotesk'
import './style.css'
import {
  PLAY_LIMIT,
  RANKS,
  ROOMS,
  SKINS,
  SUITS,
  rankName,
  validSkin,
} from '../shared/protocol'
import type { Card, GameState, Profile } from '../shared/protocol'

const icons = {
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  chevron: '<path d="m8 10 4 4 4-4"/>',
  sound:
    '<path d="m11 5-6 4H2v6h3l6 4V5Zm4 3a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
  mute: '<path d="m11 5-6 4H2v6h3l6 4V5Zm5 4 6 6m0-6-6 6"/>',
  link: '<path d="m10 13 4-4m-7 1-2 2a4 4 0 0 0 6 6l2-2m-2-8 2-2a4 4 0 0 1 6 6l-2 2"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.7 2.2c-.8.5-1.2 1-1.2 2M12 17h.01"/>',
  trophy:
    '<path d="M8 3h8v6a4 4 0 0 1-8 0V3Zm0 2H4v3a4 4 0 0 0 4 4m8-7h4v3a4 4 0 0 1-4 4m-4 1v6m-4 2h8"/>',
  cards:
    '<rect x="8" y="3" width="12" height="17" rx="2"/><path d="M16 7h.01M4 7v12a2 2 0 0 0 2 2h9"/>',
}
const icon = (name: keyof typeof icons) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`
const $ = <T extends HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!
function stored<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback
  } catch {
    return fallback
  }
}
function store(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {}
}

let skin = stored('bluff-skin', 0)
if (!validSkin(skin)) skin = 0
let soundEnabled = stored('bluff-sound', false)
let profile: Profile | null = null
let user: { name: string } | null = null
let room: string = new URL(location.href).searchParams.get('room') ?? ROOMS[0]
if (!(ROOMS as readonly string[]).includes(room)) room = ROOMS[0]
let socket: WebSocket | null = null
let mode: 'menu' | 'connecting' | 'game' = 'menu'
let state: GameState | null = null
let selected = new Set<number>()
let audio: AudioContext | null = null
let roomCounts: { name: string; online: number; capacity: number }[] = []
let connectionTimeout: ReturnType<typeof setTimeout> | null = null

$('#app').innerHTML = `
  <header class="topbar">
    <a class="brand" href="/" aria-label="Bluff home"><img src="/favicon.svg" alt=""/><span>bluff</span></a>
    <div class="top-actions">
      <button id="rules" class="icon-button" aria-label="How to play" title="How to play">${icon('help')}</button>
      <button id="sound" class="icon-button" aria-label="Enable sound" aria-pressed="false"></button>
      <button id="account" class="text-button" hidden></button>
      <a class="text-button" id="signin" href="/auth/freebuff/signin?returnTo=/" hidden>Sign in ${icon('arrow')}</a>
    </div>
  </header>

  <main id="menu" class="menu">
    <div class="wordmark" aria-label="Bluff">bluff<span class="wordmark-dot"></span></div>
    <p class="tagline">A card game of nerve. Lie well.</p>
    <form id="join-form" class="join-form">
      <div class="skin-picker" role="group" aria-label="Your color">${SKINS.map((s, i) => `<button type="button" class="swatch ${i === skin ? 'selected' : ''}" style="--swatch:${s.main}" data-skin="${i}" aria-label="${s.name}" aria-pressed="${i === skin}" title="${s.name}"><span></span></button>`).join('')}</div>
      <label class="sr-only" for="name">Your name</label><input id="name" maxlength="18" placeholder="Your name" autocomplete="nickname" spellcheck="false" />
      <div class="hero-actions">
        <button id="play-button" class="primary" type="submit"><span>Create Match</span>${icon('arrow')}</button>
        <button id="join-button" class="secondary" type="button"><span>Join Match</span>${icon('arrow')}</button>
      </div>
      <div class="room-row"><span class="live-dot"></span><label for="room" class="sr-only">Room</label><select id="room">${ROOMS.map((r) => `<option value="${r}" ${r === room ? 'selected' : ''}>${r}</option>`).join('')}</select>${icon('chevron')}<span id="population"></span></div>
      <p id="error" class="error" role="alert" hidden></p>
    </form>
    <button id="menu-invite" class="text-button invite-link">Invite a friend ${icon('link')}</button>
  </main>

  <section id="game" class="game" hidden aria-label="Bluff table">
    <div class="table">
      <div class="table-head">
        <div class="room-label"><span class="live-dot"></span><span id="room-label"></span><span id="online"></span></div>
        <div id="rank-display" class="rank-display" hidden><span>Round rank</span><strong id="rank">Twos</strong></div>
        <button id="leave" class="icon-button" aria-label="Leave the table" title="Leave the table">${icon('close')}</button>
      </div>
      <div id="seats" class="seats"></div>
      <div id="center" class="center">
        <div id="pile" class="pile"></div>
        <div id="claim" class="claim" aria-live="polite"></div>
        <div id="lobby-controls" class="lobby-controls" hidden>
          <p id="lobby-note" class="muted"></p>
          <button id="start" class="primary"><span>Start game</span>${icon('arrow')}</button>
          <div class="lobby-links">
            <button id="add-bot" class="text-button">Add a bot</button>
            <button id="remove-bot" class="text-button" hidden>Remove a bot</button>
          </div>
        </div>
      </div>
      <ol id="log" class="log" aria-live="polite"></ol>
    </div>
    <footer class="hand-bar">
      <div class="hand-head"><span>Your hand</span><span id="turn-hint"></span></div>
      <div id="hand" class="hand" role="group" aria-label="Your cards"></div>
      <div class="actions">
        <button id="challenge" class="challenge" disabled>Bluff!</button>
        <button id="card-play" class="primary" disabled><span>Play</span></button>
        <button id="pass" class="text-button" disabled>Pass</button>
      </div>
    </footer>
  </section>

  <section class="overlay" id="result" role="dialog" aria-modal="true" aria-labelledby="result-title" hidden>
    <div class="result-card">
      <div class="result-orbit">${icon('trophy')}</div>
      <h1 id="result-title">Hand over.</h1>
      <p id="result-text" class="result-text"></p>
      <div class="result-stats" id="result-stats"></div>
      <button id="again" class="primary"><span>Play again</span>${icon('arrow')}</button>
      <button id="back" class="text-button">Back to lobby</button>
    </div>
  </section>

  <section class="overlay" id="rules-dialog" role="dialog" aria-modal="true" aria-labelledby="rules-title" hidden>
    <div class="result-card rules-card">
      <button id="close-rules" class="icon-button close-dialog" aria-label="Close rules">${icon('close')}</button>
      <h2 id="rules-title">How to play</h2>
      <ol class="rules">
        <li>One 52-card deck is dealt to every player.</li>
        <li>On your turn, put 1 to 4 cards face down and call them the round rank.</li>
        <li>You may lie. Any other player can shout <strong>Bluff</strong> on the last play.</li>
        <li>Caught lying? You take the whole table. Wrong call? The caller takes it.</li>
        <li>If everyone else passes, the table is cleared and the rank goes up.</li>
        <li>Be the first to empty your hand to win.</li>
      </ol>
      <button id="rules-got" class="primary">Got it</button>
    </div>
  </section>

  <div id="toast" class="toast" role="status" hidden></div>
`

$('#name').setAttribute('value', stored('bluff-name', ''))

function updateBest() {
  const stats = $('#result-stats')
  stats.replaceChildren()
  if (!profile) return
  for (const [label, value] of [
    ['Wins', profile.wins],
    ['Games', profile.games],
  ] as const) {
    const box = document.createElement('div')
    const strong = document.createElement('strong')
    const span = document.createElement('span')
    strong.textContent = value.toLocaleString()
    span.textContent = label
    box.append(strong, span)
    stats.append(box)
  }
}

function tone(frequency: number, duration = 0.08) {
  if (!soundEnabled) return
  try {
    audio ??= new AudioContext()
    if (audio.state === 'suspended') void audio.resume()
    const oscillator = audio.createOscillator(),
      gain = audio.createGain(),
      now = audio.currentTime
    oscillator.type = 'triangle'
    oscillator.frequency.setValueAtTime(frequency, now)
    oscillator.frequency.exponentialRampToValueAtTime(
      frequency * 1.3,
      now + duration,
    )
    gain.gain.setValueAtTime(0.03, now)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration)
    oscillator.connect(gain)
    gain.connect(audio.destination)
    oscillator.start(now)
    oscillator.stop(now + duration)
  } catch {}
}
function soundUI() {
  $('#sound').innerHTML = icon(soundEnabled ? 'sound' : 'mute')
  $('#sound').setAttribute('aria-pressed', String(soundEnabled))
  $('#sound').setAttribute(
    'aria-label',
    soundEnabled ? 'Mute sound' : 'Enable sound',
  )
}
soundUI()
$('#sound').onclick = () => {
  soundEnabled = !soundEnabled
  store('bluff-sound', soundEnabled)
  soundUI()
  tone(440)
}
let toastTimer: ReturnType<typeof setTimeout>
function toast(text: string) {
  $('#toast').textContent = text
  $('#toast').hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    $('#toast').hidden = true
  }, 2600)
}
function chooseSkin(next: number) {
  skin = next
  store('bluff-skin', skin)
  document.querySelectorAll<HTMLButtonElement>('[data-skin]').forEach((b) => {
    const on = Number(b.dataset.skin) === skin
    b.classList.toggle('selected', on)
    b.setAttribute('aria-pressed', String(on))
  })
  if (user && state)
    void fetch('/api/skin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ skin }),
    }).catch(() => {})
}
document.querySelectorAll<HTMLButtonElement>('[data-skin]').forEach(
  (b) =>
    (b.onclick = () => {
      chooseSkin(Number(b.dataset.skin))
      tone(360 + skin * 40)
    }),
)
async function session() {
  try {
    const response = await fetch('/api/session')
    if (!response.ok) return
    const data = (await response.json()) as {
      user: typeof user
      profile: Profile | null
      authAvailable: boolean
    }
    user = data.user
    profile = data.profile
    $('#signin').hidden = !!user || !data.authAvailable
    $('#account').hidden = !user
    if (user) {
      $('#account').textContent = user.name
      if (!$('#name').getAttribute('value'))
        $<HTMLInputElement>('#name').value = user.name.slice(0, 18)
    }
    if (profile && validSkin(profile.skin)) chooseSkin(profile.skin)
    updateBest()
  } catch {}
}
void session()
$('#account').onclick = () => {
  if (!profile) return
  toast(`${user?.name ?? 'You'}: ${profile.wins} wins in ${profile.games} games`)
}
async function population() {
  if (mode === 'game' || document.hidden) return
  try {
    const r = await fetch('/api/rooms')
    if (r.ok) {
      roomCounts = await r.json()
      renderPopulation()
    }
  } catch {
    $('#population').textContent = ''
  }
}
function renderPopulation() {
  const p = roomCounts.find((r) => r.name === room)
  $('#population').textContent = p ? `${p.online} of ${p.capacity} seated` : ''
}
void population()
const populationTimer = setInterval(population, 15000)
$<HTMLSelectElement>('#room').onchange = (e) => {
  room = (e.target as HTMLSelectElement).value
  renderPopulation()
}
async function invite() {
  const url = new URL(location.origin)
  url.searchParams.set('room', room)
  try {
    await navigator.clipboard.writeText(url.href)
    toast('Invite link copied')
  } catch {
    toast('Copy the address bar to invite a friend')
  }
}
$('#menu-invite').onclick = invite
function send(value: unknown) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(value))
}
function disconnect() {
  if (connectionTimeout) clearTimeout(connectionTimeout)
  const old = socket
  socket = null
  old?.close(1000, 'Leaving')
}
function enterGame() {
  mode = 'game'
  if (connectionTimeout) clearTimeout(connectionTimeout)
  $('#menu').hidden = true
  $('#game').hidden = false
  $('.topbar').classList.add('playing')
  tone(300, 0.2)
}
function backToMenu(message?: string) {
  mode = 'menu'
  disconnect()
  state = null
  selected.clear()
  $('#game').hidden = true
  $('#menu').hidden = false
  $('#result').hidden = true
  $('#rules-dialog').hidden = true
  $('.topbar').classList.remove('playing')
  setJoinBusy(false)
  if (message) {
    $('#error').textContent = message
    $('#error').hidden = false
  }
  updateBest()
  void population()
  void session()
  $('#name').focus()
}
function setJoinBusy(busy: boolean, active?: 'create' | 'join') {
  const create = $<HTMLButtonElement>('#play-button')
  const join = $<HTMLButtonElement>('#join-button')
  create.disabled = busy
  join.disabled = busy
  create.querySelector('span')!.textContent =
    busy && active === 'create' ? 'Creating…' : 'Create Match'
  join.querySelector('span')!.textContent =
    busy && active === 'join' ? 'Joining…' : 'Join Match'
}
function play(source: 'create' | 'join' = 'create') {
  if (mode === 'connecting' || mode === 'game') return
  disconnect()
  $('#error').hidden = true
  $('#result').hidden = true
  const name = $<HTMLInputElement>('#name').value.trim() || 'Player'
  store('bluff-name', name)
  mode = 'connecting'
  setJoinBusy(true, source)
  const url = new URL('/api/play', location.origin)
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  url.searchParams.set('room', room)
  const ws = new WebSocket(url)
  socket = ws
  connectionTimeout = setTimeout(() => {
    if (socket === ws && mode === 'connecting')
      backToMenu('Could not reach the table. Try again.')
  }, 10000)
  ws.onmessage = (event) => {
    if (socket !== ws) return
    let m: any
    try {
      m = JSON.parse(event.data)
    } catch {
      return
    }
    if (m.type === 'welcome') send({ type: 'join', name, skin })
    else if (m.type === 'state') receive(m as GameState)
    else if (m.type === 'refused') backToMenu(m.message ?? 'The table is not open.')
    else if (m.type === 'pong')
      $('#online').title = `${Math.max(1, Math.round(performance.now() - m.at))} ms`
    else if (m.type === 'save-error') toast('Your stats could not be saved.')
  }
  ws.onclose = () => {
    if (socket === ws && (mode === 'game' || mode === 'connecting'))
      backToMenu('Connection lost. Take a seat again.')
  }
  ws.onerror = () => {
    if (socket === ws) backToMenu('Table unavailable or full. Try another room.')
  }
}
$('#join-form').onsubmit = (e) => {
  e.preventDefault()
  play('create')
}
$('#join-button').onclick = () => play('join')
$('#again').onclick = () => send({ type: 'again' })
$('#back').onclick = () => backToMenu()
$('#leave').onclick = () => backToMenu()
$('#start').onclick = () => send({ type: 'start' })
$('#add-bot').onclick = () => send({ type: 'add-bot' })
$('#remove-bot').onclick = () => send({ type: 'remove-bot' })
function openRules() {
  $('#rules-dialog').hidden = false
  $('#rules-got').focus()
}
$('#rules').onclick = openRules
$('#rules-got').onclick = () => {
  $('#rules-dialog').hidden = true
}
$('#close-rules').onclick = () => {
  $('#rules-dialog').hidden = true
}

function receive(next: GameState) {
  const previous = state
  state = next
  if (mode === 'connecting') enterGame()
  for (const id of selected)
    if (!next.hand.some((c) => c.id === id)) selected.delete(id)
  render()
  const latest = next.log.at(-1)
  if (latest && latest !== previous?.log.at(-1)) {
    const caught = latest.includes('Caught') || latest.includes('Honest')
    tone(caught ? (latest.includes('Caught') ? 560 : 260) : 420)
  }
  if (next.phase === 'ended' && previous?.phase !== 'ended') showResult()
  if (next.phase !== 'ended') $('#result').hidden = true
}

function seatName(id: string) {
  return state?.seats.find((s) => s.id === id)?.name ?? 'Player'
}
function renderSeats(s: GameState) {
  const seats = $('#seats')
  seats.replaceChildren()
  for (const seat of s.seats) {
    const el = document.createElement('div')
    el.className = 'seat'
    if (seat.turn) el.classList.add('turn')
    if (seat.id === s.you) el.classList.add('you')
    if (seat.bot) el.classList.add('bot')
    if (!seat.connected && !seat.bot) el.classList.add('offline')
    el.style.setProperty('--seat', SKINS[seat.skin].main)
    const dot = document.createElement('i')
    dot.className = 'seat-dot'
    const text = document.createElement('div')
    const name = document.createElement('strong')
    name.textContent = seat.name
    const meta = document.createElement('span')
    meta.textContent =
      s.phase === 'lobby'
        ? seat.host
          ? 'host'
          : 'ready'
        : `${seat.cards} card${seat.cards === 1 ? '' : 's'}`
    text.append(name, meta)
    el.append(dot, text)
    if (seat.turn && s.phase === 'playing') {
      const tag = document.createElement('em')
      tag.textContent = seat.id === s.you ? 'your turn' : 'turn'
      el.append(tag)
    }
    seats.append(el)
  }
  if (s.phase === 'lobby') {
    const empty = document.createElement('div')
    empty.className = 'seat empty'
    empty.textContent = s.seats.length < 2 ? 'Waiting for players' : 'Seat open'
    seats.append(empty)
  }
}
function renderPile(s: GameState) {
  const pile = $('#pile')
  pile.replaceChildren()
  const backs = Math.min(s.pile, 5)
  for (let i = 0; i < backs; i++) {
    const card = document.createElement('i')
    card.className = 'card-back'
    card.style.setProperty('--i', String(i))
    pile.append(card)
  }
  if (!s.pile) {
    const empty = document.createElement('span')
    empty.className = 'pile-empty'
    empty.textContent = s.phase === 'lobby' ? '52 cards' : 'Table empty'
    pile.append(empty)
  } else {
    const total = document.createElement('span')
    total.className = 'pile-count'
    total.textContent = `${s.pile} on the table`
    pile.append(total)
  }
  const rank = $('#rank-display')
  rank.hidden = s.phase === 'lobby'
  $('#rank').textContent = rankName(s.rank)
  const claim = $('#claim')
  claim.replaceChildren()
  if (s.claim && s.phase === 'playing') {
    const line = document.createElement('p')
    line.className = 'claim-line'
    const strong = document.createElement('strong')
    strong.textContent = s.claim.name
    line.append(strong)
    line.append(
      ` says ${s.claim.count} card${s.claim.count === 1 ? '' : 's'} as ${rankName(s.claim.rank)}`,
    )
    const hint = document.createElement('span')
    hint.className = 'claim-hint'
    hint.textContent = s.canChallenge
      ? 'Suspect a lie? Call it.'
      : s.turn === s.you
        ? 'Your turn. Play or pass.'
        : 'Waiting for the next play.'
    claim.append(line, hint)
  } else if (s.phase === 'lobby') {
    const line = document.createElement('p')
    line.className = 'claim-line'
    line.textContent =
      s.seats.length >= 2
        ? 'Everyone seated? Start the game.'
        : 'Two players start a game.'
    claim.append(line)
  } else if (s.phase === 'ended') {
    const line = document.createElement('p')
    line.className = 'claim-line'
    line.textContent = `${s.winner?.name ?? 'Someone'} won this hand.`
    claim.append(line)
  } else if (s.phase === 'playing') {
    const line = document.createElement('p')
    line.className = 'claim-line'
    line.textContent =
      s.turn === s.you
        ? `Your turn. Play 1–4 cards as ${rankName(s.rank)}.`
        : `Waiting for ${seatName(s.turn ?? '')} to play.`
    const hint = document.createElement('span')
    hint.className = 'claim-hint'
    hint.textContent = `The table is clear. The rank is ${rankName(s.rank).toLowerCase()}.`
    claim.append(line, hint)
  }
  const controls = $('#lobby-controls')
  controls.hidden = s.phase !== 'lobby'
  if (s.phase === 'lobby') {
    const host = s.host === s.you
    $('#lobby-note').textContent = host
      ? 'You are the host. Fill the table with friends or bots.'
      : `Waiting for ${seatName(s.host ?? '')} to start.`
    $('#start').hidden = !host
    $('#add-bot').hidden = !host
    $('#remove-bot').hidden = !host || !s.seats.some((x) => x.bot)
    ;($('#start') as HTMLButtonElement).disabled = s.seats.length < 2
    ;($('#add-bot') as HTMLButtonElement).disabled =
      s.seats.length >= s.capacity
  }
}
function renderHand(s: GameState) {
  const hand = $('#hand')
  hand.replaceChildren()
  for (const card of s.hand) {
    const el = document.createElement('button')
    el.type = 'button'
    el.className = 'card'
    if (card.suit === 1 || card.suit === 2) el.classList.add('red')
    if (selected.has(card.id)) el.classList.add('picked')
    el.setAttribute('aria-pressed', String(selected.has(card.id)))
    el.setAttribute(
      'aria-label',
      `${RANKS[card.rank]} of ${['spades', 'hearts', 'diamonds', 'clubs'][card.suit]}`,
    )
    const corner = document.createElement('span')
    corner.className = 'corner'
    corner.textContent = RANKS[card.rank]
    const suitSmall = document.createElement('i')
    suitSmall.textContent = SUITS[card.suit]
    corner.append(suitSmall)
    const pip = document.createElement('span')
    pip.className = 'pip'
    pip.textContent = SUITS[card.suit]
    el.append(corner, pip)
    el.onclick = () => toggleCard(card)
    hand.append(el)
  }
  if (s.phase === 'playing' && !s.hand.length) {
    const empty = document.createElement('span')
    empty.className = 'muted'
    empty.textContent = 'No cards left.'
    hand.append(empty)
  }
  const mine = s.phase === 'playing' && s.turn === s.you
  const playButton = $<HTMLButtonElement>('#card-play')
  playButton.hidden = s.phase !== 'playing'
  playButton.disabled = !mine || selected.size === 0
  playButton.querySelector('span')!.textContent = selected.size
    ? `Play ${selected.size} as ${rankName(s.rank)}`
    : 'Play cards'
  const pass = $<HTMLButtonElement>('#pass')
  pass.hidden = s.phase !== 'playing'
  pass.disabled = !mine || !s.claim
  const challenge = $<HTMLButtonElement>('#challenge')
  challenge.hidden = s.phase !== 'playing'
  challenge.disabled = !s.canChallenge
  challenge.textContent = s.claim?.count
    ? `Bluff! (${s.claim.count})`
    : 'Bluff!'
  $('#turn-hint').textContent =
    s.phase === 'lobby'
      ? ''
      : s.phase === 'ended'
        ? ''
        : mine
          ? 'Your turn'
          : `${seatName(s.turn ?? '')}’s turn`
}
function renderLog(s: GameState) {
  const log = $('#log')
  log.replaceChildren()
  for (const line of s.log.slice(-3)) {
    const li = document.createElement('li')
    li.textContent = line
    log.append(li)
  }
}
function render() {
  if (!state) return
  const s = state
  $('#room-label').textContent = room
  $('#online').textContent = `${s.seats.length} of ${s.capacity} seated`
  $('#game').classList.toggle('is-lobby', s.phase === 'lobby')
  document.querySelector<HTMLElement>('.hand-bar')!.hidden =
    s.phase === 'lobby'
  renderSeats(s)
  renderPile(s)
  renderHand(s)
  renderLog(s)
}
function toggleCard(card: Card) {
  if (!state || state.phase !== 'playing') return
  if (state.turn !== state.you) {
    toast('Wait for your turn.')
    return
  }
  if (selected.has(card.id)) selected.delete(card.id)
  else {
    if (selected.size >= PLAY_LIMIT) {
      toast(`You can play up to ${PLAY_LIMIT} cards.`)
      return
    }
    selected.add(card.id)
  }
  tone(300 + selected.size * 60, 0.05)
  renderHand(state)
}
function showResult() {
  if (!state) return
  const won = state.winner?.id === state.you
  $('#result-title').textContent = won ? 'You win.' : 'Hand over.'
  $('#result-text').textContent = won
    ? 'You played every card. Nice nerve.'
    : `${state.winner?.name ?? 'Someone'} played every card.`
  const isHost = state.host === state.you
  $('#again').hidden = !isHost
  $('#back').textContent = isHost ? 'Back to lobby' : 'Leave the table'
  updateBest()
  $('#result').hidden = false
  if (won) {
    tone(520, 0.16)
    setTimeout(() => tone(680, 0.2), 120)
  } else tone(190, 0.3)
  if (isHost) $('#again').focus()
  else $('#back').focus()
}
$('#card-play').onclick = () => {
  if (!state || state.turn !== state.you || !selected.size) return
  send({ type: 'play', cards: [...selected] })
}
$('#pass').onclick = () => {
  if (!state || state.turn !== state.you) return
  send({ type: 'pass' })
}
$('#challenge').onclick = () => send({ type: 'challenge' })
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!$('#rules-dialog').hidden) {
      $('#rules-dialog').hidden = true
      return
    }
    if (mode === 'game') backToMenu()
  }
  if (e.key === 'Enter' && mode === 'game' && !$('#card-play').hidden)
    $('#card-play').click()
})
const pingTimer = setInterval(() => {
  if (mode === 'game') send({ type: 'ping', at: performance.now() })
}, 5000)
window.addEventListener('pagehide', () => {
  disconnect()
  clearInterval(populationTimer)
  clearInterval(pingTimer)
})
window.addEventListener('pageshow', (event) => {
  if (event.persisted) location.reload()
})
