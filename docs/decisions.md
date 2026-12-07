# StrikeZone — Architecture Decision Records

> Record significant technical decisions here. Keep records short, immutable once accepted, and
> supersede rather than rewrite. Status values: `Proposed`, `Accepted`, `Superseded`, `Rejected`.

## Index

| ADR | Title | Status | Date |
|---|---|---|---|
| 0001 | Vite + TypeScript for the client | Accepted | 2026-12-06 |
| 0002 | Three.js with WebGL 2 first, WebGPU later | Accepted | 2026-12-06 |
| 0003 | Rapier 3D with native WASM import for physics | Accepted | 2026-12-06 |
| 0004 | WebSockets for MVP multiplayer | Accepted | 2026-12-06 |
| 0005 | Server-authoritative simulation with client prediction | Accepted | 2026-12-06 |
| 0006 | IndexedDB + Cache API for asset delivery | Accepted | 2026-12-06 |
| 0007 | Single npm package with client/server/shared folders | Accepted | 2026-12-06 |
| 0008 | DOM/CSS HUD instead of in-scene UI | Accepted | 2026-12-06 |
| 0009 | Fixed 30 Hz simulation with interpolated rendering | Superseded | 2026-12-06 |
| 0010 | 20 Hz authoritative movement with prediction and interpolation | Accepted | 2026-12-06 |

---

## ADR-0001 — Vite + TypeScript for the client

**Status:** Accepted

**Context:** We need a fast feedback loop, native ESM, modern browser output, and minimal config
for a Three.js game. Webpack and custom bundlers add maintenance overhead without clear benefit.

**Decision:** Use Vite and TypeScript. Keep configuration small and colocate client code under
`src/`. Use `vite build` for production output.

**Consequences:**
- Near-instant HMR and straightforward static deployment.
- Type safety across gameplay and networking code.
- Vite's dev server is not production infrastructure; the built client must be hosted as static
  files behind a CDN/reverse proxy.
- Large assets should bypass JS bundling and live in `public/` or a CDN.

---

## ADR-0002 — Three.js with WebGL 2 first, WebGPU later

**Status:** Accepted

**Context:** WebGPU offers modern rendering but still has uneven support, especially on older
hardware and some browser/platform combinations. Shipping only WebGPU would exclude players.
Three.js provides both a mature WebGL renderer and an evolving WebGPU path.

**Decision:** Ship the MVP with `WebGLRenderer`, requiring WebGL 2. Isolate renderer construction
so a WebGPU renderer can be introduced as an optional quality path once the gameplay loop and
performance baseline are stable.

**Consequences:**
- Broad browser compatibility and a proven asset/material pipeline.
- Slightly more abstraction than calling the renderer directly.
- WebGPU-specific features (compute, advanced post-processing) are deferred.

---

## ADR-0003 — Rapier 3D with native WASM import for physics

**Status:** Accepted

**Context:** We need WASM physics that runs identically in the browser and Node server, with
character controllers, ray casts, and deterministic fixed stepping. Cannon-es is simpler but less
performant and less actively developed for advanced queries. A custom physics layer is too costly.
Rapier's `-compat` build embeds WASM as base64, which made the initial JS bundle roughly 1.8 MB
gzipped in our first build.

**Decision:** Use the standard `@dimforge/rapier3d` package with its native ESM `.wasm` import in
both client and server. Vite emits the WASM as a separate asset (~1.2 MB gzip), and
`optimizeDeps.exclude` prevents pre-bundling from splitting the WASM/JS bridge. Step at a fixed
30 Hz with kinematic character controllers for players and standard colliders for world geometry.

**Consequences:**
- One physics API across environments and a smaller initial JS payload (~190 KB gzip).
- The WASM file must be served with the correct `application/wasm` MIME type and cached
  independently; bundlers must support direct WASM imports.
- No explicit `RAPIER.init()` call is needed with the native import path; WASM instantiation is
  part of module loading.
- Rapier is deterministic enough for practical prediction, but we do not assume bit-exact
  cross-browser determinism; the server remains authoritative.

---

## ADR-0004 — WebSockets for MVP multiplayer

**Status:** Accepted

