# StrikeZone — Architecture

> **Status:** Phase 6 Blender MCP asset pipeline implemented; update this document as implementation lands.
> **Last updated:** 2026-12-07

## 1. Design Goals

- Fast first load with optional background asset streaming.
- Predictable, responsive FPS movement over consumer internet.
- Strict separation between presentation, simulation, networking, and asset storage.
- A codebase that a small team can reason about without a framework treadmill.
- WebGL 2 as the guaranteed renderer; WebGPU as a progressive enhancement.

## 2. Stack

| Layer | Choice | Why |
|---|---|---|
| Build tool | Vite + TypeScript | Instant dev server, native ESM, tiny config, strong ecosystem |
| Rendering | Three.js (`WebGLRenderer` first) | Mature scene graph, GLTF pipeline, broad browser support |
| Physics | Rapier 3D (`@dimforge/rapier3d`, native WASM) | Fast physics, fixed stepping, separate cacheable WASM, no native install |
| UI | DOM/CSS overlay + HTML/CSS | HUD and menus are simpler and more accessible than in-scene UI |
| Networking | WebSocket via `ws` (Node) | Reliable ordered transport, easy deployment, good enough for MVP FPS |
| Server | Node.js + TypeScript (`tsx` in dev) | Shared language/types, fast iteration |
| Assets | glTF/GLB + KTX2/Draco later | Web-native, compact, well supported by Three.js |
| Asset cache | IndexedDB + Cache API | Structured metadata/versioning + binary HTTP cache |
| Validation | Vitest + Playwright (later) | Unit tests for sim/netcode, browser smoke tests |
| Hosting | Static CDN for client; Node container for game server | Independent scaling of assets and realtime traffic |

## 3. Repository Layout

Single npm package for the MVP: Vite builds the browser client, while `tsx` runs the TypeScript
game server from the same repository. `shared/` contains protocol types and constants importable
by both sides. We can graduate to npm workspaces only when deployment or dependency boundaries
demand it.

```text
strikeZone/
├─ docs/                  # Living project documentation
├─ public/assets/          # Static fallback assets served by Vite
├─ server/src/             # Node.js WebSocket server
├─ shared/                 # Protocol/types, movement constants, arena layout
│  ├─ net/protocol.ts
│  ├─ movement.ts
│  └─ world/arena.ts
├─ scripts/                # Build-time tools (demo asset + manifest generator)
├─ src/                    # Browser client
│  ├─ core/                # Game loop, renderer, input, physics, asset manager
│  ├─ network/             # WebSocket transport and netcode
│  ├─ ui/                  # HUD, download lobby, menu helpers
│  └─ main.ts              # Client entry point
├─ index.html
├─ package.json
├─ tsconfig.json
└─ vite.config.ts
```

## 4. Client Architecture

### 4.1 Runtime flow

```text
main.ts
  → create AssetManager + DownloadLobby
  → open lobby, fetch/validate /version.json
  → download critical packs (streamed, SHA-256 verified)
  → "Enter Lobby" gates the start overlay
  → create Game in parallel
      → initialize renderer / scene / camera / Rapier
      → build local arena presentation
      → connect NetworkClient (non-blocking)
      → requestAnimationFrame loop
          ├─ sample input
          ├─ fixed-step local prediction (20 Hz)
          ├─ send sequenced input, retain unacked commands
          ├─ hitscan fire on mouse-down (raycast, tracers, muzzle flash)
          ├─ reconcile authoritative snapshots
          ├─ interpolate remote entities (100 ms behind)
          ├─ drive combat HUD from damage/death/respawn events
          └─ render (display refresh)
  → optional packs continue downloading in the background
  → once a cached weapon GLB exists, Game swaps the procedural view-model
```

### 4.2 Module boundaries

- **`core/Game.ts`** — owns the loop, renderer, scene, camera, prediction, reconciliation,
  remote-player interpolation, and high-level state.
