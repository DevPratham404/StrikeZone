import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { WebSocket, WebSocketServer, type RawData } from "ws";
import RAPIER from "@dimforge/rapier3d/rapier.js";
import { MatchManager } from "./match/MatchManager.js";
import {
  PROTOCOL_VERSION,
  isClientMessage,
  type ClientMessage,
  type InputMessage,
  type PlayerStateSnapshot,
  type ServerMessage,
  type ShootMessage,
  type Vec3,
} from "../../shared/net/protocol.js";
import {
  EYE_HEIGHT,
  FIXED_DT,
  GRAVITY,
  GROUND_STICK_VELOCITY,
  INTERPOLATION_DELAY_MS,
  JUMP_SPEED,
  KILL_PLANE_Y,
  MAX_INPUTS_PER_TICK,
  MAX_PITCH,
  MAX_QUEUED_INPUTS,
  PLAYER_HALF_HEIGHT,
  PLAYER_RADIUS,
  SERVER_TICK_RATE,
  SPRINT_SPEED,
  WALK_SPEED,
  clamp,
  computeWishDirection,
  normalizeYaw,
} from "../../shared/movement.js";
import {
  FIRE_INTERVAL_MS,
  HEADSHOT_MULTIPLIER,
  LAG_COMPENSATION_LIMIT_MS,
  MAX_HEALTH,
  MAX_SHOT_ORIGIN_ERROR,
  RESPAWN_DELAY_MS,
  WEAPON_DAMAGE,
  WEAPON_RANGE,
  normalizeDirection,
  rayCapsuleIntersection,
} from "../../shared/combat.js";
import {
  ARENA_CRATES,
  ARENA_STATIC_BOXES,
  SPAWN_POINTS,
  type SpawnPoint,
} from "../../shared/world/arena.js";

const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? "0.0.0.0";
const WS_PATH = "/ws";
const TICK_MS = 1000 / SERVER_TICK_RATE;
const MAX_NAME_LENGTH = 20;
const HISTORY_WINDOW_MS = 1000;
const SHOT_ORIGIN_TOLERANCE_SQ = MAX_SHOT_ORIGIN_ERROR * MAX_SHOT_ORIGIN_ERROR;

interface PositionSample {
  at: number;
  position: Vec3;
}

interface Player {
  id: string;
  socket: WebSocket;
  displayName: string;
  connectedAt: number;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  controller: RAPIER.KinematicCharacterController;
  velocity: Vec3;
  verticalVelocity: number;
  grounded: boolean;
  yaw: number;
  pitch: number;
  inputQueue: InputMessage[];
  lastReceivedSeq: number;
  lastProcessedSeq: number;
  spawnIndex: number;
  health: number;
  alive: boolean;
  kills: number;
  deaths: number;
  respawnAt: number;
  lastShotAt: number;
  lastShotSeq: number;
  history: PositionSample[];
}

const players = new Map<string, Player>();
const matchManager = new MatchManager();
const playerColliderHandles = new Set<number>();

let serverTick = 0;
let spawnCursor = 0;

const world = new RAPIER.World({ x: 0, y: -GRAVITY, z: 0 });
world.timestep = FIXED_DT;

function buildWorld(): void {
  for (const box of ARENA_STATIC_BOXES) {
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(box.x, box.y, box.z),
    );
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(box.width / 2, box.height / 2, box.depth / 2),
      body,
    );
  }

  for (const crate of ARENA_CRATES) {
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(crate.x, crate.y, crate.z)
        .setLinearDamping(0.2)
        .setAngularDamping(0.4),
    );
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(crate.size / 2, crate.size / 2, crate.size / 2).setFriction(0.9),
      body,
    );
  }
}

buildWorld();