**Context:** WebRTC data channels can provide unreliable/unordered delivery and lower latency, but
require signaling, ICE/TURN infrastructure, and more complex failure handling. The MVP first needs
a reliable, debuggable transport and a small server footprint.

**Decision:** Use TCP WebSockets (`ws`) for the MVP. Keep protocol messages versioned and
transport-agnostic so a WebTransport or WebRTC data-channel transport can be added later.

**Consequences:**
- Simple deployment behind standard HTTP reverse proxies.
- Head-of-line blocking on packet loss can cause visible hitches; mitigate with interpolation,
  input buffering, and conservative snapshot sizes.
- Revisit unreliable transport before competitive scaling if lossy-network playtests show
  unacceptable lag.

---

## ADR-0005 — Server-authoritative simulation with client prediction

**Status:** Accepted

**Context:** Client-authoritative movement and hits would be trivial to cheat. Full server
authority without prediction feels laggy for a fast FPS.

**Decision:** The server owns health, hits, scores, spawns, and the canonical player state. The
client predicts local movement from sequenced inputs, reconciles against authoritative snapshots,
and interpolates remote players. The server validates movement and fire timing.

**Consequences:**
- Responsive local input despite RTT.
- Additional complexity: input buffering, rewind, reconciliation, and lag compensation.
- Security posture improves significantly versus client authority.
- Need deterministic movement constants shared between client and server.

---

## ADR-0006 — IndexedDB + Cache API for asset delivery

**Status:** Accepted

**Context:** A single large download blocks play and wastes bandwidth on repeat visits. We want
FF/BGMI-style progressive downloads, versioning, and offline-ready caching.

**Decision:** Store asset metadata and version/hash state in IndexedDB. Store binary responses in
the Cache API. Use a versioned manifest with critical vs. optional priorities. Prefetch optional
assets in the background and verify hashes before marking them ready.

**Consequences:**
- Fast cached reloads and resumable/progressive download UX.
- Two storage APIs to manage, including quota and eviction behavior.
- Cache invalidation must be explicit and build-ID/hash driven.
- Private browsing or storage-denied contexts need a network fallback.

---

## ADR-0007 — Single npm package with client/server/shared folders

**Status:** Accepted

**Context:** The client and server share protocol types and movement constants. A monorepo with
workspaces adds configuration overhead before there is a deployment reason for it.

**Decision:** Keep one root `package.json`. Vite builds `src/`; `tsx` runs `server/src/`. Shared
code lives in `shared/`. Reassess when server deployment, dependencies, or team size warrant
workspaces.

**Consequences:**
- Simple scripts and import paths for a small team.
- Client and server dependencies are installed together.
- Must avoid importing browser-only code on the server and vice versa.
- Workspaces can be introduced later with a migration ADR.

---

## ADR-0008 — DOM/CSS HUD instead of in-scene UI

**Status:** Accepted

**Context:** FPS HUDs need crisp text, responsive layout, accessibility, and rapid iteration.
Rendering UI in WebGL adds complexity for little gameplay benefit.

**Decision:** Build menus, scoreboard, health/ammo, and notifications as DOM overlays above the
canvas. The 3D renderer handles only world-space elements such as hit markers and nameplates
(eventually using sprites/CSS2D where appropriate).

**Consequences:**
- Faster UI iteration and better text rendering.
- Needs careful pointer-events management and pause-state handling with Pointer Lock.
- DOM HUD may be captured in screenshots but is not part of the WebGL canvas; acceptable for MVP.

---

## ADR-0009 — Fixed 30 Hz simulation with interpolated rendering

**Status:** Superseded by ADR-0010

**Context:** Frame-rate-dependent physics makes movement and netcode inconsistent across devices.
The server must simulate at a stable rate, and client rendering should remain smooth at 60–144 Hz.

**Decision:** Simulate gameplay at a fixed 30 Hz on the server. The client runs the same fixed-step
local prediction where applicable and renders with interpolation. Remote entities are rendered
slightly in the past.

**Consequences:**
- Stable physics and easier reconciliation.
- Rendering needs interpolation buffers for smooth remote motion.
- Fast inputs must be buffered across ticks.
- Revisit 60 Hz simulation if playtests show 30 Hz movement feels coarse.

---

## ADR-0010 — 20 Hz authoritative movement with prediction and interpolation

**Status:** Accepted

