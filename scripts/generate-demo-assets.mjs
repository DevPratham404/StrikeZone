#!/usr/bin/env node
/**
 * Generates small, valid demo assets plus the versioned manifest used by the
 * Phase 3 asset manager. Run with `npm run assets:generate`.
 *
 * Production art will replace these files; the manifest/hash contract stays
 * the same, so the client does not change.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = join(ROOT, "public");

// ---------------------------------------------------------------------------
// GLB builder (no external dependency, just glTF 2.0 primitives)
// ---------------------------------------------------------------------------

function boxCorners(min, max) {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  return [
    // +X
    [[[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], [1, 0, 0]],
    // -X
    [[[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0]],
    // +Y
    [[[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]], [0, 1, 0]],
    // -Y
    [[[x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1]], [0, -1, 0]],
    // +Z
    [[[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1]],
    // -Z
    [[[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], [0, 0, -1]],
  ];
}

function buildBoxes(boxes) {
  const positions = [];
  const normals = [];
  const colors = [];
  const indices = [];
  let vertexOffset = 0;

  for (const box of boxes) {
    const [r, g, b] = box.color;
    for (const [quad, normal] of boxCorners(box.min, box.max)) {
      for (const vertex of quad) {
        positions.push(...vertex);
        normals.push(...normal);
        colors.push(r, g, b);
      }
      indices.push(
        vertexOffset,
        vertexOffset + 1,
        vertexOffset + 2,
        vertexOffset,
        vertexOffset + 2,
        vertexOffset + 3,
      );
      vertexOffset += 4;
    }
  }

  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    colors: Float32Array.from(colors),
    indices: Uint16Array.from(indices),
    min: [
      Math.min(...positions.filter((_, index) => index % 3 === 0)),
      Math.min(...positions.filter((_, index) => index % 3 === 1)),
      Math.min(...positions.filter((_, index) => index % 3 === 2)),
    ],
    max: [
      Math.max(...positions.filter((_, index) => index % 3 === 0)),
      Math.max(...positions.filter((_, index) => index % 3 === 1)),
      Math.max(...positions.filter((_, index) => index % 3 === 2)),
    ],
    count: vertexOffset,
  };
}

function createGlb(boxes, name) {
  const geometry = buildBoxes(boxes);
  const positionBytes = Buffer.from(geometry.positions.buffer);
  const normalBytes = Buffer.from(geometry.normals.buffer);
  const colorBytes = Buffer.from(geometry.colors.buffer);
  const indexBytes = Buffer.from(geometry.indices.buffer);

  const bin = Buffer.concat([positionBytes, normalBytes, colorBytes, indexBytes]);
  const binPadded = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);

  const gltf = {
    asset: { version: "2.0", generator: "StrikeZone demo asset generator" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name }],
    meshes: [
      {
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 },
            indices: 3,
            material: 0,
          },
        ],
      },
    ],
    materials: [
      {
        name: "DemoMetal",
        pbrMetallicRoughness: {
          baseColorFactor: [1, 1, 1, 1],
          metallicFactor: 0.58,
          roughnessFactor: 0.38,
        },
        emissiveFactor: [0.04, 0.012, 0],
      },
    ],
    buffers: [{ byteLength: binPadded.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: positionBytes.length, target: 34962 },
      {
        buffer: 0,
        byteOffset: positionBytes.length,
        byteLength: normalBytes.length,
        target: 34962,
      },
      {
        buffer: 0,
        byteOffset: positionBytes.length + normalBytes.length,
        byteLength: colorBytes.length,
        target: 34962,
      },
      {
        buffer: 0,
        byteOffset: positionBytes.length + normalBytes.length + colorBytes.length,
        byteLength: indexBytes.length,
        target: 34963,
      },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: geometry.count,
        type: "VEC3",
        min: geometry.min,
        max: geometry.max,
      },
      {
        bufferView: 1,
        componentType: 5126,
        count: geometry.count,
        type: "VEC3",
      },
      {
        bufferView: 2,
        componentType: 5126,
        count: geometry.count,
        type: "VEC3",
      },
      {
        bufferView: 3,
        componentType: 5123,
        count: geometry.indices.length,
        type: "SCALAR",
      },
    ],
  };

  const json = Buffer.from(JSON.stringify(gltf));
  const jsonPadded = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);

  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // glTF
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonPadded.length + 8 + binPadded.length, 8);

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonPadded.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4); // JSON

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binPadded.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4); // BIN

  return Buffer.concat([header, jsonHeader, jsonPadded, binHeader, binPadded]);
}

// ---------------------------------------------------------------------------
// WAV builder
// ---------------------------------------------------------------------------

function createWav(samples, sampleRate = 44100) {
  const data = Buffer.alloc(samples.length * 2);
  for (let index = 0; index < samples.length; index += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[index]));
    data.writeInt16LE(Math.round(clamped * 32767), index * 2);
  }

  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);

  return Buffer.concat([header, data]);
}

function combatPack() {
  const sampleRate = 22050;
  const length = Math.floor(sampleRate * 0.9);
  const samples = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    const t = index / sampleRate;
    const envelope = Math.exp(-t * 5.5);
    const sweep = 150 + 80 * Math.exp(-t * 3);
    const noise = Math.sin(index * 12.9898) * 43758.5453;
    const grain = (noise - Math.floor(noise)) * 2 - 1;
    samples[index] =
      envelope *
      (Math.sin(2 * Math.PI * sweep * t) * 0.55 + grain * 0.18 * Math.exp(-t * 10));
  }
  return createWav(samples, sampleRate);
}

function uiPack() {
  const sampleRate = 22050;
  const length = Math.floor(sampleRate * 0.22);
  const samples = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    const t = index / sampleRate;
    const envelope = Math.exp(-t * 18);
    samples[index] = Math.sin(2 * Math.PI * (880 + 220 * t) * t) * envelope * 0.35;
  }
  return createWav(samples, sampleRate);
}

// ---------------------------------------------------------------------------
// Assets + manifest
// ---------------------------------------------------------------------------

const weapon = createGlb(
  [
    // Receiver
    { min: [-0.075, -0.065, -0.2], max: [0.075, 0.07, 0.2], color: [0.23, 0.29, 0.36] },
    // Barrel
    { min: [-0.028, -0.028, -0.58], max: [0.028, 0.028, -0.2], color: [0.11, 0.14, 0.18] },
    // Barrel shroud
    { min: [-0.045, -0.045, -0.4], max: [0.045, 0.045, -0.24], color: [0.3, 0.38, 0.47] },
    // Stock
    { min: [-0.058, -0.05, 0.2], max: [0.058, 0.045, 0.42], color: [0.16, 0.2, 0.25] },
    // Magazine
    { min: [-0.045, -0.22, -0.06], max: [0.045, -0.04, 0.04], color: [0.13, 0.16, 0.2] },
    // Grip
    { min: [-0.04, -0.19, 0.09], max: [0.04, -0.05, 0.18], color: [0.12, 0.15, 0.19] },
    // Sight block
    { min: [-0.035, 0.07, -0.1], max: [0.035, 0.13, 0.0], color: [1.0, 0.36, 0.12] },
    // Muzzle accent
    { min: [-0.04, -0.04, -0.62], max: [0.04, 0.04, -0.56], color: [1.0, 0.42, 0.16] },
  ],
  "AR-20 Rifle",
);

const arenaKit = createGlb(
  [
    { min: [-1.2, 0, -1.2], max: [1.2, 0.16, 1.2], color: [0.12, 0.15, 0.19] },
    { min: [-0.22, 0.16, -0.22], max: [0.22, 3.4, 0.22], color: [0.2, 0.26, 0.33] },
    { min: [-1.5, 2.8, -0.12], max: [1.5, 3.05, 0.12], color: [1.0, 0.38, 0.13] },
    { min: [-1.5, 3.05, -0.08], max: [-1.25, 3.6, 0.08], color: [0.24, 0.31, 0.39] },
    { min: [1.25, 3.05, -0.08], max: [1.5, 3.6, 0.08], color: [0.24, 0.31, 0.39] },
    { min: [-0.65, 0.16, -0.65], max: [-0.4, 1.1, -0.4], color: [0.24, 0.31, 0.39] },
    { min: [0.4, 0.16, 0.4], max: [0.65, 1.1, 0.65], color: [0.24, 0.31, 0.39] },
  ],
  "Urban Arena Kit",
);

const assets = [
  {
    key: "arena.urban.v1",
    name: "Urban Arena Pack",
    description: "Graybox map kit, collision props, and spawn beacons.",
    kind: "map",
    priority: "critical",
    version: "1.0.0",
    mimeType: "model/gltf-binary",
    file: "assets/models/arena_urban_v1.glb",
    data: arenaKit,
  },
  {
    key: "weapon.rifle.v1",
    name: "AR-20 Rifle",
    description: "First-person assault rifle model and view-model rig.",
    kind: "weapon",
    priority: "critical",
    version: "1.0.0",
    mimeType: "model/gltf-binary",
    file: "assets/models/weapon_rifle_v1.glb",
    data: weapon,
  },
  {
    key: "audio.combat.v1",
    name: "Combat Audio Pack",
    description: "Weapon body, impacts, and arena ambience samples.",
    kind: "audio",
    priority: "optional",
    version: "1.0.0",
    mimeType: "audio/wav",
    file: "assets/audio/combat_v1.wav",
    data: combatPack(),
  },
  {
    key: "audio.ui.v1",
    name: "UI Audio Pack",
    description: "Menu clicks, deploy cues, and countdown stingers.",
    kind: "audio",
    priority: "optional",
    version: "1.0.0",
    mimeType: "audio/wav",
    file: "assets/audio/ui_v1.wav",
    data: uiPack(),
  },
];

for (const asset of assets) {
  const path = join(PUBLIC, asset.file);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, asset.data);
}

const manifestAssets = [];
for (const asset of assets) {
  const path = join(PUBLIC, asset.file);
  const bytes = await readFile(path);
  manifestAssets.push({
    key: asset.key,
    name: asset.name,
    description: asset.description,
    kind: asset.kind,
    priority: asset.priority,
    version: asset.version,
    mimeType: asset.mimeType,
    url: `/${asset.file}`,
    bytes: bytes.length,
    hash: createHash("sha256").update(bytes).digest("hex"),
  });
}

const manifest = {
  schemaVersion: 1,
  buildId: "2026-12-06.phase3",
  generatedAt: new Date().toISOString(),
  assets: manifestAssets,
};

await writeFile(join(PUBLIC, "version.json"), `${JSON.stringify(manifest, null, 2)}\n`);

console.log(`Wrote ${manifest.assets.length} assets and public/version.json`);
for (const asset of manifest.assets) {
  console.log(`  ${asset.key.padEnd(18)} ${String(asset.bytes).padStart(8)} B  ${asset.hash.slice(0, 12)}…`);
}
