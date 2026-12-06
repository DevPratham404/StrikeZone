/**
 * Wire protocol shared by the browser client and game server.
 * Keep this file free of DOM and Node-specific imports.
 */

export const PROTOCOL_VERSION = 1;
export const SERVER_TICK_RATE = 30;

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

export interface WelcomeMessage {
  type: "welcome";
  protocolVersion: number;
  playerId: string;
  serverTickRate: number;
  serverTime: number;
}

export interface TickMessage {
  type: "tick";
  tick: number;
  serverTime: number;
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

export type ClientMessage = HelloMessage | PingMessage;
export type ServerMessage =
  | WelcomeMessage
  | TickMessage
  | PongMessage
  | ErrorMessage;

export function isClientMessage(value: unknown): value is ClientMessage {
  if (typeof value !== "object" || value === null || !("type" in value)) {
    return false;
  }

  const type = (value as { type: unknown }).type;
  return type === "hello" || type === "ping";
}