- **`core/PhysicsWorld.ts`** — wraps Rapier initialization, fixed stepping, and collider helpers.
- **`core/InputController.ts`** — Pointer Lock, keyboard/mouse sampling, input buffers.
- **`core/WeaponSystem.ts`** — first-person hitscan: fire cadence, recoil, muzzle flash/light,
  predicted tracers, remote-shot tracers, and the `shoot` request. Damage stays server-authoritative.
- **`shared/combat.ts`** — combat constants plus pure ray/capsule intersection and headshot math.
- **`core/PlayerController.ts`** — planned extraction of the movement state machine currently in
  `Game`; movement constants live in `shared/movement.ts`.
- **`network/NetworkClient.ts`** — transport lifecycle, latency stats, reconnect policy, sequenced
  input send, and gameplay message callbacks.
- **`core/AssetManager.ts`** — manifest sync, IndexedDB metadata, Cache API binaries, SHA-256
  verification, streamed progress, pruning, and cached GLTF parsing.
- **`ui/DownloadLobby.ts`** — manifests the pack list, drives critical/optional downloads, shows
  per-pack progress, and gates entry on required packs.
- **`ui/`** — HUD updates and menu overlays. UI never owns game simulation.

Rendering reads simulation state. Simulation never reads meshes or DOM.

### 4.3 Renderer policy

- Use `WebGLRenderer` for MVP reliability.
- Keep renderer creation and post-processing behind a small factory so a `WebGPURenderer`
  implementation can be added without touching gameplay.
- Avoid frame-rate-dependent physics: simulate at a fixed 20 Hz (match server) and render at
  display refresh with interpolation.
- Budget: < 200 draw calls and < 1.5M triangles for the graybox MVP.

### 4.4 Physics

- Rapier runs locally for prediction and environmental presentation.
- Server is authoritative for player position, velocity, grounding, respawns, and room state.
- Physics step uses a fixed timestep accumulator (`1 / 20`).
- Collision groups: world, player, projectile, trigger.
- Client and server share movement constants (`shared/movement.ts`) and arena collider specs
  (`shared/world/arena.ts`), but only the server result is canonical.
- The native Rapier package is excluded from Vite dependency pre-bundling so its WASM/JS bridge is
  not duplicated. Production emits `rapier_wasm3d_bg-*.wasm` as a separate cacheable asset.
- The Node server imports Rapier through `@dimforge/rapier3d/rapier.js`; Node's native WASM module
  support instantiates it directly (Node 22+).

## 5. Networking Model

### 5.1 Transport and topology

- Authoritative-dedicated server per match room.
- WebSocket (TCP) for MVP because of deployment simplicity and ordered state updates.
- Binary encoding (ArrayBuffer + explicit field layout) is preferred over JSON for snapshots once
  the protocol stabilizes. Phase 0 uses JSON messages for observability.

### 5.2 Tick model

- Server simulation: **20 Hz** fixed step.
- Snapshot broadcast: **20 Hz** (one snapshot per simulation tick).
- Client input: one sequenced command per predicted fixed tick (20 Hz).
- Client renders local prediction continuously and remote players roughly **100 ms** in the past.

### 5.3 Prediction and reconciliation

Each input carries a monotonically increasing `seq` and client tick. The client stores unacked
inputs in a bounded array. Snapshots include each player's `lastProcessedSeq`, which the receiving
client uses to discard acknowledged inputs.

```text
client: sample → predict locally → send input → display prediction
server: queue input → simulate at 20 Hz → snapshot(state, lastProcessedSeq)
client: drop acked inputs → compare positions → reset + replay pending inputs if error > 0.25 m
```

- Server rejects malformed, duplicate, old, or excessively queued inputs.
- Input axes are clamped to `[-1, 1]`; yaw is normalised; pitch is clamped.
- Corrections above the threshold reset to the snapshot and replay unacknowledged commands.
- A short exponential visual offset hides small corrections without delaying real movement.
- Teleports (respawn) clear pending inputs and snap the camera.

### 5.4 Remote entity interpolation

Snapshots are timestamped on arrival and stored per remote player. Rendering samples the buffer at
`now - 100 ms`, interpolating position and shortest-arc yaw between the two surrounding states.
Large position jumps (respawns) discard stale history. This trades a small, constant delay for
jitter-free remote motion over ordered-but-variable WebSocket delivery.