**Context:** Phase 2 requires real multiplayer movement. The Phase 0/1 client simulated
locally at 30 Hz and the server only sent liveness ticks. A browser FPS needs responsive local
input, while positions must remain server-authoritative to resist cheating and keep players in
sync. Sending snapshots at the same rate as simulation keeps the protocol simple.

**Decision:** Simulate player movement at a fixed **20 Hz** on both the Rapier-backed server and
the predicting client (`1 / 20` second timestep). The client sends one sequenced input command per
tick containing WASD axes, sprint/jump flags, yaw, and pitch. The server maintains a per-player
input queue, simulates each command with the same movement constants and shared arena colliders,
and broadcasts a JSON snapshot every tick containing every player's position, velocity, look
angles, grounded state, and last processed input sequence.

The client applies each input immediately for prediction, retains unacknowledged inputs, and
compares its predicted position with the authoritative snapshot. When the error exceeds 0.25 m it
resets to the server state and replays the pending inputs; a short-lived visual offset smooths the
correction. Remote players are rendered 100 ms in the past using buffered snapshots and interpolated
positions/yaw.

**Consequences:**
- One shared tick rate and one shared movement/arena definition avoid client/server drift.
- 20 Hz reduces server CPU and snapshot bandwidth versus 30 or 60 Hz while remaining playable for
  a movement-focused MVP; 50 ms input granularity is acceptable for this phase.
- Prediction and reconciliation add complexity: unacked input buffering, replay, correction
  smoothing, and interpolation history.
- JSON snapshots are intentionally simple and observable; binary encoding can replace them without
  changing the prediction model.
- The server is authoritative for position, velocity, grounding, and respawns. Combat was added in
  Phase 4 (ADR-0012).

---

## ADR-0011 — Versioned asset delivery with IndexedDB metadata and Cache API binaries

**Status:** Accepted

**Context:** Phase 3 needs FF/BGMI-style background resource delivery: maps, weapons, and audio
should download once, be verified, survive reloads, and load without re-fetching on every match.
The game also must keep working when storage is unavailable (private browsing, quota errors). The
client is browser-only, so it can rely on IndexedDB, the Cache API, Web Crypto, and streaming
`fetch`, but the asset contract must stay static-host friendly.

**Decision:** Serve a static, versioned manifest at `/version.json` (schema version 1). Each entry
carries `key`, `kind`, `priority` (`critical`/`optional`), `version`, `url`, `bytes`, MIME type, and
a full SHA-256 `hash`. Split storage by responsibility:

- **IndexedDB `strikezone-assets`** stores structured records (`records`) plus the last manifest
  (`meta`) and acts as the version/validity source of truth.
- **Cache API `strikezone-assets-v1`** stores the binary responses under synthetic,
  content-addressed keys `/__strikezone-assets/<key>@<hash-prefix>`.

Downloads use `fetch(..., { cache: "no-store" })`, are read through a `ReadableStream` for real
progress, retried up to twice with exponential backoff, and hashed with Web Crypto before being
written to the cache. `isCached()` requires a matching record and cache entry. Stale records and
cache keys are pruned whenever a manifest loads. If either storage API is unavailable, the manager
falls back to in-memory records/blobs so gameplay still starts.

`DownloadLobby` gates entry on critical packs and shows per-pack/total bytes, speed, and verification
states; optional packs continue in the background. `AssetManager.loadGLTF()` parses the cached GLB
with `GLTFLoader.parseAsync()` using the cached bytes, and `Game` swaps its procedural weapon for
the cached model when available.

**Consequences:**
- Assets survive reloads and avoid repeat downloads; the reload test showed critical packs ready
  from cache in ~1.3 s with 4/4 entries warm.
- Hash verification prevents corrupt or tampered packs from being served.
- Content-addressed cache keys make invalidation trivial: changing a hash produces a new key.
- IndexedDB + Cache API are two sources of truth; `isCached()` checks both so partial writes cannot
  masquerade as ready.
- Cache API is same-origin only; a future CDN must either be same-origin, CORS-enabled, or proxy
  binaries through the app origin.
- Storage pressure still needs explicit LRU eviction and `navigator.storage.estimate()` UX (later).
- The demo assets are generated by `scripts/generate-demo-assets.mjs`, keeping the manifest/hash
  contract testable without shipping large binaries.

