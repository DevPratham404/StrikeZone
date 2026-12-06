# Runtime game assets

Phase 3 serves game packs through the versioned manifest at `public/version.json` and the browser
`AssetManager` (IndexedDB metadata + Cache API binaries).

- `models/*.glb` — compressed glTF map and weapon packs.
- `audio/*.wav` — combat and UI audio packs.

The checked-in files are small, valid demo assets generated reproducibly by
`npm run assets:generate` (`scripts/generate-demo-assets.mjs`). Production art can replace the
files directly; run the generator (or update hashes) so `/version.json` matches the bytes, because
the client rejects any pack whose SHA-256 does not match the manifest.