const httpServer = createServer((request, response) => {
  if (request.url === "/health") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        ok: true,
        uptimeSeconds: Math.round(process.uptime()),
        connections: players.size,
        players: players.size,
        tick: serverTick,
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

function broadcast(message: ServerMessage, except?: WebSocket): void {
  const payload = JSON.stringify(message);
  for (const player of players.values()) {
    if (player.socket !== except && player.socket.readyState === WebSocket.OPEN) {
      player.socket.send(payload);
    }
  }
}

function sanitizeDisplayName(value: unknown, id: string): string {
  const fallback = `Player-${id.slice(0, 4).toUpperCase()}`;
  if (typeof value !== "string") {
    return fallback;
  }
  const cleaned = value.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, MAX_NAME_LENGTH);
  return cleaned.length > 0 ? cleaned : fallback;
}

function spawnFor(index: number): SpawnPoint {
  return SPAWN_POINTS[index % SPAWN_POINTS.length];
}

function createPlayer(id: string, socket: WebSocket): Player {
  const spawnIndex = spawnCursor++;
  const spawn = spawnFor(spawnIndex);

  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, spawn.y, spawn.z),
  );
  const collider = world.createCollider(
    RAPIER.ColliderDesc.capsule(PLAYER_HALF_HEIGHT, PLAYER_RADIUS).setFriction(0.1),
    body,
  );

  const controller = world.createCharacterController(0.02);
  controller.enableAutostep(0.45, 0.25, true);
  controller.enableSnapToGround(0.35);
  controller.setMaxSlopeClimbAngle((46 * Math.PI) / 180);
  controller.setMinSlopeSlideAngle((32 * Math.PI) / 180);
  controller.setApplyImpulsesToDynamicBodies(true);
  controller.setCharacterMass(76);

  const player: Player = {
    id,
    socket,
    displayName: sanitizeDisplayName(undefined, id),
    connectedAt: Date.now(),
    body,
    collider,
    controller,
    velocity: { x: 0, y: 0, z: 0 },
    verticalVelocity: 0,
    grounded: false,
    yaw: spawn.yaw,
    pitch: 0,
    inputQueue: [],
    lastReceivedSeq: 0,
    lastProcessedSeq: 0,
    spawnIndex,
    health: MAX_HEALTH,
    alive: true,
    kills: 0,
    deaths: 0,
    respawnAt: 0,
    lastShotAt: 0,
    lastShotSeq: 0,
    history: [],
  };

  body.setRotation(quaternionFromYaw(spawn.yaw), true);
  playerColliderHandles.add(collider.handle);
  player.history.push({
    at: performance.now(),
    position: { x: spawn.x, y: spawn.y, z: spawn.z },
  });
  players.set(id, player);
  return player;
}