### 5.5 Lag compensation

- The server keeps ~1 second of player position history (sampled every tick).
- On fire it rewinds targets to `now - (INTERPOLATION_DELAY_MS + reportedRTT / 2)`, clamped to the
  `LAG_COMPENSATION_LIMIT_MS` (300 ms) cap.
- Each shooter must include its latest RTT in the `shoot` message.
- The rewind cannot be abused to hit behind walls: the server raycasts the environment at present
  time and only accepts the nearest target in front of that impact.
- Player hits use an analytic ray-vs-Y-capsule test against the rewound position; the environment
  uses Rapier `world.castRay` with player colliders excluded.

### 5.6 Authoritative combat

- Health is 100, body damage 25, headshot multiplier 2 (50). Fire interval is 120 ms; range 140 m.
- `shoot` is rate-limited server-side at `FIRE_INTERVAL_MS * 0.85` to absorb scheduler jitter and
  rejects non-monotonic sequences, dead shooters, non-finite directions, and origins more than 3 m
  from the server eye.
- Death sets `alive = false`, increments the victim's deaths and the killer's kills, freezes the
  body, and broadcasts `death` with a relative respawn delay (3 s).
- Respawn rotates through spawn points, prefers points > 6 m from living players, restores 100 HP,
  and broadcasts `respawn`. Falling below the kill plane respawns immediately without kill credit.
- Client hit markers, damage flash, kill banner, and kill feed are driven by authoritative
  `damage`/`death` events, never by the local raycast.

### 5.7 Message types (Phase 5, protocol v5)

| Direction | Type | Purpose |
|---|---|---|
| C→S | `hello` | Protocol version, optional display name, optional requested `roomId` |
| S→C | `welcome` | Player ID, assigned `roomId`/`roomName`, room players, tick rate, server time, match state |
| C→S | `input` | Sequenced movement command (axes, sprint, jump, yaw, pitch) |
| C→S | `shoot` | Hitscan shot: sequence, origin, direction, reported RTT |
| S→C | `snapshot` | Player states plus `health`, `alive`, `kills`, `deaths`, last processed seq, match state |
| S→C | `shotFired` | Authoritative tracer endpoints and hit result |
| S→C | `damage` | Attacker/target, amount, post-hit health, headshot flag, impact point |
| S→C | `death` | Killer/victim names, headshot flag, relative respawn delay |
| S→C | `respawn` | Player ID, authoritative spawn position, restored health |
| S→C | `playerJoined` / `playerLeft` | Incremental room membership events |
| C↔S | `ping` / `pong` | RTT estimation |

All gameplay types live in `shared/net/protocol.ts`. JSON is the current encoding; binary
snapshots are a later optimization.

## 6. Server Architecture

### 6.1 MVP

- Single Node.js process, in-memory room registry (`alpha`, `bravo` at startup).
- `/health` HTTP endpoint exposing uptime, player counts, tick rate, and room summaries.
- `/rooms` HTTP endpoint returning `RoomSummary[]` for the lobby directory.
- WebSocket server on a configurable port (`PORT`, default `8080`).
- Each room owns an isolated Rapier world, player set, spawn cursor, and `MatchManager`; the
  transport layer routes sockets to a room only after `hello`.
- Optional `roomId` in `hello` selects a room; missing/full requests fall back to the
  least-populated room with space.
- Rapier world per room with shared arena colliders and dynamic crates, stepped at 20 Hz.
- Per-player kinematic capsule + character controller, validated input queue, and snapshot fan-out.
- Server remains authoritative for movement, health, damage, death, respawns, and the K/D scoreboard.
- Hitscan resolution combines a Rapier environment raycast with lag-compensated capsule tests.
- No database is required initially; scores live in memory for the session.

### 6.2 Scale path

When needed:

1. Add Redis for room directory/session handoff.
2. Add a matchmaking service and regional game-server pool.
3. Persist player profiles and match results in PostgreSQL.
4. Switch snapshots to binary; consider WebTransport/WebRTC data channels for lossy traffic.
5. Add horizontal autoscaling and per-region deployment.

