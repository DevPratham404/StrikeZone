import * as THREE from "three";
import { FIRE_INTERVAL_MS, WEAPON_RANGE } from "../../shared/combat";
import type { ShotFiredMessage, Vec3 } from "../../shared/net/protocol";

const MUZZLE_LOCAL = new THREE.Vector3(0, 0.02, -0.68);
const FLASH_DURATION_S = 0.05;
const TRACER_LIFETIME_S = 0.1;
const MAX_LATENCY_MS = 300;

export interface LocalShot {
  seq: number;
  origin: Vec3;
  direction: Vec3;
  latencyMs: number;
}

export interface WeaponSystemOptions {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  weapon: THREE.Group;
  canvas: HTMLCanvasElement;
  getTargets: () => THREE.Object3D[];
  getLatencyMs: () => number | null;
  onShoot: (shot: LocalShot) => void;
}

interface Tracer {
  line: THREE.Line;
  material: THREE.LineBasicMaterial;
  life: number;
}

function createFlashTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const context = canvas.getContext("2d");
  if (context) {
    const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, "rgba(255, 240, 200, 1)");
    gradient.addColorStop(0.32, "rgba(255, 170, 90, 0.85)");
    gradient.addColorStop(0.7, "rgba(255, 90, 30, 0.22)");
    gradient.addColorStop(1, "rgba(255, 60, 0, 0)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 64, 64);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * First-person hitscan weapon: fire cadence, view-model recoil, muzzle flash,
 * tracers, and remote shot visuals. Damage and hit markers remain server
 * authoritative and are driven by network events in Game.
 */
export class WeaponSystem {
  private readonly raycaster = new THREE.Raycaster();
  private readonly flashTexture: THREE.CanvasTexture;
  private readonly flashSprite: THREE.Sprite;
  private readonly flashLight: THREE.PointLight;
  private readonly tracers: Tracer[] = [];
  private readonly weaponBaseRotation = new THREE.Euler();
  private readonly tmpOrigin = new THREE.Vector3();
  private readonly tmpDirection = new THREE.Vector3();
  private readonly tmpMuzzle = new THREE.Vector3();

  private trigger = false;
  private enabled = false;
  private nextShotAt = 0;
  private shotSeq = 0;
  private recoil = 0;
  private flashUntil = 0;
  private localPlayerId: string | null = null;

  constructor(private readonly options: WeaponSystemOptions) {
    this.flashTexture = createFlashTexture();
    this.flashSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.flashTexture,
        color: 0xffc285,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
        toneMapped: false,
      }),
    );
    this.flashSprite.scale.setScalar(0.55);
    this.flashSprite.visible = false;
    options.scene.add(this.flashSprite);

    this.flashLight = new THREE.PointLight(0xff9a50, 0, 7, 2);
    options.scene.add(this.flashLight);

    this.weaponBaseRotation.copy(options.weapon.rotation);
    // Required for raycasting against sprite nameplates without throwing.
    this.raycaster.camera = options.camera;

    document.addEventListener("mousedown", this.handleMouseDown);
    document.addEventListener("mouseup", this.handleMouseUp);
    document.addEventListener("pointerlockchange", this.handlePointerLockChange);
    window.addEventListener("blur", this.handleBlur);
  }

  setLocalPlayerId(playerId: string | null): void {
    this.localPlayerId = playerId;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.trigger = false;
      this.flashSprite.visible = false;
      this.flashLight.intensity = 0;
    }
  }

  reset(): void {
    this.trigger = false;
    this.nextShotAt = 0;
    this.recoil = 0;
    // Keep shotSeq monotonic: the server rejects non-increasing sequences.
  }

  update(now: number, deltaSeconds: number): void {
    if (this.enabled && this.trigger && now >= this.nextShotAt) {
      this.fire(now);
    }

    const damping = Math.exp(-deltaSeconds * 17);
    this.recoil *= damping;
    this.options.weapon.rotation.set(
      this.weaponBaseRotation.x + this.recoil,
      this.weaponBaseRotation.y,
      this.weaponBaseRotation.z,
      this.weaponBaseRotation.order,
    );

    if (this.flashSprite.visible && now >= this.flashUntil) {
      this.flashSprite.visible = false;
      this.flashLight.intensity = 0;
    }

    for (let index = this.tracers.length - 1; index >= 0; index -= 1) {
      const tracer = this.tracers[index];
      tracer.life -= deltaSeconds;
      if (tracer.life <= 0) {
        this.options.scene.remove(tracer.line);
        tracer.line.geometry.dispose();
        tracer.material.dispose();
        this.tracers.splice(index, 1);
        continue;
      }
      tracer.material.opacity = (tracer.life / TRACER_LIFETIME_S) * 0.92;
    }
  }

  /** Draw a tracer for another player's authoritative shot. */
  spawnRemoteShot(event: ShotFiredMessage): void {
    if (event.shooterId === this.localPlayerId) {
      return;
    }
    this.spawnTracer(event.origin, event.end, 0xff8a55);
  }

  dispose(): void {
    document.removeEventListener("mousedown", this.handleMouseDown);
    document.removeEventListener("mouseup", this.handleMouseUp);
    document.removeEventListener("pointerlockchange", this.handlePointerLockChange);
    window.removeEventListener("blur", this.handleBlur);

    for (const tracer of this.tracers) {
      this.options.scene.remove(tracer.line);
      tracer.line.geometry.dispose();
      tracer.material.dispose();
    }
    this.tracers.length = 0;

    this.options.scene.remove(this.flashSprite);
    this.options.scene.remove(this.flashLight);
    this.flashSprite.material.dispose();
    this.flashTexture.dispose();
  }

  private fire(now: number): void {
    const { camera, weapon } = this.options;
    this.nextShotAt = now + FIRE_INTERVAL_MS;
    this.shotSeq += 1;

    camera.updateMatrixWorld();
    weapon.updateWorldMatrix(true, false);
    camera.getWorldPosition(this.tmpOrigin);
    camera.getWorldDirection(this.tmpDirection);
    this.tmpMuzzle.copy(MUZZLE_LOCAL);
    weapon.localToWorld(this.tmpMuzzle);

    const direction = this.tmpDirection.clone().normalize();
    this.raycaster.set(this.tmpOrigin, direction);
    this.raycaster.far = WEAPON_RANGE;
    const targets = this.options.getTargets();
    const hits = targets.length > 0 ? this.raycaster.intersectObjects(targets, true) : [];
    // Nameplates are sprites; only solid meshes should terminate a tracer.
    const meshHit = hits.find((hit) => hit.object instanceof THREE.Mesh);
    const end = meshHit
      ? meshHit.point.clone()
      : this.tmpOrigin.clone().addScaledVector(direction, WEAPON_RANGE);

    this.spawnTracer(this.tmpMuzzle.clone(), end, 0xffc285);
    this.triggerFlash(now);

    this.recoil = Math.min(this.recoil + 0.055, 0.17);

    const latency = this.options.getLatencyMs() ?? 0;
    this.options.onShoot({
      seq: this.shotSeq,
      origin: {
        x: this.tmpOrigin.x,
        y: this.tmpOrigin.y,
        z: this.tmpOrigin.z,
      },
      direction: {
        x: direction.x,
        y: direction.y,
        z: direction.z,
      },
      latencyMs: Math.max(0, Math.min(MAX_LATENCY_MS, latency)),
    });
  }

  private triggerFlash(now: number): void {
    this.options.weapon.updateWorldMatrix(true, false);
    this.tmpMuzzle.copy(MUZZLE_LOCAL);
    this.options.weapon.localToWorld(this.tmpMuzzle);
    this.flashSprite.position.copy(this.tmpMuzzle);
    this.flashSprite.material.rotation = Math.random() * Math.PI;
    this.flashSprite.scale.setScalar(0.45 + Math.random() * 0.16);
    this.flashSprite.visible = true;
    this.flashLight.position.copy(this.tmpMuzzle);
    this.flashLight.intensity = 24;
    this.flashUntil = now + FLASH_DURATION_S * 1000;
  }

  private spawnTracer(start: Vec3, end: Vec3, color: number): void {
    const geometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(start.x, start.y, start.z),
      new THREE.Vector3(end.x, end.y, end.z),
    ]);
    const material = new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const line = new THREE.Line(geometry, material);
    line.frustumCulled = false;
    this.options.scene.add(line);
    this.tracers.push({ line, material, life: TRACER_LIFETIME_S });
  }

  private handleMouseDown = (event: MouseEvent): void => {
    if (event.button !== 0) {
      return;
    }
    if (document.pointerLockElement !== this.options.canvas) {
      return;
    }
    if (!this.enabled) {
      return;
    }
    this.trigger = true;
    // Fire immediately rather than waiting for the next animation frame.
    if (performance.now() >= this.nextShotAt) {
      this.fire(performance.now());
    }
  };

  private handleMouseUp = (event: MouseEvent): void => {
    if (event.button === 0) {
      this.trigger = false;
    }
  };

  private handlePointerLockChange = (): void => {
    if (document.pointerLockElement !== this.options.canvas) {
      this.trigger = false;
    }
  };

  private handleBlur = (): void => {
    this.trigger = false;
  };
}
