#!/usr/bin/env node
/**
 * Runs the Blender asset pipeline headlessly.
 *
 * Blender is not always on PATH (notably on macOS), so this wrapper resolves
 * the executable from:
 *   1. BLENDER_PATH
 *   2. /Applications/Blender.app/Contents/MacOS/Blender (macOS)
 *   3. `blender` on PATH
 *
 * Usage: `npm run assets:blender`
 */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "generate_all.py");

const candidates = [
  process.env.BLENDER_PATH,
  "/Applications/Blender.app/Contents/MacOS/Blender",
  "/usr/bin/blender",
  "blender",
].filter(Boolean);

function resolveBlender() {
  for (const candidate of candidates) {
    if (candidate.includes("/")) {
      if (existsSync(candidate)) {
        return candidate;
      }
      continue;
    }
    const probe = spawnSync("which", [candidate], { encoding: "utf8" });
    if (probe.status === 0) {
      return probe.stdout.trim();
    }
  }
  return null;
}

const blender = resolveBlender();
if (!blender) {
  console.error(
    "Blender executable not found. Set BLENDER_PATH or add `blender` to PATH.",
  );
  process.exit(1);
}

console.log(`[assets] Blender: ${blender}`);
console.log(`[assets] Script:  ${SCRIPT}`);

const result = spawnSync(
  blender,
  ["--background", "--factory-startup", "--python", SCRIPT],
  { stdio: "inherit" },
);

if (result.status !== 0) {
  process.exit(result.status ?? 1);
}
