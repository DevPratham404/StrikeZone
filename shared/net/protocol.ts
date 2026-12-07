/**
 * Wire protocol shared by the browser client and game server.
 * Keep this file free of DOM and Node-specific imports.
 */

import { MAX_PITCH, SERVER_TICK_RATE } from "../movement";

export { SERVER_TICK_RATE };

/**
 * Version 5 adds multi-room support: clients request a room in `hello`, the
 * server replies with the assigned `roomId`/`roomName`, and the lobby can list
 * active rooms and their player counts.
 *
 * Version 4 added the match state machine (WARMUP, ACTIVE, ROUND_OVER), round
 * timer, frag limit, and winner tracking on welcome/snapshot messages.
 */
export const PROTOCOL_VERSION = 5;

export type MatchPhase = "WARMUP" | "ACTIVE" | "ROUND_OVER";

export interface MatchStateSnapshot {
  phase: MatchPhase;
  roundNumber: number;
  timeRemainingMs: number;
  fragLimit: number;
  winnerId: string | null;
  winnerName: string | null;
}

/** Public room listing returned by `GET /rooms` and shown in the lobby. */
export interface RoomSummary {
  id: string;
  name: string;
  players: number;
  maxPlayers: number;
  phase: MatchPhase;
  roundNumber: number;
  timeRemainingMs: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface HelloMessage {
  type: "hello";
  protocolVersion: number;
  displayName?: string;
  /** Requested room; when omitted the server assigns the best available room. */
  roomId?: string;
}

export interface PingMessage {
  type: "ping";
  sentAt: number;
}

/**
 * One fixed-step movement command. `seq` is monotonic per connection; the
 * server echoes the last processed value so the client can discard acked
 * inputs and replay the remainder after a correction.
 */
export interface InputMessage {
  type: "input";
  seq: number;
  clientTick: number;
  forward: number;
  right: number;
  sprint: boolean;
  jump: boolean;
  yaw: number;
  pitch: number;
}

/** Payload of a movement command without the wire-only `type` field. */
export type InputCommand = Omit<InputMessage, "type">;

export interface PlayerStateSnapshot {
  id: string;
  displayName: string;
  position: Vec3;
  velocity: Vec3;
  yaw: number;
  pitch: number;
  grounded: boolean;
  /** Highest input sequence incorporated into this state. */
  lastProcessedSeq: number;
  health: number;
  alive: boolean;
  kills: number;
  deaths: number;
}

/**
 * Hitscan fire request. The client sends the camera origin/direction it aimed
 * with plus its latest RTT so the server can rewind player history.
 */
export interface ShootMessage {
  type: "shoot";
  seq: number;
  origin: Vec3;
  direction: Vec3;
  latencyMs: number;
}

export interface WelcomeMessage {
  type: "welcome";
  protocolVersion: number;
  playerId: string;
  displayName: string;
  roomId: string;
  roomName: string;
  serverTickRate: number;
  serverTime: number;
  tick: number;
  players: PlayerStateSnapshot[];
  match: MatchStateSnapshot;
}

/** Broadcast every simulation tick (20 Hz). */
export interface SnapshotMessage {
  type: "snapshot";
  tick: number;
  serverTime: number;
  players: PlayerStateSnapshot[];
  match: MatchStateSnapshot;
}

export interface PlayerJoinedMessage {
  type: "playerJoined";
  serverTime: number;
  player: PlayerStateSnapshot;
}

export interface PlayerLeftMessage {
  type: "playerLeft";
  playerId: string;
}

export interface PongMessage {
  type: "pong";
  sentAt: number;
  serverTime: number;
}

/** Authoritative result of a shot, broadcast for tracers and feedback. */
export interface ShotFiredMessage {
  type: "shotFired";
  shooterId: string;
  origin: Vec3;
  end: Vec3;
  hitPlayerId: string | null;
  headshot: boolean;
}

export interface DamageMessage {
  type: "damage";
  attackerId: string;
  targetId: string;
  amount: number;
  /** Target health after applying this hit. */
  health: number;
  headshot: boolean;
  point: Vec3;
}

export interface DeathMessage {
  type: "death";
  killerId: string | null;
  killerName: string | null;
  victimId: string;
  victimName: string;
  headshot: boolean;
  /** Milliseconds the victim must wait before respawning. */
  respawnInMs: number;
}

export interface RespawnMessage {
  type: "respawn";
  playerId: string;
  position: Vec3;
  health: number;
}

export interface ErrorMessage {
  type: "error";
  code: string;
  message: string;
}

export type ClientMessage = HelloMessage | PingMessage | InputMessage | ShootMessage;
export type ServerMessage =
  | WelcomeMessage
  | SnapshotMessage
  | PlayerJoinedMessage
  | PlayerLeftMessage
  | PongMessage
  | ShotFiredMessage
  | DamageMessage
  | DeathMessage
  | RespawnMessage
  | ErrorMessage;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isVec3(value: unknown): value is Vec3 {
  return (
    isRecord(value) &&
    isFiniteNumber(value.x) &&
    isFiniteNumber(value.y) &&
    isFiniteNumber(value.z)
  );
}

function isShootMessage(value: Record<string, unknown>): value is ShootMessage & Record<string, unknown> {
  return (
    isFiniteNumber(value.seq) &&
    Number.isInteger(value.seq) &&
    (value.seq as number) >= 0 &&
    isVec3(value.origin) &&
    isVec3(value.direction) &&
    isFiniteNumber(value.latencyMs) &&
    (value.latencyMs as number) >= 0
  );
}

function isInputMessage(value: Record<string, unknown>): value is InputMessage & Record<string, unknown> {
  return (
    isFiniteNumber(value.seq) &&
    Number.isInteger(value.seq) &&
    (value.seq as number) >= 0 &&
    isFiniteNumber(value.clientTick) &&
    isFiniteNumber(value.forward) &&
    isFiniteNumber(value.right) &&
    typeof value.sprint === "boolean" &&
    typeof value.jump === "boolean" &&
    isFiniteNumber(value.yaw) &&
    isFiniteNumber(value.pitch) &&
    Math.abs(value.pitch as number) <= MAX_PITCH + 0.001
  );
}

export function isClientMessage(value: unknown): value is ClientMessage {
  if (!isRecord(value) || typeof value.type !== "string") {
    return false;
  }

  switch (value.type) {
    case "hello":
      return (
        isFiniteNumber(value.protocolVersion) &&
        (value.roomId === undefined || typeof value.roomId === "string")
      );
    case "ping":
      return isFiniteNumber(value.sentAt);
    case "input":
      return isInputMessage(value);
    case "shoot":
      return isShootMessage(value);
    default:
      return false;
  }
}
