import * as THREE from "three";
import RAPIER from "@dimforge/rapier3d";
import { InputController } from "./InputController";
import { PhysicsWorld } from "./PhysicsWorld";
import { SoundManager } from "./SoundManager";
import { WeaponSystem } from "./WeaponSystem";
import type { AssetManager } from "./AssetManager";
import type { Hud } from "../ui/Hud";
import type { NetworkClient, WelcomeInfo } from "../network/NetworkClient";
import type {
  DamageMessage,
  DeathMessage,
  InputCommand,
  PlayerStateSnapshot,
  RespawnMessage,
  SnapshotMessage,
} from "../../shared/net/protocol";
import {
  EYE_HEIGHT,
  FIXED_DT,
  GRAVITY,
  GROUND_STICK_VELOCITY,
  INTERPOLATION_DELAY_MS,
  JUMP_SPEED,
  MAX_PENDING_INPUTS,
  MAX_PITCH,
  PLAYER_HALF_HEIGHT,
  PLAYER_RADIUS,
  RECONCILE_SMOOTHING,
  RECONCILE_THRESHOLD,
  SPRINT_SPEED,
  WALK_SPEED,
  clamp,
  computeWishDirection,
  lerpAngle,
  normalizeYaw,
} from "../../shared/movement";
import {
  ARENA_CRATES,
  ARENA_FLOOR,
  ARENA_HALF_EXTENT,
  ARENA_STATIC_BOXES,
  RESPAWN_POSITION,
  type CrateSpec,
} from "../../shared/world/arena";

const FIXED_STEP = FIXED_DT;
const CAMERA_FOLLOW_RATE = 32;

interface DynamicProp {
  mesh: THREE.Mesh;
  body: RAPIER.RigidBody;
}

interface RemoteState {
  at: number;
  position: THREE.Vector3;
  yaw: number;
}

interface RemotePlayer {
  id: string;
  group: THREE.Group;
  states: RemoteState[];
  lastPosition: THREE.Vector3;
}

function colorForId(id: string): number {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) {
    hash = (hash * 31 + id.charCodeAt(index)) >>> 0;
  }
  return new THREE.Color().setHSL((hash % 360) / 360, 0.62, 0.56).getHex();
}

export class Game {
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly input: InputController;
  private readonly dynamicProps: DynamicProp[] = [];
  private readonly weapon: THREE.Group;
  private readonly weaponSystem: WeaponSystem;
  private readonly sound = new SoundManager();
  private readonly weaponBase = new THREE.Vector3(0.32, -0.36, -0.74);
  private readonly cameraTarget = new THREE.Vector3();
  private readonly correctionOffset = new THREE.Vector3();
  private readonly remotePlayers = new Map<string, RemotePlayer>();

  private physics: PhysicsWorld | null = null;
  private playerBody: RAPIER.RigidBody | null = null;
  private playerCollider: RAPIER.Collider | null = null;
  private characterController: RAPIER.KinematicCharacterController | null = null;

  private accumulator = 0;
  private lastFrameMs = 0;
  private frameHandle = 0;
  private fpsFrames = 0;
  private fpsElapsed = 0;
  private fps = 0;
  private hudElapsed = 0;
  private weaponTime = 0;
  private verticalVelocity = 0;
  private grounded = false;
  private ready = false;
  private disposed = false;
  private cameraInitialized = false;

  private localPlayerId: string | null = null;
  private pendingSpawn: PlayerStateSnapshot | null = null;
  private pendingInputs: InputCommand[] = [];
  private inputSeq = 0;
  private clientTick = 0;
  private reportedPlayerCount = -1;
  private weaponAssetLoaded = false;
  private alive = true;

