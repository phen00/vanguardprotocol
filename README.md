# Vanguard Protocol

A pixel-art sci-fi co-op horde shooter that runs in the browser. Version 0.15: you play a crew of mercenaries, with clients, fees, deposits, wanted targets and licences for harder work. Rare effects on loot, XP that comes from the money you earn, enemies that split up and flank, a 126-node talent tree with sockets for cores, missions rolled by the server, high alerts, standing with each world, a shared hub deck (the Aster Vale) to walk around between missions, and every run is about the haul. Credits, crates, randomly rolled gear, a workbench, contracts and surprise events. Maps: **Vesper Point (Kessa-4)**, a holdout, and **Dunebreak**, a run across a dead desert city: five quarters drawn from ten, a different gate job in each (pay, lever, key, cells, valves), safehouses between them and an airfield at the end. Sound and music credits are in CREDITS.md.

## Play

Open https://vanguard-protocol.pages.dev in Chrome or Edge, or open `site/index.html` directly.

| Key | Action |
| --- | --- |
| WASD | Move (Shift to sprint, Space to jump) |
| Mouse | Look, left click to fire, right click to aim |
| R / Q / E | Reload / Shockwave / Use the medical station |

Touch controls appear automatically on phones and tablets.

## Multiplayer

Co-op for up to 4 players. One player picks **Multiplayer → Create room** and shares the code; the others join with it; the room creator starts the game.

Rooms run on a Cloudflare Worker with Durable Objects (`server/worker.js`), deployed at `kessa-relay.retrohome.workers.dev`. The host's game runs the enemies and the relay passes messages between players.

## Repository layout

| Path | What it is |
| --- | --- |
| `site/` | The playable build (index.html, three.js, fonts) served by the Worker |
| `src/game.html` | Game source |
| `tools/build.py` | Rebuilds `site/index.html` from `src/game.html` |
| `server/` | Relay Worker (`worker.js`, `wrangler.toml`) and an optional LAN relay (`local-relay.js`) |
| `wrangler.toml` | Config for the `vanguard-protocol` Worker that serves `site/` |
| `licenses/` | three.js (MIT) and font (OFL) licences |

## Deployment

- **Game:** the repo is connected to the `vanguard-protocol` Worker through Cloudflare Workers Builds. Every push to `main` runs `npx wrangler deploy`, which uploads `site/` as static assets.
- **Rooms:** the relay runs on the separate `kessa-relay` Worker. It is not redeployed by pushes; to update it, run `npx wrangler deploy` inside `server/`.