---

## ADR-0012 — Server-authoritative hitscan with lag compensation

**Status:** Accepted

**Context:** Phase 4 adds shooting, damage, death, respawns, and a K/D scoreboard. A browser FPS
needs immediate local feedback, but trusting the client's reported hit would let a modified client
kill anyone, never miss, or fabricate scores. At the same time, pure present-time server raycasts
feel wrong for players with latency: they aim where the target was when they fired, not where it is
by the time the packet arrives.

**Decision:** Split the shot into predicted feedback and authoritative damage.

- **Client (`WeaponSystem`)** fires on mouse-down with a Three.js `Raycaster` from the camera,
  subject to the shared 120 ms cadence. It immediately draws a muzzle flash, light, recoil, and a
  local tracer using the first solid mesh hit (nameplate sprites are ignored). It sends a `shoot`
  message with a monotonic sequence, camera origin/direction, and its latest RTT. The local raycast
  never applies damage or shows a hit marker.
- **Server** validates the shot: shooter alive, sequence strictly increasing, direction finite and
  non-zero, origin within 3 m of the server eye, and at least `FIRE_INTERVAL_MS * 0.85` since the
  last accepted shot. It raycasts the arena/crates with Rapier `world.castRay`, excluding player
  colliders. It rewinds each living target by `INTERPOLATION_DELAY_MS + reportedRTT / 2`, capped at
  300 ms, and runs the shared analytic ray-vs-Y-capsule test against that historical position. The
  nearest target in front of the environment impact is hit.
- **Damage** is 25 body / 50 headshot, health 100. The server broadcasts `shotFired` (tracer
  endpoints), `damage` (post-hit health, point, headshot), `death` (names, relative respawn delay),
  and `respawn` (authoritative position, restored health). `snapshot` carries `health`, `alive`,
  `kills`, and `deaths`.
- **Death/respawn** freezes the victim for 3 s, broadcasts a relative countdown, then respawns at a
  spawn point at least 6 m from living players when possible. Falling below the kill plane respawns
  immediately without crediting a kill. Scores are in-memory for the session.
- **Client HUD** reacts only to authoritative events: hit markers when the local player is the
  attacker, damage flash when the local player is the target, kill feed/banner from `death`, and a
  death overlay with countdown from `respawnInMs`. Dead input is neutralized but still sequenced.

Protocol version is bumped to **3** because snapshots gain required fields and new message types
appear. Older clients are rejected at `hello` rather than silently mis-parsing combat state.

**Consequences:**
- Cheating requires forging plausible origins, directions, cadence, and timing rather than simply
  claiming a hit; damage and scores remain server-owned.
- Lag compensation keeps shots fair for typical RTTs while the 300 ms cap bounds how far a shooter
  can rewind.
- The environment raycast uses present-time geometry, so a target fully behind a wall cannot be hit
  even if its rewound capsule was briefly visible.
- The analytic capsule test is cheap and deterministic on both sides and avoids per-shot Rapier
  shape queries for every target.
- Combat is verified by WebSocket integration tests (4 body shots, 2 headshots, rate limiting,
  invalid origins, respawn, K/D) and a headless browser test for the death overlay and firing path.
- Ammo, reloads, multiple weapons, and teams remain future work; the current model is a single
  infinite-ammo rifle.

---

## ADR-0013 — Procedural Web Audio API & Authoritative Match State Machine

**Status:** Accepted

**Context:** Phase 5 requires responsive spatial audio (gunshots, impacts, footsteps, hit markers, respawns) without blocking on external audio decoding, plus structured match rounds (`WARMUP`, `ACTIVE`, `ROUND_OVER`) with a countdown timer and frag limit.

**Decision:**
- Implement `src/core/SoundManager.ts` using the Web Audio API with procedural synthesis and `PannerNode` (`HRTF`) spatialization updated from the player's camera position and orientation.
- Implement `server/src/match/MatchManager.ts` on the authoritative server and upgrade `shared/net/protocol.ts` to v4 to broadcast `MatchStateSnapshot` (`phase`, `roundNumber`, `timeRemainingMs`, `fragLimit`, `winnerId`, `winnerName`) on `welcome` and `snapshot` messages.

