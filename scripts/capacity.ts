// Local workerd only. Never run a load probe against production infrastructure.
import { strict as assert } from 'node:assert'
const origin = 'http://127.0.0.1:5197'
const sockets: WebSocket[] = []
let states = 0
async function connect() {
  return await new Promise<{ ws: WebSocket; closed: Promise<number> }>(
    (resolve, reject) => {
      const ws = new WebSocket(
        `${origin.replace('http', 'ws')}/api/play?room=Dusk`,
        { headers: { Origin: origin } },
      )
      sockets.push(ws)
      let done!: (code: number) => void
      const closed = new Promise<number>((r) => (done = r))
      const timeout = setTimeout(() => reject(new Error('Probe timeout')), 8000)
      ws.onmessage = (event) => {
        const m = JSON.parse(String(event.data))
        if (m.type === 'welcome') {
          clearTimeout(timeout)
          ws.send(
            JSON.stringify({ type: 'join', name: 'Capacity probe', skin: 1 }),
          )
          resolve({ ws, closed })
        }
        if (m.type === 'state') states++
      }
      ws.onerror = () => {
        clearTimeout(timeout)
        reject(new Error('Refused'))
      }
      ws.onclose = (e) => done(e.code)
    },
  )
}
try {
  for (let i = 0; i < 6; i++) await connect()
  await assert.rejects(connect())
  await Bun.sleep(600)
  assert.ok(states >= 6)
  console.log(
    JSON.stringify({
      seats: 6,
      overflowRefused: true,
      matchStates: states,
    }),
  )
} finally {
  for (const ws of sockets) ws.close(1000, 'Probe complete')
}
await Bun.sleep(400)
try {
  const flood = await connect()
  flood.ws.send('x'.repeat(513))
  assert.equal(
    await Promise.race([flood.closed, Bun.sleep(2000).then(() => 0)]),
    1008,
  )
  console.log('Oversized frame rejected.')
} finally {
  for (const ws of sockets) ws.close(1000, 'Probe complete')
}