function quaternionFromYaw(yaw: number): { x: number; y: number; z: number; w: number } {
  return { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
}

function removePlayer(player: Player): void {
  players.delete(player.id);
  playerColliderHandles.delete(player.collider.handle);
  world.removeRigidBody(player.body);
  broadcast({ type: "playerLeft", playerId: player.id });
  console.info(`[net] disconnect ${player.id} (${players.size} online)`);
}

function snapshotPlayer(player: Player): PlayerStateSnapshot {
  const position = player.body.translation();
  return {
    id: player.id,
    displayName: player.displayName,
    position: { x: position.x, y: position.y, z: position.z },
    velocity: player.velocity,
    yaw: player.yaw,
    pitch: player.pitch,
    grounded: player.grounded,
    lastProcessedSeq: player.lastProcessedSeq,
    health: player.health,
    alive: player.alive,
    kills: player.kills,
    deaths: player.deaths,
  };
}

function currentSnapshot(): PlayerStateSnapshot[] {
  return [...players.values()].map(snapshotPlayer);
}

function respawnPlayer(player: Player): void {
  // Rotate through spawn points and avoid dropping a player next to another.
  for (let attempt = 0; attempt < SPAWN_POINTS.length; attempt += 1) {
    const candidate = spawnFor(player.spawnIndex + attempt);
    const farEnough = [...players.values()].every(
      (other) =>
        other.id === player.id ||
        !other.alive ||
        Math.hypot(
          other.body.translation().x - candidate.x,
          other.body.translation().z - candidate.z,
        ) > 6,
    );
    if (farEnough || attempt === SPAWN_POINTS.length - 1) {
      player.spawnIndex += attempt;
      player.body.setTranslation({ x: candidate.x, y: candidate.y, z: candidate.z }, true);
      player.body.setRotation(quaternionFromYaw(candidate.yaw), true);
      player.yaw = candidate.yaw;
      break;
    }
  }

  player.verticalVelocity = 0;
  player.grounded = false;
  player.velocity = { x: 0, y: 0, z: 0 };
  player.pitch = 0;
  player.health = MAX_HEALTH;
  player.alive = true;
  player.respawnAt = 0;
  player.inputQueue.length = 0;
  player.history.length = 0;
  const position = player.body.translation();
  player.history.push({
    at: performance.now(),
    position: { x: position.x, y: position.y, z: position.z },
  });
}

function broadcastRespawn(player: Player): void {
  const position = player.body.translation();
  broadcast({
    type: "respawn",
    playerId: player.id,
    position: { x: position.x, y: position.y, z: position.z },
    health: player.health,
  });
}

function idleInput(player: Player): InputMessage {
  return {
    type: "input",
    seq: player.lastProcessedSeq,
    clientTick: 0,
    forward: 0,
    right: 0,
    sprint: false,
    jump: false,
    yaw: player.yaw,
    pitch: player.pitch,
  };
}

function simulatePlayerInput(player: Player, input: InputMessage): void {
  const wish = computeWishDirection(input.yaw, input.forward, input.right);
  const speed = input.sprint ? SPRINT_SPEED : WALK_SPEED;

  let moveX = 0;
  let moveZ = 0;
  if (wish.length > 0.001) {
    moveX = (wish.x / wish.length) * speed * FIXED_DT;
    moveZ = (wish.z / wish.length) * speed * FIXED_DT;
  }

  if (player.grounded) {
    player.verticalVelocity = GROUND_STICK_VELOCITY;
    if (input.jump) {
      player.verticalVelocity = JUMP_SPEED;
      player.grounded = false;
    }
  } else {
    player.verticalVelocity -= GRAVITY * FIXED_DT;
  }

  const desired = {
    x: moveX,
    y: player.verticalVelocity * FIXED_DT,
    z: moveZ,
  };

  player.controller.computeColliderMovement(player.collider, desired);
  const corrected = player.controller.computedMovement();
  player.grounded = player.controller.computedGrounded();

  if (player.grounded && player.verticalVelocity < 0) {
    player.verticalVelocity = 0;
  }

  const current = player.body.translation();
  player.body.setTranslation(
    {
      x: current.x + corrected.x,
      y: current.y + corrected.y,
      z: current.z + corrected.z,
    },
    true,
  );

  player.yaw = normalizeYaw(input.yaw);
  player.pitch = clamp(input.pitch, -MAX_PITCH, MAX_PITCH);
  player.velocity = {
    x: corrected.x / FIXED_DT,
    y: corrected.y / FIXED_DT,
    z: corrected.z / FIXED_DT,
  };
}

function simulateTick(): void {
  serverTick += 1;
  const wallClock = Date.now();

  for (const player of players.values()) {
    if (!player.alive) {
      if (wallClock >= player.respawnAt) {
        respawnPlayer(player);
        broadcastRespawn(player);
      }
      continue;
    }

    let processed = 0;

    while (player.inputQueue.length > 0 && processed < MAX_INPUTS_PER_TICK) {
      const input = player.inputQueue.shift();
      if (!input) {
        break;
      }
      simulatePlayerInput(player, input);
      player.lastProcessedSeq = input.seq;
      processed += 1;
    }

    if (processed === 0) {
      // Keep gravity and ground snapping running even when the client is idle
      // or its inputs are delayed.
      simulatePlayerInput(player, idleInput(player));
    }
  }

  world.step();

  const sampledAt = performance.now();
  for (const player of players.values()) {
    if (player.alive && player.body.translation().y < KILL_PLANE_Y) {
      // Falling out of the world respawns immediately without a kill credit.
      respawnPlayer(player);
      broadcastRespawn(player);
    }

    if (player.alive) {
      const position = player.body.translation();
      player.history.push({
        at: sampledAt,
        position: { x: position.x, y: position.y, z: position.z },
      });
      while (
        player.history.length > 2 &&
        player.history[0].at < sampledAt - HISTORY_WINDOW_MS
      ) {
        player.history.shift();
      }
    }
  }

  const nowMs = Date.now();
  const transition = matchManager.update(nowMs, players.values());
  if (transition?.type === "resetRound") {
    for (const player of players.values()) {
      player.kills = 0;
      player.deaths = 0;
      respawnPlayer(player);
    }
  }

  broadcast({
    type: "snapshot",
    tick: serverTick,
    serverTime: nowMs,
    players: currentSnapshot(),
    match: matchManager.getSnapshot(nowMs),
  });
}

function queueInput(player: Player, message: InputMessage): void {
  if (message.seq <= player.lastReceivedSeq) {
    return;
  }
  player.lastReceivedSeq = message.seq;

  if (player.inputQueue.length >= MAX_QUEUED_INPUTS) {
    // Do not reward clients for flooding the queue; drop the newest command.
    return;
  }

  player.inputQueue.push({
    type: "input",
    seq: message.seq,
    clientTick: Math.max(0, Math.floor(message.clientTick)),
    forward: clamp(message.forward, -1, 1),
    right: clamp(message.right, -1, 1),
    sprint: message.sprint === true,
    jump: message.jump === true,
    yaw: normalizeYaw(message.yaw),
    pitch: clamp(message.pitch, -MAX_PITCH, MAX_PITCH),
  });
}

function sampleHistory(player: Player, at: number): Vec3 {
  const history = player.history;
  if (history.length === 0) {
    const position = player.body.translation();
    return { x: position.x, y: position.y, z: position.z };
  }

  let best = history[0];
  let bestDelta = Math.abs(best.at - at);
  for (const sample of history) {
    const delta = Math.abs(sample.at - at);
    if (delta < bestDelta) {
      best = sample;
      bestDelta = delta;
    }
  }
  return best.position;
}

/**
 * Authoritative hitscan resolution:
 * 1. Validate the client shot against the server eye and fire-rate cooldown.
 * 2. Raycast the arena/crates, excluding all player capsules.
 * 3. Rewind each alive target by interpolation delay + half RTT and run an
 *    analytic ray/capsule test against that historical position.
 * 4. Apply damage and broadcast shot/damage/death events.
 */
function handleShoot(shooter: Player, message: ShootMessage): void {
  if (!shooter.alive || matchManager.getPhase() === "ROUND_OVER") {
    return;
  }

  const now = performance.now();
  // Tolerate small scheduler/network jitter between evenly spaced client shots.
  if (now - shooter.lastShotAt < FIRE_INTERVAL_MS * 0.85) {
    return;
  }
  if (message.seq <= shooter.lastShotSeq) {
    return;
  }

  const direction = normalizeDirection(message.direction);
  if (!direction) {
    return;
  }

  const serverEyeBase = shooter.body.translation();
  const serverEye = {
    x: serverEyeBase.x,
    y: serverEyeBase.y + EYE_HEIGHT,
    z: serverEyeBase.z,
  };
  const originErrorX = message.origin.x - serverEye.x;
  const originErrorY = message.origin.y - serverEye.y;
  const originErrorZ = message.origin.z - serverEye.z;
  if (
    originErrorX * originErrorX +
      originErrorY * originErrorY +
      originErrorZ * originErrorZ >
    SHOT_ORIGIN_TOLERANCE_SQ
  ) {
    return;
  }

  shooter.lastShotAt = now;
  shooter.lastShotSeq = message.seq;

  const ray = new RAPIER.Ray(message.origin, direction);
  const environmentHit = world.castRay(
    ray,
    WEAPON_RANGE,
    true,
    undefined,
    undefined,
    undefined,
    undefined,
    (collider) => !playerColliderHandles.has(collider.handle),
  );
  const environmentDistance = environmentHit
    ? environmentHit.timeOfImpact
    : WEAPON_RANGE;

  const reportedLatency = clamp(message.latencyMs, 0, 300);
  const rewindMs = Math.min(
    LAG_COMPENSATION_LIMIT_MS,
    INTERPOLATION_DELAY_MS + reportedLatency / 2,
  );
  const targetAt = now - rewindMs;

  let best:
    | {
        target: Player;
        distance: number;
        point: Vec3;
        headshot: boolean;
      }
    | null = null;

  for (const target of players.values()) {
    if (!target.alive || target.id === shooter.id) {
      continue;
    }

    const historicalPosition = sampleHistory(target, targetAt);
    const hit = rayCapsuleIntersection(message.origin, direction, historicalPosition);
    if (!hit || hit.distance > WEAPON_RANGE || hit.distance > environmentDistance) {
      continue;
    }

    if (!best || hit.distance < best.distance) {
      best = {
        target,
        distance: hit.distance,
        point: hit.point,
        headshot: hit.headshot,
      };
    }
  }

  const endDistance = best ? best.distance : environmentDistance;
  const end = {
    x: message.origin.x + direction.x * endDistance,
    y: message.origin.y + direction.y * endDistance,
    z: message.origin.z + direction.z * endDistance,
  };

  broadcast({
    type: "shotFired",
    shooterId: shooter.id,
    origin: message.origin,
    end,
    hitPlayerId: best ? best.target.id : null,
    headshot: best ? best.headshot : false,
  });

  if (!best) {
    return;
  }

  const damage = Math.round(
    WEAPON_DAMAGE * (best.headshot ? HEADSHOT_MULTIPLIER : 1),
  );
  best.target.health = Math.max(0, best.target.health - damage);

  broadcast({
    type: "damage",
    attackerId: shooter.id,
    targetId: best.target.id,
    amount: damage,
    health: best.target.health,
    headshot: best.headshot,
    point: best.point,
  });

  if (best.target.health > 0 || !best.target.alive) {
    return;
  }

  best.target.alive = false;
  best.target.deaths += 1;
  best.target.respawnAt = Date.now() + RESPAWN_DELAY_MS;
  shooter.kills += 1;

  broadcast({
    type: "death",
    killerId: shooter.id,
    killerName: shooter.displayName,
    victimId: best.target.id,
    victimName: best.target.displayName,
    headshot: best.headshot,
    respawnInMs: RESPAWN_DELAY_MS,
  });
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
  const id = randomUUID();
  const player = createPlayer(id, socket);

  console.info(`[net] connect ${id} (${players.size} online)`);

  send(socket, {
    type: "welcome",
    protocolVersion: PROTOCOL_VERSION,
    playerId: player.id,
    displayName: player.displayName,
    serverTickRate: SERVER_TICK_RATE,
    serverTime: Date.now(),
    tick: serverTick,
    players: currentSnapshot(),
    match: matchManager.getSnapshot(Date.now()),
  });

  broadcast({ type: "playerJoined", serverTime: Date.now(), player: snapshotPlayer(player) }, socket);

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
      player.displayName = sanitizeDisplayName(message.displayName, player.id);
      return;
    }

    if (message.type === "input") {
      queueInput(player, message);
      return;
    }

    if (message.type === "shoot") {
      handleShoot(player, message);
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
    removePlayer(player);
  });

  socket.on("error", (error) => {
    console.error(`[net] socket error ${player.id}`, error);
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
    simulateTick();
    accumulator -= TICK_MS;
    steps += 1;
  }
}, 10);

function shutdown(signal: string): void {
  console.info(`[server] ${signal} received, shutting down`);
  clearInterval(gameLoop);
  for (const player of players.values()) {
    player.socket.close(1001, "server shutdown");
  }
  httpServer.close(() => process.exit(0));
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

httpServer.listen(PORT, HOST, () => {
  console.info(`[server] StrikeZone server listening on http://${HOST}:${PORT}`);
  console.info(`[server] WebSocket endpoint: ws://${HOST}:${PORT}${WS_PATH}`);
  console.info(`[server] Authoritative simulation at ${SERVER_TICK_RATE} Hz`);
});