**Consequences:**
- Zero-latency audio feedback on first user gesture with accurate 3D directional cues for remote gunfire and impacts.
- Every client stays synchronized with the server's match phase, countdown timer, and end-of-round winner summary.

---

## ADR-0014 — One Rapier World Per Room with an HTTP Room Directory

**Status:** Accepted

**Context:** Phase 5 requires visible active rooms, per-room player counts, and round timers in the lobby. The original server kept a single implicit world, so multiple matches could not run concurrently and clients could not choose where to play.

**Decision:**
- Extract all per-match state into `server/src/room/Room.ts`: its own Rapier `World`, player map, collider handles, spawn cursor, input queue, combat resolution, and `MatchManager`.
- Keep `server/src/index.ts` as a transport router. It owns the HTTP server, the WebSocket server, the fixed 20 Hz loop over every room, and a socket→`{ room, playerId }` map.
- Defer player creation until `hello`. `HelloMessage` gains an optional `roomId`; `WelcomeMessage` echoes the assigned `roomId`/`roomName` so the client always knows where it landed (requests for a missing or full room fall back to the least-populated room).
- Add `GET /rooms` returning `RoomSummary[]` (`id`, `name`, `players`, `maxPlayers`, `phase`, `roundNumber`, `timeRemainingMs`), and include the same summaries in `/health`. `/rooms` is proxied by Vite in dev and preview.
- The lobby polls `/rooms` every 3 s, renders selectable room cards, and passes the chosen `roomId` to `NetworkClient.joinRoom()`. The client remembers the room across reconnects.
- Bump the protocol to v5.

**Consequences:**
- Rooms are fully isolated simulations; a match reset, lag-compensation history, or player disconnect in one room cannot affect another.
- Clients can pick a room from live player counts and phase/timer information before deploying.
- The router stays small as rooms are added; horizontal scaling can later map rooms to separate processes or machines without changing the client contract.
- Room roster is currently a fixed in-process list (`alpha`, `bravo`); dynamic room creation and matchmaking remain future work.

---

## ADR-0015 — Blender MCP Asset Pipeline with Draco + Vertex Colours

**Status:** Accepted

**Context:** Phase 6 needs a repeatable way to produce stylized low-poly arena props and a replacement rifle viewmodel, keep each asset under a web-friendly triangle budget, and refresh the hash-based manifest without hand-editing `public/version.json`. Blender is available through the MCP addon and can also run headless.

**Decision:**
- Author assets as Python builders under `scripts/blender/`: `sz_common.py` (primitives, palette, vertex-colour baking, export), `generate_arena_kit.py` (barrier, crate, ramp, pillar), `generate_rifle_v2.py`, and `generate_all.py`.
- Generate through the Blender MCP addon (or `npm run assets:blender`, which resolves the Blender binary and runs `--background --factory-startup --python`).
- Export each asset as a separate Draco-compressed GLB with `KHR_draco_mesh_compression` (level 6), using glTF Y-up so Blender +Y forward becomes glTF -Z.
- Bake shading into a `Col` per-corner byte-colour layer instead of textures: a height/top-face gradient plus subtle sine variation approximates ambient occlusion and keeps draw setup trivial.
- Enforce the **< 5 000 triangles** budget inside the exporter and again when scanning GLBs.
- Add `scripts/update-assets.mjs` to recursively scan `public/assets/`, validate GLBs, compute SHA-256 and sizes, and rewrite `public/version.json`. Human metadata lives in `scripts/asset-metadata.json`; unknown files default to `optional`; legacy files can be marked `ignore`.
- Serve the Three.js Draco decoder from `public/draco/` and configure `AssetManager`'s `DRACOLoader` with `${BASE_URL}draco/`, keeping loading same-origin and offline-friendly.

**Consequences:**
- Assets are reproducible and reviewable as code; changing a dimension or colour is a diff, not a binary blob edit.
- The triangle budget and vertex colours keep download and GPU cost low with no texture compression step yet.
- The manifest can never drift from the bytes on disk: `npm run assets:check` fails if it is stale.
- The pipeline is Blender-version sensitive (tested on Blender 5.1.2 with the glTF exporter's Draco library); the exporter raises early if the budget or export options change.
- Textures, normal maps, LODs, and automated GLB visual regression checks remain future work.
