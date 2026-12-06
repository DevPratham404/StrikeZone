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
│  └─ assets/
│     └─ README.md
├─ server/
│  └─ src/
│     └─ index.ts
├─ shared/
│  ├─ net/
│  │  └─ protocol.ts
│  ├─ world/
│  │  └─ arena.ts
│  └─ movement.ts
├─ src/
│  ├─ core/
│  │  ├─ Game.ts
│  │  ├─ InputController.ts
│  │  └─ PhysicsWorld.ts
│  ├─ network/
│  │  └─ NetworkClient.ts
│  ├─ ui/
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
| `core/Game.ts` | Active | Renderer, scene, loop, arena, prediction/reconciliation, remote interpolation, HUD stats. |
| `core/InputController.ts` | Active | Pointer Lock, mouse look, keyboard state, jump buffering. |
| `core/PhysicsWorld.ts` | Active | Rapier WASM world creation, shared 20 Hz timestep, static/dynamic box helpers. |
| `network/NetworkClient.ts` | Active | WebSocket connect/reconnect, handshake, RTT ping, sequenced input send, snapshot/join/leave callbacks. |
| `ui/Hud.ts` | Active | DOM overlay state, deploy/pause actions, network, player count, and debug stats. |
| `assets/AssetManager.ts` | Planned | Versioned manifest, IndexedDB metadata, Cache API binaries, prefetch. |
| `game/` | Planned | Weapons, damage, match state, and gameplay-specific modules. |
| `shared/` (client view) | Planned | Client-side helpers for shared movement constants when netcode lands. |

## Server (`server/`)

| Path | Status | Purpose |
|---|---|---|
| `src/index.ts` | Active | HTTP `/health`, WebSocket `/ws`, 20 Hz authoritative Rapier loop, input queue, snapshots, join/leave, graceful shutdown. |
| `src/rooms/` | Planned | Match/room lifecycle and team assignment. |
| `src/net/` | Planned | Binary snapshot encoding, lag compensation, rate limits. |

## Shared (`shared/`)

| Path | Status | Purpose |
|---|---|---|
| `net/protocol.ts` | Active | Protocol v2, 20 Hz tick rate, hello/input/snapshot/join/leave types, message validation. |
| `movement.ts` | Active | Shared movement constants, wish-direction math, tick/interpolation tuning. |
| `world/arena.ts` | Active | Canonical spawn points, static collider boxes, and dynamic crate layout. |
| `math.ts` | Planned | Fixed-point/vector helpers for deterministic netcode where needed. |

## Static Assets (`public/`)

| Path | Status | Purpose |
|---|---|---|
| `favicon.svg` | Active | App icon / browser tab mark. |
| `assets/README.md` | Active | Explains future direct-served assets and Phase 3 asset manager. |
| `assets/models/` | Planned | GLB fallback models. |
| `assets/textures/` | Planned | Compressed KTX2/WebP textures. |
| `assets/audio/` | Planned | Music, UI, and spatial SFX. |
| `manifests/` | Planned | Build-versioned asset manifests for the download manager. |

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
