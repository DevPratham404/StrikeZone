import { WebSocket } from "ws";
import { randomUUID } from "node:crypto";
import RAPIER from "@dimforge/rapier3d/rapier.js";
import { MatchManager } from "../match/MatchManager.js";
import {
  PROTOCOL_VERSION,
  type InputMessage,
  type PlayerStateSnapshot,
  type RoomSummary,
  type ServerMessage,
  type ShootMessage,
  type Vec3,
} from "../../../shared/net/protocol.js";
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
} from "../../../shared/movement.js";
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
} from "../../../shared/combat.js";
import {
  ARENA_CRATES,
  ARENA_STATIC_BOXES,
  SPAWN_POINTS,
  type SpawnPoint,
} from "../../../shared/world/arena.js";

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

export interface RoomJoinResult {
  playerId: string;
  displayName: string;
}

export interface RoomOptions {
  id: string;
  name: string;
  maxPlayers?: number;
  fragLimit?: number;
}

function quaternionFromYaw(yaw: number): { x: number; y: number; z: number; w: number } {
  return { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
}

function send(socket: WebSocket, message: ServerMessage): void {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(message));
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

/**
 * One independent match instance. Each room owns its own Rapier world, player
 * set, spawn cursor, and {@link MatchManager}; the connection layer in
 * `server/src/index.ts` only routes sockets to a room.
 */
export class Room {
  readonly id: string;
  readonly name: string;
  readonly maxPlayers: number;

  private readonly world: RAPIER.World;
  private readonly matchManager: MatchManager;
  private readonly players = new Map<string, Player>();
  private readonly playerColliderHandles = new Set<number>();
  private tick = 0;
  private spawnCursor = 0;

  constructor(options: RoomOptions) {
    this.id = options.id;
    this.name = options.name;
    this.maxPlayers = options.maxPlayers ?? 16;
    this.matchManager = new MatchManager(options.fragLimit);

    this.world = new RAPIER.World({ x: 0, y: -GRAVITY, z: 0 });
    this.world.timestep = FIXED_DT;
    this.buildWorld();
  }

  get playerCount(): number {
    return this.players.size;
  }

  get isFull(): boolean {
    return this.players.size >= this.maxPlayers;
  }

  getSnapshot(playerId: string): PlayerStateSnapshot | null {
    const player = this.players.get(playerId);
    return player ? this.snapshotPlayer(player) : null;
  }

  summary(now = Date.now()): RoomSummary {
    const match = this.matchManager.getSnapshot(now);
    return {
      id: this.id,
      name: this.name,
      players: this.players.size,
      maxPlayers: this.maxPlayers,
      phase: match.phase,
      roundNumber: match.roundNumber,
      timeRemainingMs: match.timeRemainingMs,
    };
  }

  /** Add a socket to this room, send the welcome packet, and announce the join. */
  join(socket: WebSocket, requestedName?: unknown): RoomJoinResult {
    const id = randomUUID();
    const player = this.createPlayer(id, socket);
    player.displayName = sanitizeDisplayName(requestedName, id);

    send(socket, {
      type: "welcome",
      protocolVersion: PROTOCOL_VERSION,
      playerId: player.id,
      displayName: player.displayName,
      roomId: this.id,
      roomName: this.name,
      serverTickRate: SERVER_TICK_RATE,
      serverTime: Date.now(),
      tick: this.tick,
      players: this.currentSnapshot(),
      match: this.matchManager.getSnapshot(Date.now()),
    });

    this.broadcast(
      { type: "playerJoined", serverTime: Date.now(), player: this.snapshotPlayer(player) },
      socket,
    );

    console.info(
      `[room:${this.id}] join ${player.id} (${this.players.size}/${this.maxPlayers})`,
    );

    return { playerId: player.id, displayName: player.displayName };
  }

  removePlayer(playerId: string): void {
    const player = this.players.get(playerId);
    if (!player) {
      return;
    }
    this.players.delete(playerId);
    this.playerColliderHandles.delete(player.collider.handle);
    this.world.removeRigidBody(player.body);
    this.broadcast({ type: "playerLeft", playerId });
    console.info(
      `[room:${this.id}] leave ${playerId} (${this.players.size}/${this.maxPlayers})`,
    );
  }

  handleInput(playerId: string, message: InputMessage): void {
    const player = this.players.get(playerId);
    if (!player) {
      return;
    }
    this.queueInput(player, message);
  }

  handleShoot(playerId: string, message: ShootMessage): void {
    const player = this.players.get(playerId);
    if (!player) {
      return;
    }
    this.resolveShoot(player, message);
  }

  /** Advance one fixed simulation step and broadcast a snapshot to the room. */
  simulateTick(): void {
    this.tick += 1;
    const wallClock = Date.now();

    for (const player of this.players.values()) {
      if (!player.alive) {
        if (wallClock >= player.respawnAt) {
          this.respawnPlayer(player);
          this.broadcastRespawn(player);
        }
        continue;
      }

      let processed = 0;

      while (player.inputQueue.length > 0 && processed < MAX_INPUTS_PER_TICK) {
        const input = player.inputQueue.shift();
        if (!input) {
          break;
        }
        this.simulatePlayerInput(player, input);
        player.lastProcessedSeq = input.seq;
        processed += 1;
      }

      if (processed === 0) {
        // Keep gravity and ground snapping running even when the client is idle
        // or its inputs are delayed.
        this.simulatePlayerInput(player, this.idleInput(player));
      }
    }

    this.world.step();

    const sampledAt = performance.now();
    for (const player of this.players.values()) {
      if (player.alive && player.body.translation().y < KILL_PLANE_Y) {
        // Falling out of the world respawns immediately without a kill credit.
        this.respawnPlayer(player);
        this.broadcastRespawn(player);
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
    const transition = this.matchManager.update(nowMs, this.players.values());
    if (transition?.type === "resetRound") {
      for (const player of this.players.values()) {
        player.kills = 0;
        player.deaths = 0;
        this.respawnPlayer(player);
      }
    }

    this.broadcast({
      type: "snapshot",
      tick: this.tick,
      serverTime: nowMs,
      players: this.currentSnapshot(),
      match: this.matchManager.getSnapshot(nowMs),
    });
  }

  // ---------------------------------------------------------------------------
  // World / players
  // ---------------------------------------------------------------------------

  private buildWorld(): void {
    for (const box of ARENA_STATIC_BOXES) {
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(box.x, box.y, box.z),
      );
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(box.width / 2, box.height / 2, box.depth / 2),
        body,
      );
    }

    for (const crate of ARENA_CRATES) {
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(crate.x, crate.y, crate.z)
          .setLinearDamping(0.2)
          .setAngularDamping(0.4),
      );
      this.world.createCollider(
        RAPIER.ColliderDesc.cuboid(crate.size / 2, crate.size / 2, crate.size / 2).setFriction(0.9),
        body,
      );
    }
  }

  private spawnFor(index: number): SpawnPoint {
    return SPAWN_POINTS[index % SPAWN_POINTS.length];
  }

  private createPlayer(id: string, socket: WebSocket): Player {
    const spawnIndex = this.spawnCursor++;
    const spawn = this.spawnFor(spawnIndex);

    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, spawn.y, spawn.z),
    );
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.capsule(PLAYER_HALF_HEIGHT, PLAYER_RADIUS).setFriction(0.1),
      body,
    );

    const controller = this.world.createCharacterController(0.02);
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
    this.playerColliderHandles.add(collider.handle);
    player.history.push({
      at: performance.now(),
      position: { x: spawn.x, y: spawn.y, z: spawn.z },
    });
    this.players.set(id, player);
    return player;
  }

  private snapshotPlayer(player: Player): PlayerStateSnapshot {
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

  private currentSnapshot(): PlayerStateSnapshot[] {
    return [...this.players.values()].map((player) => this.snapshotPlayer(player));
  }

  private respawnPlayer(player: Player): void {
    // Rotate through spawn points and avoid dropping a player next to another.
    for (let attempt = 0; attempt < SPAWN_POINTS.length; attempt += 1) {
      const candidate = this.spawnFor(player.spawnIndex + attempt);
      const farEnough = [...this.players.values()].every(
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

  private broadcastRespawn(player: Player): void {
    const position = player.body.translation();
    this.broadcast({
      type: "respawn",
      playerId: player.id,
      position: { x: position.x, y: position.y, z: position.z },
      health: player.health,
    });
  }

  // ---------------------------------------------------------------------------
  // Simulation
  // ---------------------------------------------------------------------------

  private idleInput(player: Player): InputMessage {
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

  private simulatePlayerInput(player: Player, input: InputMessage): void {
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

  private queueInput(player: Player, message: InputMessage): void {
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

  private sampleHistory(player: Player, at: number): Vec3 {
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
  private resolveShoot(shooter: Player, message: ShootMessage): void {
    if (!shooter.alive || this.matchManager.getPhase() === "ROUND_OVER") {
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
    const environmentHit = this.world.castRay(
      ray,
      WEAPON_RANGE,
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      (collider) => !this.playerColliderHandles.has(collider.handle),
    );
    const environmentDistance = environmentHit ? environmentHit.timeOfImpact : WEAPON_RANGE;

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

    for (const target of this.players.values()) {
      if (!target.alive || target.id === shooter.id) {
        continue;
      }

      const historicalPosition = this.sampleHistory(target, targetAt);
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

    this.broadcast({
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

    const damage = Math.round(WEAPON_DAMAGE * (best.headshot ? HEADSHOT_MULTIPLIER : 1));
    best.target.health = Math.max(0, best.target.health - damage);

    this.broadcast({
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

    this.broadcast({
      type: "death",
      killerId: shooter.id,
      killerName: shooter.displayName,
      victimId: best.target.id,
      victimName: best.target.displayName,
      headshot: best.headshot,
      respawnInMs: RESPAWN_DELAY_MS,
    });
  }

  // ---------------------------------------------------------------------------
  // Networking helpers
  // ---------------------------------------------------------------------------

  private broadcast(message: ServerMessage, except?: WebSocket): void {
    const payload = JSON.stringify(message);
    for (const player of this.players.values()) {
      if (player.socket !== except && player.socket.readyState === WebSocket.OPEN) {
        player.socket.send(payload);
      }
    }
  }
}