### 6.3 Security

- Never trust client-reported health, ammo, score, or positions.
- Validate input rate, movement deltas, fire rate, and shot origin.
- Cap message size and rate per socket; close abusive connections.
- Use origin checks and signed session tickets when auth is introduced.
- Do not expose internal server errors to clients.

## 7. Asset Pipeline

### 7.1 Manifest contract

The manifest is served statically at `/version.json` (source: `public/version.json`) and generated
by `npm run assets:update` (or `npm run assets:all` after a Blender export). Schema version 1:

```json
{
  "schemaVersion": 1,
  "buildId": "2026-12-06.phase3",
  "generatedAt": "2026-12-06T04:42:50.419Z",
  "assets": [
    {
      "key": "arena.urban.v1",
      "name": "Urban Arena Pack",
      "description": "Graybox map kit, collision props, and spawn beacons.",
      "kind": "map",
      "priority": "critical",
      "version": "1.0.0",
      "mimeType": "model/gltf-binary",
      "url": "/assets/models/arena_urban_v1.glb",
      "bytes": 7620,
      "hash": "db15946a995c0592beca9f1555c5028f1e7f03ade523653bf274178050440ce6"
    }
  ]
}
```

`AssetManager.init()` validates the schema version, unique keys, known `kind`
(`map`/`weapon`/`audio`/`texture`/`other`), known `priority` (`critical`/`optional`), a 64-hex
SHA-256 `hash`, and a non-negative `bytes` value before use. Invalid manifests fail the lobby with a
retry path.

The Phase 6 production assets are low-poly GLBs generated reproducibly by the Blender pipeline in
`scripts/blender/` (arena props + AR-20 Mk II rifle) and registered by
`scripts/update-assets.mjs` from `scripts/asset-metadata.json`. The older demo generator remains
for bootstrapping audio and the arena placeholder.

### 7.2 Blender MCP generation contract

- Source of truth: Python builders in `scripts/blender/` (`sz_common.py`,
  `generate_arena_kit.py`, `generate_rifle_v2.py`, `generate_all.py`).
- Assets are generated either through the Blender MCP addon (`runpy.run_path`) or headlessly via
  `npm run assets:blender`, which resolves the Blender executable and runs
  `--background --factory-startup --python`.
- Each asset is built from primitives, gets a baked `Col` vertex-colour layer (height/top-face
  gradient + subtle sine variation as cheap AO), and is exported with Draco compression
  (`KHR_draco_mesh_compression`, level 6).
- The exporter enforces a **5 000 triangle** per-asset budget. Current props: barrier 252, crate
  436, ramp 104, pillar 192, rifle 940.
- Models are built with Blender +Y forward; `export_yup=True` maps that to glTF -Z so the rifle
  points down the Three.js camera's forward axis.
- `scripts/update-assets.mjs` recursively scans `public/assets/{models,audio,textures}`, validates
  each GLB (magic/version, triangle budget, Draco, `COLOR_0`), computes SHA-256 + byte size, and
  rewrites `public/version.json`. `npm run assets:check` fails CI when the manifest is stale.
- Unknown files are admitted as `optional` with derived metadata; `scripts/asset-metadata.json`
  supplies human names, semantic keys, `kind`, `priority`, and `version`, and can mark legacy files
  as `ignore`.
- Draco decoding uses Three.js `DRACOLoader` pointed at `${BASE_URL}draco/`; the decoder files are
  copied into `public/draco/` so runtime loading stays same-origin and offline-friendly.

### 7.3 Storage split

- **IndexedDB (`strikezone-assets`)** — `records` holds one row per asset (key, version, hash,
  byte size, cache key, kind, `updatedAt`, `lastUsedAt`); `meta` holds the last manifest. It is the
  version source of truth.
- **Cache API (`strikezone-assets-v1`)** — actual compressed responses under synthetic keys
  `/__strikezone-assets/<key>@<hash-prefix>`. Keys are content-addressed by hash prefix, so a new
  build or asset version cannot serve stale bytes.
