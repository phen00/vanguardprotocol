# Vanguard Protocol

A pixel-art sci-fi co-op horde shooter that runs in the browser, for one to four players. You play a crew of freelancers: take a contract, earn as much as you can, get out alive, and spend it on gear, licences and your cabin.

## Where you can go

- **Vesper Point**: hold an observatory against waves. Eight kinds of objective, gravity lifts between floors, and faults that change how a wave plays.
- **Dunebreak**: cross a dead city. Includes a sandworm that hunts by sound and three rounds in the Bone Theatre.
- **Cinder Ark**: a foundry on a lava field, and a vault heist.
- **Tallis**: a mine that goes down for as long as you can.
- **Orrin Vale**: track a wanted target through the woods and fight it.
- **The Last Train**: fight along a moving train, and across to the one beside it.
- **Nine Bells**: a station round a storm, in low gravity.
- **Halden Deep**: a flooding rig at the bottom of the sea.
- **The Warm Below**: a raid built for four, with three bosses and a role each. Needs a Threat II licence.

Runs are put together from a seed, with different routes, objectives, twists and side jobs each time. The weekly contract is the exception: one mission, the same for everybody, with three odd rules and a one-off reward.

## The ship, exotics and prestige

- **The ship** starts nearly empty. Hire people and pay for eight rooms, and they open the rest of the game: planets, gun types, crates, talent rings, the workbench, medgel, contracts and trophies.
- **The season** is a free 50-tier track you climb by playing, with a second lane that costs in-game credits.
- **Exotics** are 40 one-of-a-kind guns and pieces of gear, one worn at a time. Each comes from a single boss or set piece, with a tiny chance to drop and a trail that makes one certain in the end.
- **Prestige** at level 100 takes you back to level 1. Gear level is its own climb and stays, along with the ship and credits.
- **Character screen**: press I on the ship or in the middle of a mission to change what you are wearing.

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

## Classes

Five classes: Vanguard, Courier, Engineer, Medic and Hauler. Each has its own level, talent tree, prestige and two slots of class kit; guns, armour, the ship and credits are shared. F abilities charge from damage dealt. In the source, `AB[id]` holds a class's abilities, `TREES[id]` its tree and `KITS[id]` its kit.

## The shared war

`GET /api/front` also returns `war`: how much of each world is held (0 to 100), the current order (`take` or `hold`, a goal and a deadline) and the last few results. `POST /api/war {w, v}` is sent once by every player when a run ends. It is limited per address, one run is worth 6 points at most, and it holds no names. Worlds drift back towards their resting value when nobody flies there. Without the server the game simply leaves the war out.

## The first shift

New players get six short steps on the ship and a three-wave first mission (`prog.fs`, 9 = done). It can be skipped from the ship menu.
