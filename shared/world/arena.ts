/**
 * Canonical graybox arena layout. The client builds visuals from these specs
 * and the server builds collision geometry from the same values, so prediction
 * and authoritative simulation stay aligned.
 */

export interface StaticBoxSpec {
  width: number;
  height: number;
  depth: number;
  x: number;
  y: number;
  z: number;
}

export interface CrateSpec {
  size: number;
  x: number;
  y: number;
  z: number;
}

export interface SpawnPoint {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export const ARENA_FLOOR: StaticBoxSpec = {
  width: 80,
  height: 0.5,
  depth: 80,
  x: 0,
  y: -0.25,
  z: 0,
};

export const ARENA_WALLS: readonly StaticBoxSpec[] = [
  { width: 80, height: 5, depth: 1, x: 0, y: 2.5, z: -40 },
  { width: 80, height: 5, depth: 1, x: 0, y: 2.5, z: 40 },
  { width: 1, height: 5, depth: 80, x: -40, y: 2.5, z: 0 },
  { width: 1, height: 5, depth: 80, x: 40, y: 2.5, z: 0 },
];

export const ARENA_COVERS: readonly StaticBoxSpec[] = [
  { width: 7, height: 1.2, depth: 1.4, x: -9, y: 0.6, z: -3 },
  { width: 7, height: 1.2, depth: 1.4, x: 9, y: 0.6, z: -3 },
  { width: 5, height: 1.4, depth: 1.6, x: -15, y: 0.7, z: 10 },
  { width: 5, height: 1.4, depth: 1.6, x: 15, y: 0.7, z: 10 },
  { width: 10, height: 1.1, depth: 1.4, x: 0, y: 0.55, z: -16 },
  { width: 1.4, height: 1.2, depth: 7, x: -22, y: 0.6, z: -20 },
  { width: 1.4, height: 1.2, depth: 7, x: 22, y: 0.6, z: -20 },
];

export const ARENA_PILLARS: readonly StaticBoxSpec[] = [
  { width: 1.7, height: 7, depth: 1.7, x: -27, y: 3.5, z: -30 },
  { width: 1.7, height: 7, depth: 1.7, x: 27, y: 3.5, z: -30 },
  { width: 1.7, height: 7, depth: 1.7, x: -27, y: 3.5, z: 28 },
  { width: 1.7, height: 7, depth: 1.7, x: 27, y: 3.5, z: 28 },
];

export const ARENA_CRATES: readonly CrateSpec[] = [
  { size: 1.7, x: -5, y: 3.85, z: -6 },
  { size: 1.7, x: 5, y: 3.85, z: -9 },
  { size: 1.5, x: -12, y: 3.75, z: 1 },
  { size: 1.5, x: 12, y: 3.75, z: 2 },
  { size: 1.6, x: 1, y: 3.8, z: -13 },
  { size: 1.4, x: -18, y: 3.7, z: -13 },
  { size: 1.4, x: 18, y: 3.7, z: -14 },
  { size: 1.5, x: 7, y: 3.75, z: 20 },
  { size: 1.3, x: -7, y: 3.65, z: 23 },
];

/** Collision geometry shared by client prediction and server simulation. */
export const ARENA_STATIC_BOXES: readonly StaticBoxSpec[] = [
  ARENA_FLOOR,
  ...ARENA_WALLS,
  ...ARENA_COVERS,
  ...ARENA_PILLARS,
];

/** Body origins are capsule centres, not foot positions. */
export const SPAWN_POINTS: readonly SpawnPoint[] = [
  { x: 0, y: 0.98, z: 15, yaw: 0 },
  { x: 0, y: 0.98, z: -15, yaw: Math.PI },
  { x: 15, y: 0.98, z: 0, yaw: Math.PI / 2 },
  { x: -15, y: 0.98, z: 0, yaw: -Math.PI / 2 },
  { x: 25, y: 0.98, z: 25, yaw: (Math.PI * 3) / 4 },
  { x: -25, y: 0.98, z: -25, yaw: -Math.PI / 4 },
];

export const RESPAWN_POSITION = SPAWN_POINTS[0];

export const ARENA_HALF_EXTENT = 40;
