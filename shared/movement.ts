/**
 * Movement constants and pure helpers shared by client prediction and the
 * authoritative server. Keep this module free of DOM, Node, and Rapier imports.
 */

/** Canonical simulation rate. Client prediction and the server both use this. */
export const SERVER_TICK_RATE = 20;
export const FIXED_DT = 1 / SERVER_TICK_RATE;
export const SNAPSHOT_INTERVAL_MS = 1000 / SERVER_TICK_RATE;

export const GRAVITY = 22;
export const WALK_SPEED = 6;
export const SPRINT_SPEED = 8.6;
export const JUMP_SPEED = 7.4;
export const EYE_HEIGHT = 0.68;
export const PLAYER_RADIUS = 0.35;
export const PLAYER_HALF_HEIGHT = 0.55;
export const PLAYER_HEIGHT = (PLAYER_HALF_HEIGHT + PLAYER_RADIUS) * 2;

/** Grounded players are nudged down by this much to keep snap-to-ground stable. */
export const GROUND_STICK_VELOCITY = -1.5;

export const MAX_PITCH = Math.PI / 2 - 0.08;
export const KILL_PLANE_Y = -8;

/** Server: maximum queued commands processed in a single simulation tick. */
export const MAX_INPUTS_PER_TICK = 3;
/** Server: maximum queued commands held per player (rate-limit defence). */
export const MAX_QUEUED_INPUTS = 8;
/** Client: maximum unacknowledged commands retained for replay. */
export const MAX_PENDING_INPUTS = 64;

/** Remote players render roughly this far in the past. */
export const INTERPOLATION_DELAY_MS = 100;
/** Position error above this (metres) triggers a reconciliation replay. */
export const RECONCILE_THRESHOLD = 0.25;
/** Per-second decay of the visual correction offset. */
export const RECONCILE_SMOOTHING = 12;

export interface WishDirection {
  x: number;
  z: number;
  /** Raw input magnitude before normalisation (0 – ~1.41). */
  length: number;
}

/** Clamp a value to a finite, bounded number. */
export function clamp(value: unknown, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return 0;
  }
  return Math.min(max, Math.max(min, value));
}

/** Normalise a yaw angle into [-PI, PI]. */
export function normalizeYaw(yaw: number): number {
  if (!Number.isFinite(yaw)) {
    return 0;
  }
  const wrapped = yaw % (Math.PI * 2);
  if (wrapped > Math.PI) {
    return wrapped - Math.PI * 2;
  }
  if (wrapped < -Math.PI) {
    return wrapped + Math.PI * 2;
  }
  return wrapped;
}

/** Convert local strafe/forward input into a world-space XZ direction. */
export function computeWishDirection(
  yaw: number,
  forward: number,
  right: number,
): WishDirection {
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  const x = -sin * forward + cos * right;
  const z = -cos * forward - sin * right;
  return { x, z, length: Math.hypot(x, z) };
}

/** Shortest-arc interpolation for yaw angles. */
export function lerpAngle(from: number, to: number, t: number): number {
  let delta = normalizeYaw(to - from);
  if (delta > Math.PI) {
    delta -= Math.PI * 2;
  }
  return from + delta * t;
}
