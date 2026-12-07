# StrikeZone — Task Backlog

> Status values: `Todo`, `In Progress`, `Blocked`, `Completed`.
> Update this file when a task changes state. Keep tasks small enough to finish in one session.
> **Last updated:** 2026-12-07

## Progress Summary

| Phase | Focus | State |
|---|---|---|
| 0 | Foundation & tooling | In Progress |
| 1 | Single-player movement sandbox | In Progress |
| 2 | Multiplayer vertical slice | In Progress |
| 3 | Asset delivery system | Completed |
| 4 | Combat, damage & health sync | Completed |
| 5 | Audio, match state & multi-room lobby | In Progress |
| 6 | Blender MCP asset pipeline | Completed |

---

## Phase 0 — Foundation & Tooling

| # | Task | Status | Notes |
|---|---|---|---|
| 0.1 | Initialize repository and link GitHub remote | Completed | `main`, origin configured |
| 0.2 | Write project overview and core loop | Completed | `docs/project_overview.md` |
| 0.3 | Write architecture and stack decisions | Completed | `docs/architecture.md`, ADRs |
| 0.4 | Create file manifest, task backlog, bug tracker | Completed | Living docs |
| 0.5 | Scaffold Vite + TypeScript project | Completed | Root app, build verified |
| 0.6 | Install and initialize Three.js renderer shell | Completed | Graybox arena + lighting |
| 0.7 | Install and initialize Rapier WASM | Completed | Native WASM, fixed-step world |
| 0.8 | Add shared protocol + WebSocket liveness server | Completed | Health, welcome, tick, RTT ping |
| 0.9 | Add linting, formatting, and test runner | Todo | ESLint, Prettier, Vitest |
| 0.10 | Add CI (typecheck + build) | Todo | GitHub Actions |
| 0.11 | Initial commit and push instructions | Completed | Local commit created; push pending |

## Phase 1 — Single-Player Movement Sandbox

| # | Task | Status | Notes |
|---|---|---|---|
| 1.1 | Implement pointer-lock mouse look | Completed | Basic sensitivity fixed; options later |
| 1.2 | Implement WASD, jump, crouch, slide movement | In Progress | Walk/sprint/jump/gravity done; crouch/slide pending |
| 1.3 | Build graybox arena with collision | Completed | Initial cover, pillars, dynamic crates |
| 1.4 | Add Rapier character controller | Completed | Kinematic capsule, autostep, snap-to-ground |
| 1.5 | Add debug overlay (FPS, position, velocity) | In Progress | FPS/position/net shown; velocity pending |
| 1.6 | Tune movement feel with playtests | Todo | Document values |

## Phase 2 — Multiplayer Vertical Slice

| # | Task | Status | Notes |
|---|---|---|---|
| 2.1 | Room manager and player join/leave | Completed | In-memory sessions, join/leave events, respawns |
| 2.2 | Sequenced input messages and server tick loop | Completed | Fixed 20 Hz Rapier loop, validated input queue |
| 2.3 | Snapshot serialization and client interpolation | Completed | JSON snapshots at 20 Hz, 100 ms remote interpolation |
| 2.4 | Client prediction + reconciliation | Completed | Unacked input replay, 0.25 m correction threshold |
| 2.5 | Remote player rendering and nameplates | In Progress | Capsule meshes, visor, nameplates; animation pending |
| 2.6 | Reconnect and disconnect UX | In Progress | Auto reconnect + join/leave events; messaging polish pending |
| 2.7 | Latency/loss simulation playtest | Todo | 100 ms, 1% loss |
| 2.8 | Shared movement constants and arena colliders | Completed | `shared/movement.ts`, `shared/world/arena.ts` |

## Phase 3 — Asset Delivery System

| # | Task | Status | Notes |
|---|---|---|---|
| 3.1 | Define versioned asset manifest schema | Completed | `public/version.json`, schema v1, hash + priority |
| 3.2 | Implement IndexedDB metadata store | Completed | `strikezone-assets` / `records` + `meta` |
| 3.3 | Implement Cache API binary store | Completed | `strikezone-assets-v1`, content-addressed keys |
| 3.4 | Hash verification + resumable/retry downloads | Completed | SHA-256 verification, 2 retries, streamed progress |
| 3.5 | Background prefetch with progress UI | Completed | `DownloadLobby`, critical vs optional |
| 3.6 | Eviction and quota fallback | Completed | Stale pruning + memory fallback; LRU polish later |
| 3.7 | Wire GLB/texture loading through asset manager | Completed | `loadGLTF` cached parse, weapon view-model swap |
| 3.8 | Reproducible demo asset + manifest generator | Completed | `npm run assets:generate` |

