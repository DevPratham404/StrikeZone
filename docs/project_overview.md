# StrikeZone — Project Overview

> **Status:** Phase 6 — Blender MCP Asset Pipeline
> **Repository:** https://github.com/DevPratham404/StrikeZone.git
> **Last updated:** 2026-12-07

## 1. Vision

StrikeZone is a browser-native, 3D multiplayer first-person shooter. It aims to combine the
instant-start, high-mobility feel of Krunker.io with the clean, readable presentation of
Deadshot.io/Fortnite, while using an FF/BGMI-style background asset download system so that
rich maps and cosmetics can load without making the first click feel slow.

The game should run from a URL, require no installation, and deliver a competitive match within
seconds. Depth comes from movement, aim, map knowledge, and team coordination — not from a
long onboarding grind.

## 2. Product Pillars

1. **Zero-friction entry** — one link, one loading screen, one click to play.
2. **Readable speed** — fast movement and short TTK, but silhouettes, audio, and effects remain
   clear at all times.
3. **Fair by design** — server-authoritative simulation, lag compensation, and conservative
   client trust.
4. **Progressive downloads** — the core game starts small; higher-fidelity assets stream in and
   are cached locally for instant future sessions.
5. **Ship small, iterate fast** — a focused team and a modular codebase beat a giant launch
   feature list.

## 3. Target Experience

### Core match loop

```
Launch URL → asset check (cached vs remote) → main menu / quick play
    → matchmaking → warm-up in arena → round starts
    → fight for objective / eliminate opponents → round ends
    → scoreboard → next round → match complete → progression / rematch
```

### MVP game mode — Team Deathmatch

- 4v4 or 6v6, eight-minute matches.
- First team to the score cap, or highest score at time limit, wins.
- Two symmetric spawn zones, three lanes, one elevated power position.
- Two starter weapons: an assault rifle and a close-range shotgun.
- Hitscan gunplay with server-side hit validation.
- Respawn after 3 seconds at the safest available spawn point.

Later modes: Free-for-All, Capture the Flag, and a bomb/defuse objective mode.

### Movement

- Walk, sprint, jump, crouch, and slide.
- Air control preserved but capped for predictability.
- No wall-running or double-jump in the MVP; movement should be easy to learn and hard to master.

## 4. Platform Targets

| Area | MVP target |
|---|---|
| Browsers | Latest Chrome, Edge, Firefox, Safari (desktop first) |
| Rendering | WebGL 2 baseline; optional WebGPU path after MVP |
| Input | Keyboard + mouse with Pointer Lock |
| Resolution | 1080p at 60 FPS on a mid-range discrete GPU; scalable presets |
| Network | Wired/stable Wi-Fi; smooth up to ~120 ms RTT |
| Mobile | Not supported in MVP; touch controls and mobile performance are a later phase |

## 5. Asset Delivery System (FF/BGMI-inspired)

StrikeZone should never block the menu on a large map download. The client uses a versioned
manifest and a two-tier storage strategy:

- **IndexedDB** stores manifest metadata, asset records, version hashes, sizes, and download
  state.
- **Cache API** stores the actual binary responses (`.glb`, textures, audio) for fast replay and
  offline-safe reuse.
- A background worker pre-fetches optional/high-quality assets while the player is in menus.
- Downloads are resumable, chunked where supported, integrity-checked, and retried with
  exponential backoff.
- The game can start with "essential" assets and swap in higher-detail versions when ready.
- Cache invalidation is hash/version driven, never based on filenames alone.
- Phase 6 GLBs are Draco-compressed and decoded same-origin from `public/draco/`, with shading baked
  into vertex colours to avoid a texture download pass.

## 6. System Map

```text
┌──────────────────────────── Browser client ────────────────────────────┐
│ Vite + TypeScript                                                       │
│  ├─ UI / HUD (DOM overlay)                                              │
│  ├─ Renderer (Three.js WebGL2, WebGPU-ready abstraction)                │
│  ├─ Game loop / input / camera controller                               │
│  ├─ Physics (Rapier WASM) for local prediction and presentation         │
│  ├─ Network client (WebSocket, prediction, reconciliation)              │
│  └─ Asset manager (IndexedDB metadata + Cache API binaries)             │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ WS: input + snapshots/events
┌───────────────────────────────▼─────────────────────────────────────────┐
│ Node.js game server                                                     │
│  ├─ HTTP health + asset manifest endpoint (later)                       │
│  ├─ WebSocket gateway / rooms / matchmaking                             │
│  ├─ Authoritative simulation + hit validation                           │
│  ├─ Lag compensation + snapshot encoding                                │
│  └─ In-memory rooms for MVP, persistent services later                  │
└─────────────────────────────────────────────────────────────────────────┘
```

## 7. Success Criteria

### Technical

- 60 FPS at 1080p on a mid-range desktop with 8 players in view.
- Initial critical download under 5 MB for the graybox arena.
- Cached reload to playable menu in under 2 seconds on broadband.
- No visible rubber-banding under 100 ms RTT / 1% packet loss in normal movement.
- Server can sustain 8-player rooms at 30 Hz simulation on a small VPS.

### Product

- New player can enter a match in under 30 seconds including download.
- Movement and shooting feel responsive at 60+ FPS.
- Match results feel explainable: damage direction, hit markers, and scoreboard are clear.

## 8. MVP Non-goals

- Ranked matchmaking, seasons, and battle passes.
- Skin trading, marketplace, or real-money economy.
- User-generated maps or a level editor.
- Mobile/touch support.
- Full anti-cheat with kernel components; MVP relies on server authority.
- WebGPU-only rendering or advanced ray tracing.

## 9. Current Milestone

**Phase 6 — Blender MCP Asset Pipeline.** The project now generates its low-poly arena props
(concrete barrier, steel crate, metal ramp, concrete pillar) and the AR-20 Mk II rifle from
reviewable Python builders in `scripts/blender/`. Every asset is a separate Draco-compressed GLB
with baked vertex colours and a hard 5,000-triangle budget; `scripts/update-assets.mjs` validates
the files and rewrites the SHA-256 manifest so the client picks them up. Next up: in-map dressing
and collision authoring, Team Deathmatch rules, presentation polish, performance, and deployment.

## 10. Related Documents

- [Architecture](./architecture.md)
- [File Manifest](./file_manifest.md)
- [Decision Records](./decisions.md)
- [Task Backlog](./tasks.md)
- [Bug Tracker](./bug_tracker.md)
