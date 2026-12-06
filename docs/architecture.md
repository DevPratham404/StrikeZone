# StrikeZone — Architecture

> **Status:** Phase 2 netcode implemented; update this document as implementation lands.
> **Last updated:** 2026-12-06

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
├─ src/                    # Browser client
│  ├─ assets/              # IndexedDB + Cache API asset manager
│  ├─ core/                # Game loop, renderer, input, physics
│  ├─ network/             # WebSocket transport and netcode
│  ├─ ui/                  # HUD/menu helpers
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
  → create Game
  → initialize renderer / scene / camera / Rapier
  → build local arena presentation
  → connect NetworkClient (non-blocking)
  → requestAnimationFrame loop
      ├─ sample input
      ├─ fixed-step local prediction (20 Hz)
      ├─ send sequenced input, retain unacked commands
      ├─ reconcile authoritative snapshots
      ├─ interpolate remote entities (100 ms behind)
      └─ render (display refresh)
```

### 4.2 Module boundaries

- **`core/Game.ts`** — owns the loop, renderer, scene, camera, prediction, reconciliation,
  remote-player interpolation, and high-level state.
- **`core/PhysicsWorld.ts`** — wraps Rapier initialization, fixed stepping, and collider helpers.
- **`core/InputController.ts`** — Pointer Lock, keyboard/mouse sampling, input buffers.
- **`core/PlayerController.ts`** — planned extraction of the movement state machine currently in
  `Game`; movement constants live in `shared/movement.ts`.
- **`network/NetworkClient.ts`** — transport lifecycle, latency stats, reconnect policy, sequenced
  input send, and gameplay message callbacks.
- **`assets/AssetManager.ts`** — manifest sync, IndexedDB metadata, Cache API binaries, progress.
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

- Planned for Phase 4 combat, not yet implemented.
- Server will keep ~1 second of player hitbox history.
- On fire, the server rewinds hitboxes to the shooter's estimated render time.
- MVP uses a capped rewind window (150 ms) to limit abuse.

### 5.6 Message types (Phase 2)

| Direction | Type | Purpose |
|---|---|---|
| C→S | `hello` | Protocol version and optional display name |
| S→C | `welcome` | Player ID, room players, tick rate, server time |
| C→S | `input` | Sequenced movement command (axes, sprint, jump, yaw, pitch) |
| S→C | `snapshot` | All player states plus last processed input sequence |
| S→C | `playerJoined` / `playerLeft` | Incremental room membership events |
| C↔S | `ping` / `pong` | RTT estimation |

All gameplay types live in `shared/net/protocol.ts`. JSON is the Phase 2 encoding; binary
snapshots are a later optimization.

## 6. Server Architecture

### 6.1 MVP

- Single Node.js process, in-memory room registry.
- `/health` HTTP endpoint exposing uptime, player count, tick, and tick rate.
- WebSocket server on a configurable port (`PORT`, default `8080`).
- One implicit room for all connected sessions; room/match lifecycle is Phase 4.
- Rapier world with shared arena colliders and dynamic crates, stepped at 20 Hz.
- Per-player kinematic capsule + character controller, validated input queue, and snapshot fan-out.
- Server remains authoritative for movement and respawns; no database required initially.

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

### 7.1 Manifest contract (planned)

```json
{
  "schemaVersion": 1,
  "buildId": "2026-12-06.1",
  "assets": [
    {
      "key": "arena.desert",
      "url": "/assets/arena-desert.glb",
      "hash": "sha256:…",
      "bytes": 1843200,
      "priority": "critical",
      "variant": "high"
    }
  ]
}
```

### 7.2 Storage split

- **IndexedDB (`strikezone-assets` / `records`)** — manifest copy, asset keys, hashes, byte
  sizes, download status, last-used timestamps.
- **Cache API (`strikezone-v1`)** — actual compressed responses. Cache keys are manifest URLs,
  invalidated by build ID/hash.

### 7.3 Download behavior

1. Fetch manifest with cache-busting.
2. Compare hashes against IndexedDB records.
3. Mark critical assets required for the first match; fetch in parallel with concurrency limits.
4. Prefetch non-critical variants in the background when the browser is idle.
5. Verify hashes before marking ready.
6. Evict least-recently-used optional assets under storage pressure.
7. Fall back to network if storage is unavailable (private browsing, quota errors).

## 8. Performance Budgets

| Metric | Budget |
|---|---|
| Client JS (gzip) | < 800 KB initial (Phase 0 measured: ~190 KB) |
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

- **Unit:** movement math, snapshot encoding/decoding, asset manifest diffing.
- **Integration:** WS handshake, reconnect, room join/leave, sequenced input ack, snapshot fan-out.
- **Headless simulation:** deterministic replay of input sequences.
- **Browser smoke:** Playwright loads the client, checks WebGL canvas, no console errors.
- **Manual playtests:** two clients in the same room verify remote interpolation, then 4v4 on LAN
  and simulated 100 ms latency.

## 11. Open Questions

- WebTransport vs. WebRTC data channels once netcode demands unreliable delivery.
- Character controller: kinematic capsule vs. dynamic rigid body in Rapier.
- Build pipeline for KTX2/Draco and whether to run it locally or in CI.
- Asset signing/CDN strategy for public deployment.
- Whether to keep a single package or split `server` into its own workspace before Phase 3.
