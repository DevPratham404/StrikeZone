# StrikeZone — File Manifest

> Living map of the repository. Update this file whenever a file or folder is added, moved, or
> removed. Status values: `Active`, `Planned`, `Generated`.
> **Last updated:** 2026-12-06

## Tree

```text
strikeZone/
├─ .env.example
├─ .gitignore
├─ README.md
├─ docs/
│  ├─ architecture.md
│  ├─ bug_tracker.md
│  ├─ decisions.md
│  ├─ file_manifest.md
│  ├─ project_overview.md
│  └─ tasks.md
├─ public/
│  ├─ favicon.svg
│  ├─ version.json
│  └─ assets/
│     ├─ README.md
│     ├─ audio/
│     │  ├─ combat_v1.wav
│     │  └─ ui_v1.wav
│     └─ models/
│        ├─ arena_urban_v1.glb
│        ├─ barrier_concrete_v1.glb
│        ├─ crate_steel_v1.glb
│        ├─ pillar_concrete_v1.glb
│        ├─ ramp_metal_v1.glb
│        └─ weapon_rifle_v2.glb
├─ scripts/
│  ├─ asset-metadata.json
│  ├─ generate-demo-assets.mjs
│  ├─ update-assets.mjs
│  └─ blender/
│     ├─ README.md
│     ├─ sz_common.py
│     ├─ generate_arena_kit.py
│     ├─ generate_rifle_v2.py
│     ├─ generate_all.py
│     └─ run.mjs
├─ server/
│  └─ src/
│     └─ index.ts
├─ shared/
│  ├─ net/
│  │  └─ protocol.ts
│  ├─ world/
│  │  └─ arena.ts
│  ├─ combat.ts
│  └─ movement.ts
├─ src/
│  ├─ core/
│  │  ├─ AssetManager.ts
│  │  ├─ Game.ts
│  │  ├─ InputController.ts
│  │  ├─ PhysicsWorld.ts
│  │  └─ WeaponSystem.ts
│  ├─ network/
│  │  └─ NetworkClient.ts
│  ├─ ui/
│  │  ├─ DownloadLobby.ts
│  │  └─ Hud.ts
│  ├─ main.ts
│  ├─ styles.css
│  └─ vite-env.d.ts
├─ index.html
├─ package.json
├─ package-lock.json
├─ tsconfig.json
└─ vite.config.ts
```

## Root Files

| Path | Status | Purpose |
|---|---|---|
| `.env.example` | Active | Documents optional client/server environment overrides. |
| `.gitignore` | Active | Excludes dependencies, builds, env files, editor files, and test output. |
| `README.md` | Active | Quick start, commands, controls, structure, and roadmap. |
| `index.html` | Active | Vite entry document and static HUD/menu markup. |
| `package.json` | Active | Scripts, dependencies, and Node engine requirement. |
| `package-lock.json` | Generated | Reproducible npm dependency lockfile. |
| `tsconfig.json` | Active | Strict TypeScript config for client, server, shared, and Vite config. |
| `vite.config.ts` | Active | Vite dev proxy, Rapier optimizer exclusion, build target, and chunk warning limit. |

## Documentation (`docs/`)

| Path | Status | Purpose |
|---|---|---|
| `project_overview.md` | Active | Vision, pillars, core loop, targets, success criteria, and non-goals. |
| `architecture.md` | Active | Stack, module boundaries, netcode plan, assets, performance, testing. |
| `file_manifest.md` | Active | This directory map. |
| `decisions.md` | Active | Architecture Decision Records (ADRs). |
| `tasks.md` | Active | Categorized backlog and phase progress. |
| `bug_tracker.md` | Active | Reproducible defects, root causes, and fixes. |

## Browser Client (`src/`)

| Path | Status | Purpose |
|---|---|---|
| `main.ts` | Active | Bootstraps HUD, network client, and game; handles fatal startup errors. |
| `styles.css` | Active | Menu, HUD, topology grid, deployment overlay, and responsive styles. |
| `vite-env.d.ts` | Active | Vite client type reference. |
| `core/Game.ts` | Active | Renderer, scene, loop, arena, prediction/reconciliation, remote interpolation, combat/HUD wiring. |
| `core/InputController.ts` | Active | Pointer Lock, mouse look, keyboard state, jump buffering. |
| `core/PhysicsWorld.ts` | Active | Rapier WASM world creation, shared 20 Hz timestep, static/dynamic box helpers. |
| `core/SoundManager.ts` | Active | Procedural Web Audio API sound effects and 3D HRTF spatial panning. |
| `core/WeaponSystem.ts` | Active | First-person hitscan cadence, recoil, muzzle flash/light, local and remote tracers, shoot send. |
| `network/NetworkClient.ts` | Active | WebSocket connect/reconnect, deferred room join, handshake, RTT ping, input/shoot send, snapshot and combat callbacks. |
| `ui/Hud.ts` | Active | Overlay/deploy state, network/stats, health bar, K/D, scoreboard, kill feed, hit markers, death overlay, match banner, round-over board, room name. |
| `ui/DownloadLobby.ts` | Active | Pack manifest cards, streamed critical/optional downloads, live room selector, verification and entry gating. |
| `core/AssetManager.ts` | Active | Versioned manifest, IndexedDB metadata, Cache API binaries, SHA-256 verification, cached GLTF parsing with `DRACOLoader`. |
| `game/` | Planned | Future weapons, match state, and broader gameplay modules. |
| `shared/` (client view) | Active | Client imports movement/combat/arena definitions directly from `shared/`. |

