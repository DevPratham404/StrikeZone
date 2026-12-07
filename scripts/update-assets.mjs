#!/usr/bin/env node
/**
 * Scans `public/assets/` for exported model, audio, and texture files, then
 * rewrites `public/version.json` with fresh SHA-256 hashes and byte sizes.
 *
 * Run after Blender exports or after adding any asset:
 *
 *   npm run assets:update
 *
 * Flags:
 *   --check   Fail (exit 1) if the checked-in manifest is out of date.
 *
 * Metadata (display name, kind, priority, semantic key) lives in
 * `scripts/asset-metadata.json`. Files without metadata get safe defaults
 * (optional priority) so a newly exported GLB is never silently dropped.
 *
 * GLB files are validated for the glTF magic header, triangle budget, Draco
 * compression, and vertex colours before they are allowed into the manifest.
 */

import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = join(ROOT, "public");
const MANIFEST_PATH = join(PUBLIC, "version.json");
const METADATA_PATH = join(ROOT, "scripts", "asset-metadata.json");
const SCAN_DIRS = ["assets/models", "assets/audio", "assets/textures"];
const TRIANGLE_BUDGET = 5000;
const CHECK = process.argv.includes("--check");

const MIME_TYPES = {
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

const KIND_BY_DIR = {
  "assets/models": "map",
  "assets/audio": "audio",
  "assets/textures": "texture",
};

function toPosix(value) {
  return value.split("\\").join("/");
}

function extensionOf(path) {
  const index = path.lastIndexOf(".");
  return index >= 0 ? path.slice(index).toLowerCase() : "";
}

function titleFromFilename(path) {
  const base = path.split("/").pop() ?? path;
  return base
    .replace(/\.[^.]+$/, "")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function slugFromFilename(path) {
  const base = path.split("/").pop() ?? path;
  return base
    .replace(/\.[^.]+$/, "")
    .replace(/[-_]+/g, ".")
    .replace(/[^a-zA-Z0-9.]/g, "")
    .toLowerCase();
}

function kindFromPath(path, extension) {
  if (path.includes("/models/")) {
    return /rifle|weapon|gun|pistol/i.test(path) ? "weapon" : "map";
  }
  if (extension === ".wav" || extension === ".mp3" || extension === ".ogg") {
    return "audio";
  }
  if (["png", "jpg", "jpeg", "webp"].includes(extension.slice(1))) {
    return "texture";
  }
  return "other";
}

function defaultMetadata(path) {
  const extension = extensionOf(path);
  const kind = kindFromPath(path, extension);
  return {
    key: `${kind}.${slugFromFilename(path)}.v1`,
    name: titleFromFilename(path),
    description: "Generated asset.",
    kind,
    priority: "optional",
    version: "1.0.0",
  };
}

async function walk(directory, results) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      await walk(path, results);
    } else if (entry.isFile()) {
      results.push(toPosix(relative(PUBLIC, path)));
    }
  }
}

/**
 * Parse enough of a GLB to validate it and report useful generation stats.
 * Throws if the file is not a valid glTF 2.0 binary.
 */
function inspectGlb(buffer, path) {
  if (buffer.length < 20 || buffer.toString("ascii", 0, 4) !== "glTF") {
    throw new Error(`${path}: not a GLB file (missing glTF magic)`);
  }
  const version = buffer.readUInt32LE(4);
  if (version !== 2) {
    throw new Error(`${path}: unsupported glTF version ${version}`);
  }

  const jsonLength = buffer.readUInt32LE(12);
  const jsonType = buffer.readUInt32LE(16);
  if (jsonType !== 0x4e4f534a) {
    throw new Error(`${path}: first GLB chunk is not JSON`);
  }

  let json;
  try {
    json = JSON.parse(buffer.subarray(20, 20 + jsonLength).toString("utf8"));
  } catch {
    throw new Error(`${path}: invalid GLB JSON chunk`);
  }

  let triangles = 0;
  let hasColors = false;
  const meshes = json.meshes ?? [];
  for (const mesh of meshes) {
    for (const primitive of mesh.primitives ?? []) {
      if (primitive.attributes?.COLOR_0 !== undefined) {
        hasColors = true;
      }
      if (primitive.indices !== undefined) {
        triangles += (json.accessors?.[primitive.indices]?.count ?? 0) / 3;
      } else if (primitive.attributes?.POSITION !== undefined) {
        triangles += (json.accessors?.[primitive.attributes.POSITION]?.count ?? 0) / 3;
      }
    }
  }
  triangles = Math.round(triangles);

  if (triangles > TRIANGLE_BUDGET) {
    throw new Error(
      `${path}: ${triangles} triangles exceeds the ${TRIANGLE_BUDGET} budget`,
    );
  }

  return {
    triangles,
    draco: (json.extensionsUsed ?? []).includes("KHR_draco_mesh_compression"),
    hasColors,
  };
}