  constructor(
    private readonly hud: Hud,
    private readonly network: NetworkClient,
    private readonly assets?: AssetManager,
  ) {
    const canvas = document.getElementById("game-canvas");
    if (!(canvas instanceof HTMLCanvasElement)) {
      throw new Error("Game canvas is missing.");
    }

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.16;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.camera = new THREE.PerspectiveCamera(
      75,
      window.innerWidth / window.innerHeight,
      0.05,
      220,
    );
    this.camera.position.set(RESPAWN_POSITION.x, RESPAWN_POSITION.y + EYE_HEIGHT, RESPAWN_POSITION.z);
    this.camera.rotation.order = "YXZ";
    this.scene.add(this.camera);

    this.scene.background = new THREE.Color(0x0a0f15);
    this.scene.fog = new THREE.Fog(0x0a0f15, 34, 105);

    this.weapon = this.buildWeaponViewModel();
    this.camera.add(this.weapon);

    this.weaponSystem = new WeaponSystem({
      scene: this.scene,
      camera: this.camera,
      weapon: this.weapon,
      canvas,
      getTargets: () => [...this.remotePlayers.values()].map((remote) => remote.group),
      getLatencyMs: () => this.network.latencyMs,
      onShoot: (shot) => {
        this.sound.playGunshot();
        this.network.sendShoot(shot);
      },
    });

    this.input = new InputController(canvas, (locked) => {
      if (locked) {
        this.sound.resume();
        this.hud.setPlaying();
      } else if (this.ready) {
        this.hud.setPaused();
      }
    });

    this.hud.onPlayRequest(() => this.input.requestPointerLock());
    window.addEventListener("resize", this.handleResize);

    this.network.setGameplayHandlers({
      onWelcome: (info) => this.handleWelcome(info),
      onSnapshot: (snapshot) => this.handleSnapshot(snapshot),
      onPlayerJoined: (player) => {
        if (player.id !== this.localPlayerId) {
          this.upsertRemote(player, performance.now());
        }
      },
      onPlayerLeft: (playerId) => this.removeRemote(playerId),
      onShotFired: (event) => {
        this.weaponSystem.spawnRemoteShot(event);
        if (event.shooterId !== this.localPlayerId) {
          this.sound.playGunshot(event.origin);
          this.sound.playImpact(event.end, event.headshot);
        }
      },
      onDamage: (event) => this.handleDamage(event),
      onDeath: (event) => this.handleDeath(event),
      onRespawn: (event) => this.handleRespawn(event),
    });
  }

  async start(): Promise<void> {
    this.physics = await PhysicsWorld.create();
    this.buildArena();
    this.createPlayer();
    this.ready = true;
    this.hud.setReady();

    const networkId = this.network.playerId;
    if (networkId) {
      this.localPlayerId = networkId;
      if (this.pendingSpawn) {
        this.teleportLocalPlayer(this.pendingSpawn.position);
        this.pendingSpawn = null;
      }
    }

    this.lastFrameMs = performance.now();
    this.frameHandle = requestAnimationFrame(this.animate);
    void this.loadCachedAssets();
  }

  /** Called after the lobby finishes downloading critical packs. */
  refreshCachedAssets(): void {
    void this.loadCachedAssets();
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    cancelAnimationFrame(this.frameHandle);
    window.removeEventListener("resize", this.handleResize);
    this.input.dispose();
    this.weaponSystem.dispose();
    this.hud.hideDeath();

    for (const remote of this.remotePlayers.values()) {
      this.scene.remove(remote.group);
      this.disposeGroup(remote.group);
    }
    this.remotePlayers.clear();

    this.physics?.dispose();
    this.renderer.dispose();
  }

  // ---------------------------------------------------------------------------
  // Networking
  // ---------------------------------------------------------------------------

  private handleWelcome(info: WelcomeInfo): void {
    this.localPlayerId = info.playerId;
    this.weaponSystem.setLocalPlayerId(info.playerId);
    this.pendingInputs.length = 0;
    this.inputSeq = 0;
    this.clientTick = 0;
    this.correctionOffset.set(0, 0, 0);

    const present = new Set(info.players.map((player) => player.id));
    for (const id of [...this.remotePlayers.keys()]) {
      if (!present.has(id)) {
        this.removeRemote(id);
      }
    }

    const now = performance.now();
    for (const player of info.players) {
      if (player.id !== this.localPlayerId) {
        this.upsertRemote(player, now);
      }
    }

    const self = info.players.find((player) => player.id === info.playerId);
    if (self) {
      this.pendingSpawn = self;
      this.applySelfState(self);
      if (this.playerBody) {
        this.teleportLocalPlayer(self.position);
        this.pendingSpawn = null;
      }
    }

    this.hud.setScoreboard(info.players, info.playerId);
    this.hud.setRoomName(info.roomName);
    this.hud.setMatchState(info.match, info.players, info.playerId);
    this.updatePlayerCount();
  }

  private handleSnapshot(snapshot: SnapshotMessage): void {
    if (!this.localPlayerId) {
      this.localPlayerId = this.network.playerId;
    }

    const now = performance.now();
    const present = new Set<string>();

    for (const player of snapshot.players) {
      present.add(player.id);
      if (player.id === this.localPlayerId) {
        this.reconcile(player);
      } else {
        this.upsertRemote(player, now);
      }
    }

    for (const id of [...this.remotePlayers.keys()]) {
      if (!present.has(id)) {
        this.removeRemote(id);
      }
    }

    const self = snapshot.players.find((player) => player.id === this.localPlayerId);
    if (self) {
      this.applySelfState(self);
    }
    this.hud.setScoreboard(snapshot.players, this.localPlayerId);
    this.hud.setMatchState(snapshot.match, snapshot.players, this.localPlayerId);
    this.updatePlayerCount();
  }