## Phase 4 — Combat, Damage & Health Sync

| # | Task | Status | Notes |
|---|---|---|---|
| 4.1 | Hitscan weapon fire-rate controller + view-model | Completed | `WeaponSystem`, AR-20 at 120 ms; shotgun later |
| 4.2 | Server-side hitscan validation and damage | Completed | Rapier environment raycast, rewound capsule tests |
| 4.3 | Health, death, respawn, spawn safety | Completed | 100 HP, 3 s respawn, spawn rotation > 6 m from living |
| 4.4 | Kill/death scoreboard | Completed | In-memory K/D, sorted scoreboard, per-tick snapshot fields |
| 4.5 | Combat protocol + lag compensation | Completed | Protocol v3, 1 s history, capped 300 ms rewind |
| 4.6 | Combat events and HUD feedback | Completed | Hit markers, damage flash, kill feed/banner, death overlay |
| 4.7 | Basic bot warm-up (optional) | Todo | Not a launch requirement |

## Phase 5 — Presentation, Performance & Hardening

| # | Task | Status | Notes |
|---|---|---|---|
| 5.1 | Replace graybox with production arena art | Todo | glTF pipeline |
| 5.2 | Audio: footsteps, gunfire, spatial cues | Completed | `src/core/SoundManager.ts` (Web Audio API + HRTF panning) |
| 5.3 | Post-processing and quality presets | Todo | |
| 5.4 | Performance profiling and budget enforcement | Todo | |
| 5.5 | Rate limiting, input validation, origin checks | In Progress | Movement/shoot validation done; per-socket rate caps pending |
| 5.6 | Playwright smoke tests + CI | Todo | |
| 5.7 | Deployment: static CDN + game server | Todo | |
| 5.8 | Privacy, logging, and abuse policy | Todo | |
| 5.9 | Team Deathmatch scoring and timer | Todo | 4v4 / 6v6 teams; free-for-all frag timer already live |
| 5.10 | Full match state machine | Completed | `server/src/match/MatchManager.ts` (`WARMUP`, `ACTIVE`, `ROUND_OVER`), protocol v5 |
| 5.11 | Multi-room server + lobby room selection | Completed | `server/src/room/Room.ts`, `/rooms` endpoint, lobby room cards with player counts/phase/timer |

## Phase 6 — Blender MCP Asset Pipeline

| # | Task | Status | Notes |
|---|---|---|---|
| 6.1 | Blender MCP connection + scripted generation | Completed | Live Blender 5.1.2, addon 2.2, protocol 18 |
| 6.2 | Modular arena props (barrier, crate, ramp, pillar) | Completed | `scripts/blender/generate_arena_kit.py`; 104–436 tris each |
| 6.3 | Upgraded rifle viewmodel | Completed | `weapon_rifle_v2.glb`, 940 tris, accented low-poly |
| 6.4 | Draco compression + vertex-colour AO | Completed | `KHR_draco_mesh_compression` level 6; `Col` byte-colour layer |
| 6.5 | Automated manifest/hash refresh | Completed | `scripts/update-assets.mjs`, `npm run assets:update` / `assets:check` |
| 6.6 | Draco decoding in the client | Completed | `DRACOLoader` + `public/draco/` decoder |
| 6.7 | Production arena art replacement | Todo | Modular props generated; map dressing/collision authoring next |

---

## Blocked / Needs Decision

| Item | Waiting on | Owner |
|---|---|---|
| Character controller model | Rapier kinematic vs. dynamic spike | Engineering |
| Binary snapshots | Phase 2 JSON baseline validated | Engineering |
| Asset pipeline (Draco/KTX2) | Draco + vertex colours done; KTX2 texture compression pending | Art + Engineering |
| Final hosting/region strategy | Phase 5 | Product |

## Definition of Done (per task)

- Code matches surrounding conventions and is typechecked.
- Relevant docs/manifest updated.
- No new console errors or build warnings.
- Tested at the appropriate level (unit, integration, or manual).
- Committed as one atomic change with a conventional message.