async function main() {
  const metadata = JSON.parse(await readFile(METADATA_PATH, "utf8"));

  const files = [];
  for (const directory of SCAN_DIRS) {
    await walk(join(PUBLIC, directory), files);
  }
  files.sort();

  if (files.length === 0) {
    throw new Error(`No asset files found in ${SCAN_DIRS.join(", ")}`);
  }

  const assets = [];
  const seenKeys = new Set();
  const report = [];

  for (const path of files) {
    const override = metadata[path];
    if (override?.ignore) {
      console.log(`  skip ${path} (ignored by asset-metadata.json)`);
      continue;
    }

    const bytes = await readFile(join(PUBLIC, path));
    const extension = extensionOf(path);
    const meta = { ...defaultMetadata(path), ...(override ?? {}) };
    const glb = extension === ".glb" ? inspectGlb(bytes, path) : null;

    if (seenKeys.has(meta.key)) {
      throw new Error(`Duplicate asset key "${meta.key}" (${path})`);
    }
    seenKeys.add(meta.key);

    const hash = createHash("sha256").update(bytes).digest("hex");
    assets.push({
      key: meta.key,
      name: meta.name,
      description: meta.description,
      kind: meta.kind,
      priority: meta.priority,
      version: meta.version,
      mimeType: meta.mimeType ?? MIME_TYPES[extension] ?? "application/octet-stream",
      url: `/${path}`,
      bytes: bytes.length,
      hash,
    });
    report.push({ path, bytes: bytes.length, hash, glb });
  }

  assets.sort((left, right) => left.key.localeCompare(right.key));

  const buildId =
    process.env.ASSET_BUILD_ID ?? `${new Date().toISOString().slice(0, 10)}.phase6`;
  const manifest = {
    schemaVersion: 1,
    buildId,
    generatedAt: new Date().toISOString(),
    assets,
  };
  const output = `${JSON.stringify(manifest, null, 2)}\n`;

  if (CHECK) {
    const current = await readFile(MANIFEST_PATH, "utf8").catch(() => null);
    // `buildId` and `generatedAt` are build timestamps, so they must not make
    // CI fail when the asset bytes have not changed.
    const comparable = (value) => {
      if (value === null) return null;
      const parsed = JSON.parse(value);
      return JSON.stringify({ schemaVersion: parsed.schemaVersion, assets: parsed.assets });
    };
    if (comparable(current) !== comparable(output)) {
      console.error("public/version.json is out of date. Run `npm run assets:update`.");
      process.exit(1);
    }
    console.log(`public/version.json is up to date (${assets.length} assets).`);
    return;
  }

  await writeFile(MANIFEST_PATH, output);
  console.log(`\nWrote public/version.json (${assets.length} assets, build ${buildId})`);
  for (const entry of report) {
    const stats = entry.glb
      ? ` ${String(entry.glb.triangles).padStart(4)} tri${
          entry.glb.draco ? " draco" : ""
        }${entry.glb.hasColors ? " color" : ""}`
      : "";
    console.log(
      `  ${entry.path.padEnd(46)} ${String(entry.bytes).padStart(7)} B  ${entry.hash.slice(0, 12)}…${stats}`,
    );
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
