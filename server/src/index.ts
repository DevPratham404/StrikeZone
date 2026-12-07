import { createServer } from "node:http";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import { Room } from "./room/Room.js";
import {
  PROTOCOL_VERSION,
  isClientMessage,
  type ClientMessage,
  type ServerMessage,
} from "../../shared/net/protocol.js";
import { SERVER_TICK_RATE } from "../../shared/movement.js";

const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? "0.0.0.0";
const WS_PATH = "/ws";
const TICK_MS = 1000 / SERVER_TICK_RATE;

/** Fixed room roster. Each room owns an independent Rapier world and match. */
const rooms = new Map<string, Room>();
for (const definition of [
  { id: "alpha", name: "ALPHA ARENA" },
  { id: "bravo", name: "BRAVO ARENA" },
]) {
  rooms.set(definition.id, new Room(definition));
}

interface Connection {
  room: Room;
  playerId: string;
}

/** Sockets that have completed `hello`, keyed by the WebSocket itself. */
const connections = new Map<WebSocket, Connection>();

function totalPlayers(): number {
  let total = 0;
  for (const room of rooms.values()) {
    total += room.playerCount;
  }
  return total;
}

function roomSummaries(): ReturnType<Room["summary"]>[] {
  const now = Date.now();
  return [...rooms.values()].map((room) => room.summary(now));
}

function resolveRoom(requested?: string): Room | null {
  if (requested) {
    const exact = rooms.get(requested);
    if (exact && !exact.isFull) {
      return exact;
    }
  }

  const available = [...rooms.values()]
    .filter((room) => !room.isFull)
    .sort((left, right) => left.playerCount - right.playerCount);
  return available[0] ?? null;
}

const httpServer = createServer((request, response) => {
  const headers = {
    "content-type": "application/json",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, OPTIONS",
    "cache-control": "no-store",
  };

  if (request.method === "OPTIONS") {
    response.writeHead(204, headers);
    response.end();
    return;
  }

  if (request.url === "/health") {
    response.writeHead(200, headers);
    response.end(
      JSON.stringify({
        ok: true,
        uptimeSeconds: Math.round(process.uptime()),
        connections: connections.size,
        players: totalPlayers(),
        tickRate: SERVER_TICK_RATE,
        protocolVersion: PROTOCOL_VERSION,
        rooms: roomSummaries(),
      }),
    );
    return;
  }

  if (request.url === "/rooms") {
    response.writeHead(200, headers);
    response.end(
      JSON.stringify({
        rooms: roomSummaries(),
        generatedAt: Date.now(),
      }),
    );
    return;
  }

  response.writeHead(404, headers);
  response.end(JSON.stringify({ error: "not_found" }));
});

const wss = new WebSocketServer({ noServer: true });

function send(socket: WebSocket, message: ServerMessage): void {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(message));
  }
}

function parseClientMessage(raw: RawData): ClientMessage | null {
  try {
    const value: unknown = JSON.parse(raw.toString());
    return isClientMessage(value) ? value : null;
  } catch {
    return null;
  }
}

wss.on("connection", (socket) => {
  console.info(`[net] socket open (${connections.size} joined, ${totalPlayers()} playing)`);

  socket.on("message", (raw) => {
    const message = parseClientMessage(raw);
    if (!message) {
      send(socket, {
        type: "error",
        code: "invalid_message",
        message: "Unsupported or malformed message.",
      });
      return;
    }

    const connection = connections.get(socket);

    if (message.type === "hello") {
      if (connection) {
        return;
      }
      if (message.protocolVersion !== PROTOCOL_VERSION) {
        send(socket, {
          type: "error",
          code: "protocol_mismatch",
          message: `Server protocol is v${PROTOCOL_VERSION}.`,
        });
        socket.close(1002, "protocol mismatch");
        return;
      }

      const room = resolveRoom(message.roomId);
      if (!room) {
        send(socket, {
          type: "error",
          code: "all_rooms_full",
          message: "All rooms are currently full.",
        });
        socket.close(1013, "all rooms full");
        return;
      }

      const joined = room.join(socket, message.displayName);
      connections.set(socket, { room, playerId: joined.playerId });
      return;
    }

    if (!connection) {
      // Ignore gameplay packets until the client has joined a room.
      return;
    }

    if (message.type === "input") {
      connection.room.handleInput(connection.playerId, message);
      return;
    }

    if (message.type === "shoot") {
      connection.room.handleShoot(connection.playerId, message);
      return;
    }

    if (message.type === "ping") {
      send(socket, {
        type: "pong",
        sentAt: message.sentAt,
        serverTime: Date.now(),
      });
    }
  });

  socket.on("close", () => {
    const connection = connections.get(socket);
    if (!connection) {
      return;
    }
    connections.delete(socket);
    connection.room.removePlayer(connection.playerId);
  });

  socket.on("error", (error) => {
    console.error("[net] socket error", error);
  });
});

httpServer.on("upgrade", (request, socket, head) => {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? HOST}`);
  if (url.pathname !== WS_PATH) {
    socket.destroy();
    return;
  }

  wss.handleUpgrade(request, socket, head, (ws) => {
    wss.emit("connection", ws, request);
  });
});

let lastTickAt = performance.now();
let accumulator = 0;
const gameLoop = setInterval(() => {
  const now = performance.now();
  accumulator += now - lastTickAt;
  lastTickAt = now;

  // Bound catch-up work so a long GC pause cannot spiral.
  if (accumulator > TICK_MS * 5) {
    accumulator = TICK_MS * 5;
  }

  let steps = 0;
  while (accumulator >= TICK_MS && steps < 5) {
    for (const room of rooms.values()) {
      room.simulateTick();
    }
    accumulator -= TICK_MS;
    steps += 1;
  }
}, 10);

function shutdown(signal: string): void {
  console.info(`[server] ${signal} received, shutting down`);
  clearInterval(gameLoop);
  for (const socket of connections.keys()) {
    socket.close(1001, "server shutdown");
  }
  httpServer.close(() => process.exit(0));
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

httpServer.listen(PORT, HOST, () => {
  console.info(`[server] StrikeZone server listening on http://${HOST}:${PORT}`);
  console.info(`[server] WebSocket endpoint: ws://${HOST}:${PORT}${WS_PATH}`);
  console.info(
    `[server] ${rooms.size} rooms · authoritative simulation at ${SERVER_TICK_RATE} Hz`,
  );
});