  private applySelfState(self: PlayerStateSnapshot): void {
    this.alive = self.alive;
    this.hud.setHealth(self.health, self.alive);
    this.hud.setScore(self.kills, self.deaths);
  }

  private handleDamage(event: DamageMessage): void {
    if (event.targetId === this.localPlayerId) {
      this.hud.setHealth(event.health, event.health > 0);
      this.hud.flashDamage();
    }

    if (event.attackerId === this.localPlayerId && event.targetId !== this.localPlayerId) {
      this.hud.showHitmarker(event.headshot);
    }
  }

  private handleDeath(event: DeathMessage): void {
    this.hud.pushKillFeed(event.killerName, event.victimName, event.headshot);

    if (event.victimId === this.localPlayerId) {
      this.alive = false;
      this.hud.setHealth(0, false);
      this.hud.showDeath(event.killerName, event.respawnInMs, event.headshot);
    }

    if (event.killerId === this.localPlayerId) {
      this.hud.showKillBanner(event.victimName, event.headshot);
    }
  }

  private handleRespawn(event: RespawnMessage): void {
    if (event.playerId !== this.localPlayerId) {
      return;
    }

    this.alive = true;
    this.verticalVelocity = 0;
    this.grounded = false;
    this.teleportLocalPlayer(event.position);
    this.weaponSystem.reset();
    this.weaponSystem.setEnabled(false);
    this.hud.setHealth(event.health, true);
    this.hud.hideDeath();
  }

  private updatePlayerCount(): void {
    const count = this.remotePlayers.size + 1;
    if (count !== this.reportedPlayerCount) {
      this.reportedPlayerCount = count;
      this.hud.setPlayerCount(count);
    }
  }

  private reconcile(server: PlayerStateSnapshot): void {
    if (!this.playerBody) {
      return;
    }

    // Discard inputs the server has already applied.
    while (
      this.pendingInputs.length > 0 &&
      this.pendingInputs[0].seq <= server.lastProcessedSeq
    ) {
      this.pendingInputs.shift();
    }

    const current = this.playerBody.translation();
    const errorX = current.x - server.position.x;
    const errorY = current.y - server.position.y;
    const errorZ = current.z - server.position.z;
    const error = Math.hypot(errorX, errorY, errorZ);

    if (error <= RECONCILE_THRESHOLD) {
      return;
    }

    const before = new THREE.Vector3(current.x, current.y, current.z);
    this.playerBody.setTranslation(
      { x: server.position.x, y: server.position.y, z: server.position.z },
      true,
    );
    this.verticalVelocity = server.velocity.y;
    this.grounded = server.grounded;

    // Replay unacknowledged commands from the authoritative state.
    for (const input of this.pendingInputs) {
      this.simulateMovement(input, "direct");
    }

    const after = this.playerBody.translation();
    this.correctionOffset.x += before.x - after.x;
    this.correctionOffset.y += before.y - after.y;
    this.correctionOffset.z += before.z - after.z;

    if (this.correctionOffset.length() > 2) {
      this.correctionOffset.setLength(2);
    }
  }

  private upsertRemote(state: PlayerStateSnapshot, now: number): void {
    let remote = this.remotePlayers.get(state.id);

    if (!remote) {
      const group = this.createRemoteMesh(state);
      group.position.set(state.position.x, state.position.y, state.position.z);
      group.rotation.y = state.yaw;
      this.scene.add(group);
      remote = {
        id: state.id,
        group,
        states: [
          {
            at: now - INTERPOLATION_DELAY_MS,
            position: new THREE.Vector3(state.position.x, state.position.y, state.position.z),
            yaw: state.yaw,
          },
        ],
        lastPosition: new THREE.Vector3(state.position.x, state.position.y, state.position.z),
      };
      this.remotePlayers.set(state.id, remote);
      this.updatePlayerCount();
    }

    const position = new THREE.Vector3(state.position.x, state.position.y, state.position.z);

    // A large jump means respawn/teleport: drop stale interpolation history.
    if (remote.lastPosition.distanceToSquared(position) > 64) {
      remote.states.length = 0;
    }

    const last = remote.states[remote.states.length - 1];
    const at = last ? Math.max(now, last.at + 1) : now;
    remote.states.push({ at, position, yaw: state.yaw });
    remote.lastPosition.copy(position);

    // Keep a bounded history; interpolation only needs a short window.
    const cutoff = now - 2000;
    while (remote.states.length > 2 && remote.states[0].at < cutoff) {
      remote.states.shift();
    }
  }

