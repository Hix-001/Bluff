# Bluff

A multiplayer bluffing card game for 2 to 6 players. One 52-card deck is dealt
to the table. Players put 1 to 4 cards face down and call them the round rank,
and anyone may call a lie. Empty your hand first to win.

## Rules

- Every card is dealt at random. With 3 players the split is 18, 17, 17.
- The deal starts on Twos. On your turn, play 1 to 4 cards face down as the
  round rank, or pass.
- Bluffs are allowed. Any other player can call **Bluff** on the last play.
- Caught lying, the player takes the whole table. Caught falsely, the caller
  takes the table.
- When every other player passes, the table is cleared and the rank goes up.
- The first player to empty their hand wins the hand.

The server owns the deck, all hands and the turn order. A client only receives
its own cards. Bots can fill empty seats, and a bot takes over a seat when its
player drops out.

## Run

```sh
bun install --frozen-lockfile
bun run dev
```

Requires Bun 1.3.14 (see `.bun-version`). Vite runs the Worker and its Durable
Objects in local workerd at `http://127.0.0.1:5197`. For a Cloud workspace, use
`bun run dev --host 0.0.0.0` and open the forwarded port. Open the same room
link in two tabs to play, or add bots from the lobby.

## Files

- `src/shared/protocol.ts`: ranks, suits, rooms, seats and shared messages.
- `src/shared/game.ts`: the authoritative table: deal, play, pass, challenge,
  win check and bot moves.
- `src/worker/arena.ts`: sockets, rooms, profiles and the bot clock.
- `src/worker/index.ts`: API routes, origin checks and optional auth.
- `src/client/main.ts`: lobby, table, hand, sounds and invite links.
- `src/client/style.css`: colors, layout and cards.

## Deploy

This game needs its own Cloudflare Worker and Durable Objects. The managed
Freebuff Sites realtime service does not run custom game rooms.

```sh
bun run build
bunx wrangler deploy --config dist/bluff_preview/wrangler.json \
  --name your-bluff-game --var APP_ORIGIN:https://your-game.example
```

Use a unique Worker name and the real origin, without a trailing slash. Wrangler
provisions the `Arena` Durable Object and its SQLite migration. During local
development the origin comes from the request, so previews work. A deployed
`APP_ORIGIN` pins browser writes and WebSocket upgrades. A room resets when its
last player leaves.

## Optional Freebuff sign-in

Guest play is the default. Sign-in is optional, as described in the installed
`node_modules/@freebuff/auth/AGENTS.md`. Set `FREEBUFF_CLIENT_ID`, an optional
`FREEBUFF_ISSUER`, and the canonical `APP_ORIGIN`. Signed-in players get saved
wins and games in the fixed `profiles` Durable Object. Never reuse the demo's
identity or put account secrets in this project.

## Verify

```sh
bun run typecheck
bun run test
bun run build
# With the dev server running:
bun scripts/smoke.ts
bun scripts/capacity.ts
```

The smoke probe checks real two-client play, hidden hands, a full round of passes
and rejection of foreign origins and forged identity. The capacity probe is
restricted to localhost and checks six seats, refusal of a seventh and oversized
frames. Stop the dev server after testing.
