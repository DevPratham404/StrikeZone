# Blender asset pipeline

Generates the low-poly, vertex-coloured, Draco-compressed `.glb` props and the
AR-20 Mk II rifle used by StrikeZone. Everything is built from code, so the
assets are reproducible and reviewable.

## Asset specs

| Asset | File | Tris | Budget | Notes |
|---|---|---:|---:|---|
| Concrete Barrier | `barrier_concrete_v1.glb` | 252 | 5 000 | Jersey barrier, hazard plates, drain slots |
| Steel Crate | `crate_steel_v1.glb` | 436 | 5 000 | Edge rails, corner guards, hazard chevrons |
| Metal Ramp | `ramp_metal_v1.glb` | 104 | 5 000 | Walkable wedge, side rails, grip strips |
| Concrete Pillar | `pillar_concrete_v1.glb` | 192 | 5 000 | Octagonal shaft, accent band, grooves |
| AR-20 Mk II | `weapon_rifle_v2.glb` | 940 | 5 000 | Receiver, optic, handguard, curved mag |

Shared constraints enforced by `sz_common.export_asset()`:

- **< 5 000 triangles** per asset (the exporter raises otherwise).
- **Draco mesh compression** level 6, 14-bit positions, 10-bit normals/colours.
- **Vertex colours** baked into a `Col` byte-colour layer: a height/top-face
  gradient plus a subtle sine variation acts as cheap ambient occlusion, so no
  texture downloads or UV baking are required.
- **Y-up glTF.** Models are built with Blender +Y as forward; the exporter maps
  that to -Z, matching the Three.js camera.
- Audio and textures are not produced here; they stay on the Phase 3 demo
  generator until real audio/texture passes land.

## Generate from Blender (MCP)

With the Blender MCP addon running, execute this from the MCP tool or Blender's
Python console:

```python
import runpy
runpy.run_path(
    "scripts/blender/generate_all.py",
    run_name="__main__",
)
```

The pipeline prints one `SZ_ASSET {...}` JSON line per exported file, including
triangle count and byte size, and fails if any asset exceeds the budget.

Individual stages:

```python
runpy.run_path("scripts/blender/generate_arena_kit.py", run_name="__main__")
runpy.run_path("scripts/blender/generate_rifle_v2.py", run_name="__main__")
```

## Generate from the CLI

```bash
npm run assets:blender            # finds Blender, runs headless, writes GLBs
npm run assets:update             # hashes assets and rewrites public/version.json
npm run assets:all                # both of the above
```

`scripts/blender/run.mjs` resolves Blender from `BLENDER_PATH`, then
`/Applications/Blender.app/Contents/MacOS/Blender`, then `blender` on `PATH`.

## Manifest automation

`scripts/update-assets.mjs` recursively scans:

- `public/assets/models/*.glb`
- `public/assets/audio/*`
- `public/assets/textures/*`

It validates each GLB (magic header, glTF 2.0, triangle budget, Draco,
`COLOR_0`), computes SHA-256 and byte sizes, and rewrites
`public/version.json`. Display metadata lives in `scripts/asset-metadata.json`;
unknown files are added with `optional` priority so a new export is never
silently dropped.

```bash
npm run assets:update   # write manifest
npm run assets:check    # CI: fail if version.json is stale
```

Because the client rejects any pack whose SHA-256 does not match the manifest,
always run `assets:update` after exporting or replacing a file.

## Draco in the browser

The client loads Draco-compressed GLBs through `DRACOLoader`. The decoder is
copied from Three.js into `public/draco/` so asset loading stays same-origin and
offline-friendly:

```bash
cp node_modules/three/examples/jsm/libs/draco/gltf/draco_{decoder.js,decoder.wasm,wasm_wrapper.js} public/draco/
```

`AssetManager` points `DRACOLoader` at `${BASE_URL}draco/`.
