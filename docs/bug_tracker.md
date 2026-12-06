# StrikeZone — Bug Tracker

> Log reproducible defects and their fixes here. Do not delete closed bugs; move them to the
> archive section with their resolution. Include environment, symptoms, root cause, and fix.

## Open Bugs

_None._

## In Progress

_None._

## Resolved

### BUG-001 — Rapier WASM crashes on startup in Vite dev

- **Status:** Fixed
- **Severity:** Critical
- **Reported:** 2026-12-06
- **Environment:** Chrome 143 (headless, SwiftShader), Vite 8.4.1, Rapier 0.21.0
- **Area:** Client / Tooling / Physics

**Symptom**

`TypeError: Cannot set properties of undefined (setting '0')` during `RigidBody.translation()`
immediately after creating the player body. The HUD showed `STARTUP FAILED`.

**Root cause**

Vite's dependency pre-bundling duplicated/split the Rapier WASM bridge when importing the native
`@dimforge/rapier3d` package. The wasm instance and JavaScript glue were evaluated through
different module graphs, so the raw RigidBodySet call received an invalid scratch array.

**Fix**

- Excluded `@dimforge/rapier3d` from `optimizeDeps` in `vite.config.ts`.
- Switched from the base64 `-compat` package to the native WASM package, which also reduced the
  initial JS bundle.
- Verified via headless Chrome CDP that the scene renders, Rapier steps, and the WebSocket reaches
  `ONLINE`.

**Verification**

`npm run typecheck` and `npm run build` pass; arena boots with `RENDERER + RAPIER ONLINE`.


## Template

```markdown
### BUG-000 — Short title

- **Status:** Open | In Progress | Fixed | Won't Fix
- **Severity:** Critical | High | Medium | Low
- **Reported:** YYYY-MM-DD
- **Environment:** Browser/OS/device, commit hash
- **Area:** Client | Server | Netcode | Assets | Tooling

**Steps to reproduce**
1.

**Expected**

**Actual / error output**
```text
paste relevant console/server output
```

**Root cause**

**Fix / commit**

**Verification**
```

## Notes

- For network bugs, always record RTT, packet loss, and server tick rate.
- For rendering bugs, record GPU/browser and whether WebGL 2 is available.
- Use the console's exact error text in the report.
