# StrikeZone

Browser-native 3D multiplayer FPS. Built with Vite, TypeScript, Three.js, Rapier, and a Node.js WebSocket server.

> **Status:** Phase 6 Blender MCP asset pipeline. Code-generated low-poly, Draco-compressed, vertex-coloured props (barrier, crate, ramp, pillar) and an upgraded AR-20 Mk II rifle, plus automated SHA-256 manifest refresh and same-origin Draco decoding. Built on Phase 5 audio, match state, and the multi-room lobby.

## Quick Start

Requirements: Node.js 22+ and npm 10+.

```bash
git clone https://github.com/DevPratham404/StrikeZone.git
cd StrikeZone
npm install
npm run dev
```

Open <http://localhost:5173>. The WebSocket server runs at <http://localhost:8080>; Vite proxies `/ws` in development.

### Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Run Vite and the WebSocket server together |
| `npm run dev:client` | Client only |
| `npm run dev:server` | Game server only |
| `npm run typecheck` | TypeScript check without emitting |
| `npm run build` | Typecheck and build the client to `dist/` |
| `npm run preview` | Preview the production client build |
| `npm run server` | Run the server once with `tsx` |
| `npm run assets:generate` | Regenerate demo GLBs/WAVs and `public/version.json` |
| `npm run assets:blender` | Run the Blender pipeline headlessly (resolves `BLENDER_PATH` or macOS app path) |
| `npm run assets:update` | Hash `public/assets/` and rewrite `public/version.json` |
| `npm run assets:check` | Fail if `public/version.json` is stale (CI guard) |
| `npm run assets:all` | Blender generation followed by a manifest refresh |

### Environment

Copy `.env.example` to `.env` if you need overrides. In development, leave `VITE_WS_URL`
unset so the client uses the Vite proxy at `/ws`.

## Controls

- `WASD` — move
- `Shift` — sprint
- `Space` — jump
- `Mouse` — look
- `Left Mouse` — fire (120 ms cadence)
- `Esc` — release pointer lock / pause
- Click **Deploy** — enter the arena

## Project Structure

```text
strikeZone/
├─ docs/                  # Project memory: architecture, ADRs, tasks, bugs
├─ public/                # Static assets, demo packs, and version.json manifest
├─ scripts/               # Demo asset + manifest generation
├─ server/src/            # Node.js authoritative 20 Hz game server
├─ shared/
│  ├─ net/                # Protocol types shared by client and server
│  ├─ world/              # Canonical arena layout and colliders
│  ├─ combat.ts           # Damage/fire-rate constants and ray/capsule hit math
│  └─ movement.ts         # Shared movement constants and math
├─ src/
│  ├─ core/               # Game loop, input, physics, weapon system, asset manager
│  ├─ network/            # WebSocket client + reconnect/ping
│  ├─ ui/                 # DOM HUD, download lobby, menu state
│  ├─ main.ts             # Browser entry point
│  └─ styles.css          # HUD / menu visuals
├─ index.html
├─ vite.config.ts
└─ tsconfig.json
```

## Documentation

- [Project Overview](docs/project_overview.md)
- [Architecture](docs/architecture.md)
- [File Manifest](docs/file_manifest.md)
- [Decision Records](docs/decisions.md)
- [Task Backlog](docs/tasks.md)
- [Bug Tracker](docs/bug_tracker.md)

## Current Phase 6 Build

- **Blender MCP asset pipeline**: Python builders under `scripts/blender/` generate modular
  arena props (concrete barrier, steel crate, metal ramp, concrete pillar) and an upgraded
  AR-20 Mk II rifle view-model — each a separate `.glb` under 5,000 triangles.
- **Draco geometry compression** (`KHR_draco_mesh_compression`, level 6) and baked `Col`
  vertex colours (height/top-face gradient plus subtle variation as cheap AO) — no textures.
- **Automated manifest refresh**: `scripts/update-assets.mjs` validates GLBs, computes SHA-256
  and byte sizes, and rewrites `public/version.json`; `npm run assets:check` fails when stale.
- **Same-origin Draco decoding**: `public/draco/` holds the Three.js decoder and `AssetManager`
  configures `DRACOLoader` with `${BASE_URL}draco/`.