## Server (`server/`)

| Path | Status | Purpose |
|---|---|---|
| `src/index.ts` | Active | HTTP `/health` + `/rooms`, WebSocket `/ws`, socket→room routing, fixed 20 Hz loop over all rooms, shutdown. |
| `src/room/Room.ts` | Active | One isolated match: Rapier world, players, input queue, authoritative combat, lag compensation, respawns, scores, `MatchManager`. |
| `src/match/MatchManager.ts` | Active | Match state machine (`WARMUP`, `ACTIVE`, `ROUND_OVER`), round timer, frag limit, winner detection. |
| `src/rooms/` | Planned | Dynamic room creation, matchmaking, and team assignment. |
| `src/net/` | Planned | Binary snapshot encoding and per-socket rate limits. |

## Shared (`shared/`)

| Path | Status | Purpose |
|---|---|---|
| `net/protocol.ts` | Active | Protocol v5: hello with optional `roomId`, room-aware welcome, match snapshots, input/shoot, shot/damage/death/respawn, validation. |
| `movement.ts` | Active | Shared movement constants, wish-direction math, tick/interpolation tuning. |
| `combat.ts` | Active | Health/damage/fire-rate constants, direction normalisation, ray/capsule hits, headshot math. |
| `world/arena.ts` | Active | Canonical spawn points, static collider boxes, and dynamic crate layout. |
| `math.ts` | Planned | Fixed-point/vector helpers for deterministic netcode where needed. |

## Static Assets (`public/`)

| Path | Status | Purpose |
|---|---|---|
| `favicon.svg` | Active | App icon / browser tab mark. |
| `version.json` | Generated | Schema-v1 asset manifest with URLs, sizes, SHA-256 hashes, and priorities. |
| `assets/README.md` | Active | Explains runtime asset layout and the Phase 3 asset manager. |
| `assets/models/arena_urban_v1.glb` | Generated | Graybox arena/map pack binary. |
| `assets/models/barrier_concrete_v1.glb` | Generated | Draco-compressed concrete barrier prop (252 tris). |
| `assets/models/crate_steel_v1.glb` | Generated | Draco-compressed steel supply crate prop (436 tris). |
| `assets/models/pillar_concrete_v1.glb` | Generated | Draco-compressed concrete pillar prop (192 tris). |
| `assets/models/ramp_metal_v1.glb` | Generated | Draco-compressed metal access ramp prop (104 tris). |
| `assets/models/weapon_rifle_v2.glb` | Generated | Draco-compressed AR-20 Mk II rifle view-model (940 tris). |
| `assets/audio/combat_v1.wav` | Generated | Demo combat audio pack. |
| `assets/audio/ui_v1.wav` | Generated | Demo UI audio pack. |
| `assets/textures/` | Planned | Compressed KTX2/WebP textures. |
| `draco/` | Generated | Three.js Draco decoder (`draco_decoder.js`, `.wasm`, `draco_wasm_wrapper.js`) served same-origin. |

## Scripts (`scripts/`)

| Path | Status | Purpose |
|---|---|---|
| `generate-demo-assets.mjs` | Active | Reproducibly writes demo GLBs/WAVs and `public/version.json` (`npm run assets:generate`). |
| `update-assets.mjs` | Active | Scans `public/assets/`, validates GLBs, hashes files, and rewrites `public/version.json` (`assets:update` / `assets:check`). |
| `asset-metadata.json` | Active | Human metadata (key, name, kind, priority, version, ignore) keyed by asset path. |
| `blender/README.md` | Active | Usage, asset specs, and Draco/vertex-colour contract for the Blender pipeline. |
| `blender/sz_common.py` | Active | Scene reset, primitive builders, vertex-colour baking, triangle budget, Draco export, palette. |
| `blender/generate_arena_kit.py` | Active | Generates barrier, crate, ramp, and pillar GLBs. |
| `blender/generate_rifle_v2.py` | Active | Generates the AR-20 Mk II rifle view-model GLB. |
| `blender/generate_all.py` | Active | Pipeline entry point (arena kit + rifle) for MCP `runpy` or headless Blender. |
| `blender/run.mjs` | Active | Resolves Blender and runs the pipeline headlessly (`npm run assets:blender`). |

## Build & Generated Output

| Path | Status | Purpose |
|---|---|---|
| `node_modules/` | Generated | Dependencies; never committed. |
| `dist/` | Generated | Production client build; never committed. |
| `node_modules/.vite/` | Generated | Vite dependency cache; never committed. |

## Key Import Rules

- `shared/` must stay free of DOM and Node-only APIs.
- `shared/world/arena.ts` is the single source of truth for collision layout; the client builds
  visuals and both sides build colliders from it.
- `src/` must not import from `server/`.
- `server/` must not import from `src/`.
- Runtime assets are referenced by URL keys, not imported as giant JS modules.
- Update this manifest in the same commit that adds or removes a file.
