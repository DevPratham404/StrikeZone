/**
 * Combat constants and pure hit-detection math shared by the client and the
 * authoritative server. Keep this module free of DOM, Node, and Rapier imports.
 */

import {
  PLAYER_HALF_HEIGHT,
  PLAYER_RADIUS,
  type WishDirection,
} from "./movement";

export const MAX_HEALTH = 100;
export const RESPAWN_DELAY_MS = 3000;

export const WEAPON_RANGE = 140;
export const WEAPON_DAMAGE = 25;
export const HEADSHOT_MULTIPLIER = 2;

/** Minimum milliseconds between accepted shots (server rate limit). */
export const FIRE_INTERVAL_MS = 120;

/** Highest accepted deviation between client shot origin and server eye. */
export const MAX_SHOT_ORIGIN_ERROR = 3;

/**
 * Rewind cap used for lag compensation. The server adds half of the client's
 * reported RTT to the render interpolation delay before sampling history.
 */
export const LAG_COMPENSATION_LIMIT_MS = 300;

/** Hit height above the capsule centre that counts as a headshot. */
export const HEADSHOT_ZONE_Y = PLAYER_HALF_HEIGHT + PLAYER_RADIUS * 0.2;

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface RayCapsuleHit {
  /** Distance along the (normalised) ray. */
  distance: number;
  point: Vec3Like;
  headshot: boolean;
}

export function normalizeDirection(direction: Vec3Like): Vec3Like | null {
  const length = Math.hypot(direction.x, direction.y, direction.z);
  if (!Number.isFinite(length) || length < 1e-6) {
    return null;
  }
  return {
    x: direction.x / length,
    y: direction.y / length,
    z: direction.z / length,
  };
}

/**
 * Analytic ray/capsule intersection. The capsule is Y-aligned with the given
 * centre, half-height, and radius, matching the player collider. Returns the
 * nearest forward hit or null.
 */
export function rayCapsuleIntersection(
  origin: Vec3Like,
  direction: Vec3Like,
  center: Vec3Like,
  halfHeight = PLAYER_HALF_HEIGHT,
  radius = PLAYER_RADIUS,
): RayCapsuleHit | null {
  const dir = normalizeDirection(direction);
  if (!dir) {
    return null;
  }

  const ox = origin.x - center.x;
  const oy = origin.y - center.y;
  const oz = origin.z - center.z;

  let best = Infinity;

  // Infinite cylinder along Y.
  const a = dir.x * dir.x + dir.z * dir.z;
  if (a > 1e-8) {
    const b = 2 * (ox * dir.x + oz * dir.z);
    const c = ox * ox + oz * oz - radius * radius;
    const discriminant = b * b - 4 * a * c;
    if (discriminant >= 0) {
      const root = Math.sqrt(discriminant);
      const t1 = (-b - root) / (2 * a);
      const t2 = (-b + root) / (2 * a);
      for (const t of [t1, t2]) {
        if (t <= 1e-4 || t >= best) {
          continue;
        }
        const y = oy + dir.y * t;
        if (Math.abs(y) <= halfHeight) {
          best = t;
        }
      }
    }
  }

  // Spherical caps at both ends of the segment.
  for (const capY of [halfHeight, -halfHeight]) {
    const sy = oy - capY;
    const b = 2 * (ox * dir.x + sy * dir.y + oz * dir.z);
    const c = ox * ox + sy * sy + oz * oz - radius * radius;
    const discriminant = b * b - 4 * c;
    if (discriminant < 0) {
      continue;
    }
    const root = Math.sqrt(discriminant);
    const t1 = (-b - root) / 2;
    const t2 = (-b + root) / 2;
    for (const t of [t1, t2]) {
      if (t > 1e-4 && t < best) {
        best = t;
      }
    }
  }

  if (!Number.isFinite(best)) {
    return null;
  }

  const point = {
    x: origin.x + dir.x * best,
    y: origin.y + dir.y * best,
    z: origin.z + dir.z * best,
  };

  return {
    distance: best,
    point,
    headshot: point.y - center.y >= HEADSHOT_ZONE_Y,
  };
}

/** Extract a normalised XZ wish direction regardless of input magnitude. */
export function normalizedWish(wish: WishDirection): { x: number; z: number } {
  if (wish.length <= 0.001) {
    return { x: 0, z: 0 };
  }
  return { x: wish.x / wish.length, z: wish.z / wish.length };
}