  private removeRemote(playerId: string): void {
    const remote = this.remotePlayers.get(playerId);
    if (!remote) {
      return;
    }
    this.remotePlayers.delete(playerId);
    this.scene.remove(remote.group);
    this.disposeGroup(remote.group);
    this.updatePlayerCount();
  }

  private createRemoteMesh(state: PlayerStateSnapshot): THREE.Group {
    const group = new THREE.Group();
    const color = colorForId(state.id);

    const bodyMaterial = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.58,
      metalness: 0.22,
      emissive: color,
      emissiveIntensity: 0.12,
    });
    const body = new THREE.Mesh(
      new THREE.CapsuleGeometry(PLAYER_RADIUS, PLAYER_HALF_HEIGHT * 2, 6, 14),
      bodyMaterial,
    );
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);

    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.25, 16, 12),
      new THREE.MeshStandardMaterial({
        color: 0xd7e2ee,
        roughness: 0.72,
        metalness: 0.06,
      }),
    );
    head.position.y = PLAYER_HALF_HEIGHT + PLAYER_RADIUS + 0.18;
    head.castShadow = true;
    group.add(head);

    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.3, 0.1, 0.07),
      new THREE.MeshStandardMaterial({
        color: 0xff6b2c,
        emissive: 0xff3d00,
        emissiveIntensity: 1.6,
        toneMapped: false,
      }),
    );
    visor.position.set(0, head.position.y, -0.22);
    group.add(visor);

    const blaster = new THREE.Mesh(
      new THREE.BoxGeometry(0.12, 0.12, 0.48),
      new THREE.MeshStandardMaterial({ color: 0x2a3542, roughness: 0.4, metalness: 0.5 }),
    );
    blaster.position.set(0.24, 0.22, -0.38);
    blaster.castShadow = true;
    group.add(blaster);

    group.add(this.createNameplate(state.displayName));
    return group;
  }

  private createNameplate(name: string): THREE.Sprite {
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 80;
    const context = canvas.getContext("2d");
    if (context) {
      context.fillStyle = "rgba(7, 11, 16, 0.72)";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.strokeStyle = "rgba(255, 107, 44, 0.85)";
      context.lineWidth = 4;
      context.strokeRect(2, 2, canvas.width - 4, canvas.height - 4);
      context.font = "600 34px system-ui, -apple-system, sans-serif";
      context.fillStyle = "#e8f2fb";
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(name, canvas.width / 2, canvas.height / 2 + 2);
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false }),
    );
    sprite.scale.set(2.5, 0.62, 1);
    sprite.position.y = PLAYER_HALF_HEIGHT + PLAYER_RADIUS + 0.85;
    return sprite;
  }

  private disposeGroup(group: THREE.Object3D): void {
    group.traverse((child) => {
      if (child instanceof THREE.Mesh || child instanceof THREE.Sprite) {
        child.geometry?.dispose();
        const materials = Array.isArray(child.material) ? child.material : [child.material];
        for (const material of materials) {
          if (material instanceof THREE.SpriteMaterial) {
            material.map?.dispose();
          }
          material.dispose();
        }
      }
    });
  }

  /**
   * Load the weapon view-model from the local asset cache. GLTFLoader parses
   * the cached ArrayBuffer directly, so this never triggers a second download.
   */
  private async loadCachedAssets(): Promise<void> {
    if (!this.assets || this.weaponAssetLoaded || this.disposed) {
      return;
    }

    try {
      const manifest = await this.assets.init();
      const weaponAsset = manifest.assets.find(
        (asset) => asset.kind === "weapon" && asset.priority === "critical",
      );
      if (!weaponAsset || !(await this.assets.isCached(weaponAsset.key))) {
        return;
      }

      const gltf = await this.assets.loadGLTF(weaponAsset.key);
      if (this.disposed) {
        this.disposeGroup(gltf.scene);
        return;
      }

      for (const child of [...this.weapon.children]) {
        this.weapon.remove(child);
        this.disposeGroup(child);
      }

      gltf.scene.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.castShadow = true;
          child.receiveShadow = true;
        }
      });
      this.weapon.add(gltf.scene);
      this.weaponAssetLoaded = true;
      console.info(`[assets] Loaded cached view-model ${weaponAsset.key}`);
    } catch (error) {
      console.warn("[assets] Cached view-model unavailable; keeping procedural weapon", error);
    }
  }

  private updateRemotePlayers(now: number): void {
    const renderTime = now - INTERPOLATION_DELAY_MS;

    for (const remote of this.remotePlayers.values()) {
      const states = remote.states;
      while (states.length >= 2 && states[1].at <= renderTime) {
        states.shift();
      }

      const from = states[0];
      if (!from) {
        continue;
      }
      const to = states[1];

      let alpha = 0;
      if (to && to.at > from.at) {
        alpha = clamp((renderTime - from.at) / (to.at - from.at), 0, 1);
      }

      remote.group.position.lerpVectors(from.position, to ? to.position : from.position, alpha);
      remote.group.rotation.y = lerpAngle(from.yaw, to ? to.yaw : from.yaw, alpha);
    }
  }

  // ---------------------------------------------------------------------------
  // Arena + player
  // ---------------------------------------------------------------------------

  private buildArena(): void {
    if (!this.physics) {
      return;
    }

    const floorMaterial = new THREE.MeshStandardMaterial({
      color: 0x28323d,
      roughness: 0.92,
      metalness: 0.08,
    });
    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(ARENA_FLOOR.width, ARENA_FLOOR.height, ARENA_FLOOR.depth),
      floorMaterial,
    );
    floor.position.set(ARENA_FLOOR.x, ARENA_FLOOR.y, ARENA_FLOOR.z);
    floor.receiveShadow = true;
    this.scene.add(floor);

    const grid = new THREE.GridHelper(ARENA_HALF_EXTENT * 2, 80, 0x5b7186, 0x2b3947);
    grid.position.y = 0.006;
    const gridMaterials = Array.isArray(grid.material) ? grid.material : [grid.material];
    for (const material of gridMaterials) {
      material.transparent = true;
      material.opacity = 0.38;
      material.depthWrite = false;
    }
    this.scene.add(grid);

    const wallMaterial = new THREE.MeshStandardMaterial({
      color: 0x202c38,
      roughness: 0.84,
      metalness: 0.2,
    });
    const accentMaterial = new THREE.MeshStandardMaterial({
      color: 0xff6b2c,
      emissive: 0xff3d00,
      emissiveIntensity: 2.4,
      toneMapped: false,
    });

    this.addStaticWall(0, -40, 80, 5, 1, wallMaterial);
    this.addStaticWall(0, 40, 80, 5, 1, wallMaterial);
    this.addStaticWall(-40, 0, 1, 5, 80, wallMaterial);
    this.addStaticWall(40, 0, 1, 5, 80, wallMaterial);

    const stripGeometry = new THREE.BoxGeometry(10, 0.1, 0.12);
    for (const x of [-24, 0, 24]) {
      const north = new THREE.Mesh(stripGeometry, accentMaterial);
      north.position.set(x, 3.1, -39.4);
      this.scene.add(north);

      const south = new THREE.Mesh(stripGeometry, accentMaterial);
      south.position.set(x, 3.1, 39.4);
      this.scene.add(south);
    }

    const sideStripGeometry = new THREE.BoxGeometry(0.12, 0.1, 10);
    for (const z of [-24, 0, 24]) {
      const west = new THREE.Mesh(sideStripGeometry, accentMaterial);
      west.position.set(-39.4, 3.1, z);
      this.scene.add(west);

      const east = new THREE.Mesh(sideStripGeometry, accentMaterial);
      east.position.set(39.4, 3.1, z);
      this.scene.add(east);
    }

    const coverMaterial = new THREE.MeshStandardMaterial({
      color: 0x354352,
      roughness: 0.78,
      metalness: 0.14,
    });

    this.addCover(-9, -3, 7, 1.4, 1.2, coverMaterial);
    this.addCover(9, -3, 7, 1.4, 1.2, coverMaterial);
    this.addCover(-15, 10, 5, 1.6, 1.4, coverMaterial);
    this.addCover(15, 10, 5, 1.6, 1.4, coverMaterial);
    this.addCover(0, -16, 10, 1.4, 1.1, coverMaterial);
    this.addCover(-22, -20, 1.4, 7, 1.2, coverMaterial);
    this.addCover(22, -20, 1.4, 7, 1.2, coverMaterial);

    this.addPillar(-27, -30, wallMaterial);
    this.addPillar(27, -30, wallMaterial);
    this.addPillar(-27, 28, wallMaterial);
    this.addPillar(27, 28, wallMaterial);

    // Client prediction uses the exact same collider layout as the server.
    for (const box of ARENA_STATIC_BOXES) {
      this.physics.addStaticBox(box.width, box.height, box.depth, box.x, box.y, box.z);
    }

    for (const crate of ARENA_CRATES) {
      this.addDynamicCrate(crate);
    }

    const spawnRing = new THREE.Mesh(
      new THREE.RingGeometry(2.1, 2.25, 64),
      new THREE.MeshBasicMaterial({
        color: 0xff6b2c,
        transparent: true,
        opacity: 0.58,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    spawnRing.rotation.x = -Math.PI / 2;
    spawnRing.position.set(0, 0.02, 15);
    this.scene.add(spawnRing);

    const hemi = new THREE.HemisphereLight(0xb9d5ef, 0x111820, 1.8);
    this.scene.add(hemi);

    const ambient = new THREE.AmbientLight(0x9db4cc, 0.35);
    this.scene.add(ambient);

    const key = new THREE.DirectionalLight(0xffe3c7, 3.2);
    key.position.set(22, 34, 14);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -42;
    key.shadow.camera.right = 42;
    key.shadow.camera.top = 42;
    key.shadow.camera.bottom = -42;
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 90;
    key.shadow.bias = -0.0004;
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0x6d9cff, 1.3);
    rim.position.set(-18, 12, -24);
    this.scene.add(rim);

    const spawnLight = new THREE.PointLight(0xff6b2c, 16, 16, 2);
    spawnLight.position.set(0, 2.5, 15);
    this.scene.add(spawnLight);

    for (const [x, z] of [
      [-25, -25],
      [25, -25],
      [-25, 25],
      [25, 25],
    ]) {
      const fill = new THREE.PointLight(0x4c86ff, 26, 30, 2);
      fill.position.set(x, 5.5, z);
      this.scene.add(fill);
    }

    const weaponFill = new THREE.PointLight(0xffb98a, 14, 3, 2);
    weaponFill.position.set(0.1, 0.15, 0.25);
    this.camera.add(weaponFill);

    this.scene.add(this.buildCenterMarker(accentMaterial));
  }

  private addStaticWall(
    x: number,
    z: number,
    width: number,
    height: number,
    depth: number,
    material: THREE.Material,
  ): void {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
    mesh.position.set(x, height / 2, z);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    this.scene.add(mesh);
  }

  private addCover(
    x: number,
    z: number,
    width: number,
    depth: number,
    height: number,
    material: THREE.Material,
  ): void {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
    mesh.position.set(x, height / 2, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);

    const top = new THREE.Mesh(
      new THREE.BoxGeometry(width + 0.04, 0.06, depth + 0.04),
      new THREE.MeshStandardMaterial({
        color: 0xff6b2c,
        emissive: 0xff3d00,
        emissiveIntensity: 0.7,
        roughness: 0.5,
      }),
    );
    top.position.set(x, height + 0.01, z);
    this.scene.add(top);
  }

  private addPillar(x: number, z: number, material: THREE.Material): void {
    const width = 1.7;
    const height = 7;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, width), material);
    mesh.position.set(x, height / 2, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
  }

  private addDynamicCrate(crate: CrateSpec): void {
    if (!this.physics) {
      return;
    }

    const geometry = new THREE.BoxGeometry(crate.size, crate.size, crate.size);
    const material = new THREE.MeshStandardMaterial({
      color: 0x344354,
      roughness: 0.68,
      metalness: 0.24,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(geometry),
      new THREE.LineBasicMaterial({ color: 0xff8a55, transparent: true, opacity: 0.5 }),
    );
    mesh.add(edges);
    this.scene.add(mesh);

    const { body } = this.physics.addDynamicBox(crate.size, crate.x, crate.y, crate.z);
    this.dynamicProps.push({ mesh, body });
  }

  private buildCenterMarker(material: THREE.Material): THREE.Group {
    const group = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.RingGeometry(3.7, 3.82, 64), material);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.025;
    group.add(ring);

    const inner = new THREE.Mesh(new THREE.RingGeometry(1.1, 1.16, 48), material);
    inner.rotation.x = -Math.PI / 2;
    inner.position.y = 0.025;
    group.add(inner);

    return group;
  }

  private buildWeaponViewModel(): THREE.Group {
    const group = new THREE.Group();
    group.position.copy(this.weaponBase);
    group.scale.setScalar(0.56);

    const darkMetal = new THREE.MeshStandardMaterial({
      color: 0x53677c,
      emissive: 0x27384a,
      emissiveIntensity: 1.1,
      roughness: 0.42,
      metalness: 0.48,
    });
    const gripMaterial = new THREE.MeshStandardMaterial({
      color: 0x242f3c,
      emissive: 0x0c1118,
      emissiveIntensity: 0.8,
      roughness: 0.78,
      metalness: 0.24,
    });
    const accent = new THREE.MeshStandardMaterial({
      color: 0xff6b2c,
      emissive: 0xff3d00,
      emissiveIntensity: 1.6,
    });

    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.14, 0.46), darkMetal);
    receiver.position.set(0, 0, -0.08);
    receiver.castShadow = true;
    group.add(receiver);

    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.03, 0.36, 10), darkMetal);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.018, -0.46);
    group.add(barrel);

    const muzzle = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.045, 0.05), accent);
    muzzle.position.set(0, 0.018, -0.655);
    group.add(muzzle);

    const magazine = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.2, 0.14), gripMaterial);
    magazine.position.set(0, -0.14, -0.03);
    magazine.rotation.x = -0.18;
    group.add(magazine);

    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.19, 0.1), gripMaterial);
    grip.position.set(0, -0.13, 0.12);
    grip.rotation.x = 0.26;
    group.add(grip);

    const sight = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.045, 0.08), accent);
    sight.position.set(0, 0.095, -0.13);
    group.add(sight);

    group.rotation.y = -0.035;
    group.rotation.x = 0.015;
    return group;
  }

  private createPlayer(): void {
    if (!this.physics) {
      return;
    }

    const body = this.physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
        RESPAWN_POSITION.x,
        RESPAWN_POSITION.y,
        RESPAWN_POSITION.z,
      ),
    );
    const collider = this.physics.world.createCollider(
      RAPIER.ColliderDesc.capsule(PLAYER_HALF_HEIGHT, PLAYER_RADIUS).setFriction(0.1),
      body,
    );
    const controller = this.physics.world.createCharacterController(0.02);
    controller.enableAutostep(0.45, 0.25, true);
    controller.enableSnapToGround(0.35);
    controller.setMaxSlopeClimbAngle((46 * Math.PI) / 180);
    controller.setMinSlopeSlideAngle((32 * Math.PI) / 180);
    controller.setApplyImpulsesToDynamicBodies(true);
    controller.setCharacterMass(76);

    this.playerBody = body;
    this.playerCollider = collider;
    this.characterController = controller;
    this.updateCameraTarget();
    this.camera.position.copy(this.cameraTarget);
    this.cameraInitialized = true;
  }

  private teleportLocalPlayer(position: { x: number; y: number; z: number }): void {
    if (!this.playerBody) {
      return;
    }
    this.playerBody.setTranslation({ x: position.x, y: position.y, z: position.z }, true);
    this.verticalVelocity = 0;
    this.grounded = false;
    this.pendingInputs.length = 0;
    this.correctionOffset.set(0, 0, 0);
    this.updateCameraTarget();
    this.camera.position.copy(this.cameraTarget);
  }

  private buildInput(): InputCommand {
    const movement = this.input.getMovement();
    const locked = this.input.isLocked;
    const jumpRequested = this.input.consumeJump();

    this.inputSeq += 1;
    this.clientTick += 1;

    return {
      seq: this.inputSeq,
      clientTick: this.clientTick,
      forward: locked ? clamp(movement.forward, -1, 1) : 0,
      right: locked ? clamp(movement.right, -1, 1) : 0,
      sprint: locked && movement.sprint,
      jump: locked && jumpRequested,
      yaw: normalizeYaw(this.input.yaw),
      pitch: clamp(this.input.pitch, -MAX_PITCH, MAX_PITCH),
    };
  }

  private simulateMovement(input: InputCommand, commit: "kinematic" | "direct"): number {
    if (!this.playerBody || !this.playerCollider || !this.characterController) {
      return 0;
    }

    const wish = computeWishDirection(input.yaw, input.forward, input.right);
    const speed = input.sprint ? SPRINT_SPEED : WALK_SPEED;

    let moveX = 0;
    let moveZ = 0;
    if (wish.length > 0.001) {
      moveX = (wish.x / wish.length) * speed * FIXED_STEP;
      moveZ = (wish.z / wish.length) * speed * FIXED_STEP;
    }

    if (this.grounded) {
      this.verticalVelocity = GROUND_STICK_VELOCITY;
      if (input.jump) {
        this.verticalVelocity = JUMP_SPEED;
        this.grounded = false;
      }
    } else {
      this.verticalVelocity -= GRAVITY * FIXED_STEP;
    }

    const desired = {
      x: moveX,
      y: this.verticalVelocity * FIXED_STEP,
      z: moveZ,
    };

    this.characterController.computeColliderMovement(this.playerCollider, desired);
    const corrected = this.characterController.computedMovement();
    this.grounded = this.characterController.computedGrounded();

    if (this.grounded && this.verticalVelocity < 0) {
      this.verticalVelocity = 0;
    }

    const current = this.playerBody.translation();
    const next = {
      x: current.x + corrected.x,
      y: current.y + corrected.y,
      z: current.z + corrected.z,
    };

    if (commit === "kinematic") {
      this.playerBody.setNextKinematicTranslation(next);
    } else {
      this.playerBody.setTranslation(next, true);
    }

    return wish.length;
  }

  private predict(input: InputCommand): void {
    const wishLength = this.simulateMovement(input, "kinematic");
    const moving = wishLength > 0.001 && this.grounded;

    if (moving) {
      this.weaponTime += FIXED_STEP * (input.sprint ? 13 : 9);
    }

    if (wishLength > 0 || !this.grounded) {
      const bobAmount = this.grounded ? Math.min(1, wishLength) : 0.35;
      this.weapon.position.x =
        this.weaponBase.x + Math.sin(this.weaponTime * 0.5) * 0.012 * bobAmount;
      this.weapon.position.y =
        this.weaponBase.y + Math.abs(Math.cos(this.weaponTime)) * 0.012 * bobAmount;
    } else {
      this.weapon.position.lerp(this.weaponBase, Math.min(1, FIXED_STEP * 8));
    }
  }

  private updateCameraTarget(): void {
    if (!this.playerBody) {
      return;
    }
    const position = this.playerBody.translation();
    this.cameraTarget.set(
      position.x + this.correctionOffset.x,
      position.y + EYE_HEIGHT + this.correctionOffset.y,
      position.z + this.correctionOffset.z,
    );
  }

  private syncDynamicProps(): void {
    for (const { mesh, body } of this.dynamicProps) {
      const position = body.translation();
      const rotation = body.rotation();
      mesh.position.set(position.x, position.y, position.z);
      mesh.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
    }
  }

  private tick(): void {
    if (!this.physics) {
      return;
    }

    const input = this.buildInput();
    // Dead players still send sequenced input so the server can ack their
    // sequence, but movement/jump flags are neutralised.
    const sentInput: InputCommand = this.alive
      ? input
      : { ...input, forward: 0, right: 0, sprint: false, jump: false };

    if (this.alive) {
      this.predict(input);
    }

    this.pendingInputs.push(sentInput);
    if (this.pendingInputs.length > MAX_PENDING_INPUTS) {
      this.pendingInputs.shift();
    }

    this.network.sendInput(sentInput);
    this.physics.step();
    this.syncDynamicProps();
    this.updateCameraTarget();
  }

  private animate = (now: number): void => {
    if (this.disposed) {
      return;
    }
    this.frameHandle = requestAnimationFrame(this.animate);

    if (this.lastFrameMs === 0) {
      this.lastFrameMs = now;
    }
    const frameDelta = Math.min((now - this.lastFrameMs) / 1000, 0.1);
    this.lastFrameMs = now;

    this.fpsFrames += 1;
    this.fpsElapsed += frameDelta;
    this.hudElapsed += frameDelta;

    this.accumulator = Math.min(this.accumulator + frameDelta, 0.2);
    while (this.accumulator >= FIXED_STEP) {
      this.tick();
      this.accumulator -= FIXED_STEP;
    }

    this.updateRemotePlayers(now);

    if (!this.cameraInitialized) {
      this.camera.position.copy(this.cameraTarget);
      this.cameraInitialized = true;
    } else {
      const follow = 1 - Math.exp(-frameDelta * CAMERA_FOLLOW_RATE);
      this.camera.position.lerp(this.cameraTarget, follow);
    }
    this.camera.rotation.set(this.input.pitch, this.input.yaw, 0, "YXZ");
    this.weaponSystem.setEnabled(this.alive && this.input.isLocked && this.ready);
    this.weaponSystem.update(now, frameDelta);
    this.correctionOffset.multiplyScalar(Math.exp(-frameDelta * RECONCILE_SMOOTHING));

    if (this.fpsElapsed >= 0.5) {
      this.fps = this.fpsFrames / this.fpsElapsed;
      this.fpsFrames = 0;
      this.fpsElapsed = 0;
    }

    if (this.hudElapsed >= 0.25 && this.playerBody) {
      const position = this.playerBody.translation();
      this.hud.setStats(this.fps, position.x, position.y, position.z);
      this.hudElapsed = 0;
    }

    this.renderer.render(this.scene, this.camera);
  };

  private handleResize = (): void => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  };
}
