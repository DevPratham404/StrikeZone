# Runtime game assets

Phase 3 serves game packs through the versioned manifest at `public/version.json` and the browser
`AssetManager` (IndexedDB metadata + Cache API binaries).

- `models/*.glb` — Draco-compressed glTF map props and the AR-20 Mk II rifle.
- `audio/*.wav` — combat and UI audio packs.

Phase 6 production props are generated reproducibly by the Blender pipeline in
`scripts/blender/` (see its README). The older demo generator still exists for bootstrapping:
`npm run assets:generate` runs it and then refreshes the manifest.

After any export or file replacement, regenerate hashes so the client does not reject the pack:

```bash
npm run assets:update
```

The client rejects any pack whose SHA-256 does not match the manifest. Draco decoding is wired
through `public/draco/` and `AssetManager`'s `DRACOLoader`.