- **Memory fallback** — if IndexedDB or Cache API is unavailable (private mode, quota), records and
  blobs live in `Map`s for the session and the game still runs.

`isCached()` requires both a matching IndexedDB record (hash + version + cache key) and a Cache API
entry, so a partially-written download is never treated as ready.

### 7.4 Download behavior

1. `DownloadLobby.start()` fetches `/version.json` with `cache: "no-store"` and a 12 s timeout.
2. The lobby renders every pack, probes `isCached()`, and shows cached packs immediately.
3. Critical packs download before entry, with bounded concurrency (2) and up to 2 retries.
4. Each response is read through `ReadableStream`, so the progress bar tracks real byte counts;
   progress events are throttled to ~80 ms for rendering.
5. The full SHA-256 is computed with Web Crypto and compared to the manifest before caching;
   mismatches are rejected as `AssetIntegrityError` and never stored.
6. Optional packs download automatically ~600 ms after entering the lobby (also available via a
   manual button) and update the same progress UI in the background.
7. On every manifest load, stale records/cache entries (unknown key or changed hash/version) are
   pruned in the background.

### 7.5 Cached GLTFLoader integration

`Game` asks `AssetManager.loadGLTF(key)` for the critical weapon pack. The manager resolves the
cached `Blob` from Cache API (or memory) and calls `GLTFLoader.parseAsync(arrayBuffer, basePath)`
directly, so no network request occurs on match load. The loader is configured with a cached
`DRACOLoader` (`${BASE_URL}draco/`) for Phase 6 compressed GLBs. The procedural view-model is
replaced only after a successful parse; otherwise the game keeps the fallback weapon.
`Game.refreshCachedAssets()` is called when the lobby finishes critical downloads, and again safe on
reload because the cache is checked first.

## 8. Performance Budgets

| Metric | Budget |
|---|---|
| Client JS (gzip) | < 800 KB initial (Phase 3 measured: ~223 KB) |
| Critical arena assets | < 5 MB |
| Physics WASM (gzip) | ~1.2 MB, cached independently |
| Draw calls | < 200 |
| Frame time (mid-range desktop) | < 16.6 ms |
| Network snapshot | < 8 KB/s per player target (Phase 2 JSON baseline is higher) |
| Server CPU | 8-player room < 30% of one vCPU |
| Memory per room | < 250 MB |

## 9. Observability

- Client: FPS, frame-time p95, RTT/jitter, packet loss, asset cache hits.
- Server: tick duration p95, room count, player count, disconnects, message rate.
- Development overlay toggled with `F3` (planned).
- Structured JSON logs from the server; no PII in logs.

## 10. Testing Strategy

- **Unit:** movement math, snapshot encoding/decoding, asset manifest validation, hash/version matching.
- **Integration:** WS handshake, reconnect, room join/leave, sequenced input ack, snapshot fan-out.
- **Combat:** invalid shot origins/sequences are dropped; 4 body shots or 2 headshots kill; shots are
  rate-limited; death broadcasts; respawn restores 100 HP at a spawn point; K/D updates match events.
- **Asset browser test:** download critical packs, confirm IndexedDB records + Cache API keys,
  verify cached GLB magic/parse, enter the lobby, reload, and confirm cache hits with no console errors.
- **Headless simulation:** deterministic replay of input sequences.
- **Browser smoke:** load the client, check the WebGL canvas, simulate pointer lock and firing, and
  verify authoritative `shotFired` events, the death overlay, and respawn with no console errors.
- **Manual playtests:** two clients in the same room verify remote interpolation, then 4v4 on LAN
  and simulated 100 ms latency.

## 11. Open Questions

- WebTransport vs. WebRTC data channels once netcode demands unreliable delivery.
- Character controller: kinematic capsule vs. dynamic rigid body in Rapier.
- Build pipeline for KTX2/Draco and whether to run it locally or in CI.
- Asset signing/CDN strategy for public deployment.
- Whether to keep a single package or later split `server` into its own workspace.
- LRU eviction policy and `navigator.storage.estimate()` surfacing under quota pressure.
