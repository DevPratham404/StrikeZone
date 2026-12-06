import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import {
  PROTOCOL_VERSION,
  SERVER_TICK_RATE,
  type ClientMessage,
  type ServerMessage,
} from "../../shared/net/protocol.js";

const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? "0.0.0.0";
const WS_PATH = "/ws";

interface Session {
  id: string;
  connectedAt: number;
  protocolVersion: number | null;
}

const sessions = new Map<WebSocket, Session>();
let heartbeatTick = 0;

const httpServer = createServer((request, response) => {
  if (request.url === "/health") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        ok: true,
        uptimeSeconds: Math.round(process.uptime()),
        connections: sessions.size,
        tick: heartbeatTick,
        tickRate: SERVER_TICK_RATE,
      }),
    );
    return;
  }

  response.writeHead(404, { "content-type": "application/json" });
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
    if (typeof value !== "object" || value === null || !("type" in value)) {
      return null;
    }

    const type = (value as { type: unknown }).type;
    if (type === "hello" || type === "ping") {
      return value as ClientMessage;
    }
    return null;
  } catch {
    return null;
  }
}

function broadcast(message: ServerMessage): void {
  const payload = JSON.stringify(message);
  for (const socket of sessions.keys()) {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(payload);
    }
  }
}

wss.on("connection", (socket) => {
  const session: Session = {
    id: randomUUID(),
    connectedAt: Date.now(),
    protocolVersion: null,
  };
  sessions.set(socket, session);

  console.info(`[net] connect ${session.id} (${sessions.size} online)`);

  send(socket, {
    type: "welcome",
    protocolVersion: PROTOCOL_VERSION,
    playerId: session.id,
    serverTickRate: SERVER_TICK_RATE,
    serverTime: Date.now(),
  });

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

    if (message.type === "hello") {
      if (message.protocolVersion !== PROTOCOL_VERSION) {
        send(socket, {
          type: "error",
          code: "protocol_mismatch",
          message: `Server protocol is v${PROTOCOL_VERSION}.`,
        });
        socket.close(1002, "protocol mismatch");
        return;
      }
      session.protocolVersion = message.protocolVersion;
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
    sessions.delete(socket);
    console.info(`[net] disconnect ${session.id} (${sessions.size} online)`);
  });

  socket.on("error", (error) => {
    console.error(`[net] socket error ${session.id}`, error);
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

const heartbeat = setInterval(() => {
  heartbeatTick += 1;
  broadcast({
    type: "tick",
    tick: heartbeatTick,
    serverTime: Date.now(),
  });
}, 1000);

function shutdown(signal: string): void {
  console.info(`[server] ${signal} received, shutting down`);
  clearInterval(heartbeat);
  for (const socket of sessions.keys()) {
    socket.close(1001, "server shutdown");
  }
  httpServer.close(() => process.exit(0));
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

httpServer.listen(PORT, HOST, () => {
  console.info(`[server] StrikeZone server listening on http://${HOST}:${PORT}`);
  console.info(`[server] WebSocket endpoint: ws://${HOST}:${PORT}${WS_PATH}`);
});