- Cached AR-20 Mk II GLB parses through `GLTFLoader` + `DRACOLoader` and replaces the procedural
  view-model.

## Previous Phase 5 Build

- Pointer-lock FPS camera with WASD, sprint, jump, and gravity.
- Rapier kinematic character controller with collision, autostep, and snap-to-ground.
- Graybox arena with static cover, dynamic crates, lighting, and a first-person rifle view-model.
- Authoritative Node server running a fixed 20 Hz Rapier simulation with per-player capsules.
- Sequenced input packets (WASD, sprint, jump, yaw, pitch) with server-side validation.
- Client-side prediction and reconciliation that replays unacknowledged inputs after corrections.
- Remote player capsule meshes with nameplates, interpolated 100 ms behind the latest snapshot.
- First-person hitscan with muzzle flash, recoil, predicted tracers, and remote shot tracers.
- Server-validated `shoot` packets: origin/sequence/fire-rate checks, environment raycast, and
  lag-compensated capsule hits against ~1 s of position history (capped 300 ms rewind).
- 100 HP, 25 body / 50 headshot damage, death events, and 3 s respawns with safer spawn selection.
- Live K/D scoreboard, health bar, kill feed, hit markers, damage flash, kill banner, and a death
  overlay with respawn countdown.
- **Procedural Web Audio API sound manager** (`SoundManager.ts`) with HRTF spatial panning for
  local/remote gunfire, bullet impacts (headshot-distinct), footstep clicks, hit markers, and
  respawn cues — zero external audio files, all synthesized at runtime.
- **Authoritative match state machine** (`MatchManager.ts`) with `WARMUP` (10 s), `ACTIVE` (3 min,
  15 frag limit), and `ROUND_OVER` (8 s) phases; winner detection, auto round reset, and score
  clearing.
- Protocol v4 with `MatchStateSnapshot` (`phase`, `roundNumber`, `timeRemainingMs`, `fragLimit`,
  `winnerId`, `winnerName`) embedded in `welcome` and `snapshot` messages.
- **Multi-room server**: every room owns an isolated Rapier world, player set, and match state;
  sockets are routed only after `hello`. `GET /rooms` lists live player counts, phase, round, and
  timer. The lobby shows selectable room cards before deploy.
- Protocol v5 adds optional `roomId` to `hello`, `roomId`/`roomName` to `welcome`, and `RoomSummary`.
- HUD: top-center match banner showing round, phase, timer, frag limit; round-over overlay with
  winner name and top-6 standings; local player highlighted.
- FF/BGMI-style download lobby with pack sizes, streamed progress, speed, and verification states.
- `/version.json` manifest validated client-side; SHA-256 verified before anything is cached.
- IndexedDB metadata + Cache API binaries under `strikezone-assets`, with memory fallback.
- Critical packs gate entry; optional audio continues downloading in the background.
- Cached weapon GLB parses through `GLTFLoader` and replaces the procedural view-model.
- WebSocket join/leave events, reconnect, RTT ping, and `/health` diagnostics.
- Vite production build with Rapier's WASM served as a separate, cacheable asset.

## Roadmap Snapshot

1. **Phase 0** — repository, docs, tooling, running foundation shell. ✅
2. **Phase 1** — movement tuning, arena iteration, debug tools. ✅
3. **Phase 2** — authoritative rooms, prediction, reconciliation, snapshots. ✅
4. **Phase 3** — versioned IndexedDB + Cache API asset delivery. ✅
5. **Phase 4** — hitscan combat, authoritative damage, respawn, K/D scoreboard. ✅
6. **Phase 5** — procedural Web Audio (spatial gunfire, impacts, footsteps, hit markers, respawn cues) + authoritative match rounds (Warmup/Active/Round Over, frag limit, timer, round-over scoreboard) ✅
7. **Phase 6** — Blender MCP asset pipeline: low-poly Draco-compressed props + rifle, vertex-colour AO, automated manifest hashing. ✅
8. **Phase 7** — presentation, Team Deathmatch, performance, security, deploy.

## License

All rights reserved unless a license is added later.
