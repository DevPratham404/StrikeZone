/**
 * Wire protocol shared by the browser client and game server.
 * Keep this file free of DOM and Node-specific imports.
 */

import { MAX_PITCH, SERVER_TICK_RATE } from "../movement";

export { SERVER_TICK_RATE };

/** Version 2 introduces authoritative movement, inputs, and snapshots. */
export const PROTOCOL_VERSION = 2;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface HelloMessage {
  type: "hello";
  protocolVersion: number;
  displayName?: string;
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
}

export interface WelcomeMessage {
  type: "welcome";
  protocolVersion: number;
  playerId: string;
  displayName: string;
  serverTickRate: number;
  serverTime: number;
  tick: number;
  players: PlayerStateSnapshot[];
}

/** Broadcast every simulation tick (20 Hz). */
export interface SnapshotMessage {
  type: "snapshot";
  tick: number;
  serverTime: number;
  players: PlayerStateSnapshot[];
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

export interface ErrorMessage {
  type: "error";
  code: string;
  message: string;
}

export type ClientMessage = HelloMessage | PingMessage | InputMessage;
export type ServerMessage =
  | WelcomeMessage
  | SnapshotMessage
  | PlayerJoinedMessage
  | PlayerLeftMessage
  | PongMessage
  | ErrorMessage;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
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
      return isFiniteNumber(value.protocolVersion);
    case "ping":
      return isFiniteNumber(value.sentAt);
    case "input":
      return isInputMessage(value);
    default:
      return false;
  }
}
