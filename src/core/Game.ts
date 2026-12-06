import * as THREE from "three";
import RAPIER from "@dimforge/rapier3d";
import { InputController } from "./InputController";
import { PhysicsWorld } from "./PhysicsWorld";
import type { Hud } from "../ui/Hud";

const FIXED_STEP = 1 / 30;
const GRAVITY = 22;
const WALK_SPEED = 6;
const SPRINT_SPEED = 8.6;
const JUMP_SPEED = 7.4;
const EYE_HEIGHT = 0.68;
const PLAYER_RADIUS = 0.35;
const PLAYER_HALF_HEIGHT = 0.55;
const RESPAWN_POSITION = new THREE.Vector3(0, 0.98, 15);

interface DynamicProp {
  mesh: THREE.Mesh;
  body: RAPIER.RigidBody;
}

export class Game {
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly input: InputController;
  private readonly dynamicProps: DynamicProp[] = [];
  private readonly weapon: THREE.Group;
  private readonly weaponBase = new THREE.Vector3(0.32, -0.36, -0.74);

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

  constructor(private readonly hud: Hud) {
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
    this.camera.position.copy(RESPAWN_POSITION);
    this.camera.rotation.order = "YXZ";
    this.scene.add(this.camera);

    this.scene.background = new THREE.Color(0x0a0f15);
    this.scene.fog = new THREE.Fog(0x0a0f15, 34, 105);

    this.weapon = this.buildWeaponViewModel();
    this.camera.add(this.weapon);

    this.input = new InputController(canvas, (locked) => {
      if (locked) {
        this.hud.setPlaying();
      } else if (this.ready) {
        this.hud.setPaused();
      }
    });

    this.hud.onPlayRequest(() => this.input.requestPointerLock());
    window.addEventListener("resize", this.handleResize);
  }

  async start(): Promise<void> {
    this.physics = await PhysicsWorld.create();
    this.buildArena();
    this.createPlayer();
    this.ready = true;
    this.hud.setReady();

    this.lastFrameMs = performance.now();
    this.frameHandle = requestAnimationFrame(this.animate);
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    cancelAnimationFrame(this.frameHandle);
    window.removeEventListener("resize", this.handleResize);
    this.input.dispose();
    this.physics?.dispose();
    this.renderer.dispose();
  }

  private buildArena(): void {
    if (!this.physics) {
      return;
    }

    const floorMaterial = new THREE.MeshStandardMaterial({
      color: 0x28323d,
      roughness: 0.92,
      metalness: 0.08,
    });
    const floor = new THREE.Mesh(new THREE.BoxGeometry(80, 0.5, 80), floorMaterial);
    floor.position.set(0, -0.25, 0);
    floor.receiveShadow = true;
    this.scene.add(floor);
    this.physics.addStaticBox(80, 0.5, 80, 0, -0.25, 0);

    const grid = new THREE.GridHelper(80, 80, 0x5b7186, 0x2b3947);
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

    this.addDynamicCrate(-5, -6, 1.7);
    this.addDynamicCrate(5, -9, 1.7);
    this.addDynamicCrate(-12, 1, 1.5);
    this.addDynamicCrate(12, 2, 1.5);
    this.addDynamicCrate(1, -13, 1.6);
    this.addDynamicCrate(-18, -13, 1.4);
    this.addDynamicCrate(18, -14, 1.4);
    this.addDynamicCrate(7, 20, 1.5);
    this.addDynamicCrate(-7, 23, 1.3);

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
    if (!this.physics) {
      return;
    }
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
    mesh.position.set(x, height / 2, z);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    this.scene.add(mesh);
    this.physics.addStaticBox(width, height, depth, x, height / 2, z);
  }

  private addCover(
    x: number,
    z: number,
    width: number,
    depth: number,
    height: number,
    material: THREE.Material,
  ): void {
    if (!this.physics) {
      return;
    }
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
    mesh.position.set(x, height / 2, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    this.physics.addStaticBox(width, height, depth, x, height / 2, z);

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
    if (!this.physics) {
      return;
    }
    const width = 1.7;
    const height = 7;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, width), material);
    mesh.position.set(x, height / 2, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    this.physics.addStaticBox(width, height, width, x, height / 2, z);
  }

  private addDynamicCrate(x: number, z: number, size: number): void {
    if (!this.physics) {
      return;
    }

    const geometry = new THREE.BoxGeometry(size, size, size);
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

    const { body } = this.physics.addDynamicBox(size, x, size / 2 + 3, z);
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
    controller.setMaxSlopeClimbAngle(THREE.MathUtils.degToRad(46));
    controller.setMinSlopeSlideAngle(THREE.MathUtils.degToRad(32));
    controller.setApplyImpulsesToDynamicBodies(true);
    controller.setCharacterMass(76);

    this.playerBody = body;
    this.playerCollider = collider;
    this.characterController = controller;
    this.updateCameraPosition();
  }

  private updatePlayer(dt: number): void {
    if (!this.physics || !this.playerBody || !this.playerCollider || !this.characterController) {
      return;
    }

    const movementInput = this.input.getMovement();
    const jumpRequested = this.input.consumeJump();
    let forward = movementInput.forward;
    let right = movementInput.right;

    if (!this.input.isLocked) {
      forward = 0;
      right = 0;
    }

    const sin = Math.sin(this.input.yaw);
    const cos = Math.cos(this.input.yaw);
    const wishX = -sin * forward + cos * right;
    const wishZ = -cos * forward - sin * right;
    const wishLength = Math.hypot(wishX, wishZ);
    const speed = movementInput.sprint ? SPRINT_SPEED : WALK_SPEED;

    let moveX = 0;
    let moveZ = 0;
    if (wishLength > 0.001) {
      moveX = (wishX / wishLength) * speed * dt;
      moveZ = (wishZ / wishLength) * speed * dt;
    }

    if (this.grounded) {
      this.verticalVelocity = -1.5;
      if (this.input.isLocked && jumpRequested) {
        this.verticalVelocity = JUMP_SPEED;
        this.grounded = false;
      }
    } else {
      this.verticalVelocity -= GRAVITY * dt;
    }

    const desiredMovement = {
      x: moveX,
      y: this.verticalVelocity * dt,
      z: moveZ,
    };

    this.characterController.computeColliderMovement(
      this.playerCollider,
      desiredMovement,
    );
    const corrected = this.characterController.computedMovement();
    this.grounded = this.characterController.computedGrounded();

    if (this.grounded && this.verticalVelocity < 0) {
      this.verticalVelocity = 0;
    }

    const current = this.playerBody.translation();
    this.playerBody.setNextKinematicTranslation({
      x: current.x + corrected.x,
      y: current.y + corrected.y,
      z: current.z + corrected.z,
    });

    const moving = wishLength > 0.001 && this.grounded;
    if (moving) {
      this.weaponTime += dt * (movementInput.sprint ? 13 : 9);
    }

    if (wishLength > 0 || !this.grounded) {
      const bobAmount = this.grounded ? Math.min(1, wishLength) : 0.35;
      this.weapon.position.x =
        this.weaponBase.x + Math.sin(this.weaponTime * 0.5) * 0.012 * bobAmount;
      this.weapon.position.y =
        this.weaponBase.y + Math.abs(Math.cos(this.weaponTime)) * 0.012 * bobAmount;
    } else {
      this.weapon.position.lerp(this.weaponBase, Math.min(1, dt * 8));
    }

    if (current.y < -8) {
      this.respawn();
    }
  }

  private respawn(): void {
    if (!this.playerBody) {
      return;
    }
    this.playerBody.setTranslation(
      {
        x: RESPAWN_POSITION.x,
        y: RESPAWN_POSITION.y,
        z: RESPAWN_POSITION.z,
      },
      true,
    );
    this.verticalVelocity = 0;
    this.grounded = false;
    this.updateCameraPosition();
  }

  private updateCameraPosition(): void {
    if (!this.playerBody) {
      return;
    }
    const position = this.playerBody.translation();
    this.camera.position.set(position.x, position.y + EYE_HEIGHT, position.z);
    this.camera.rotation.set(this.input.pitch, this.input.yaw, 0, "YXZ");
  }

  private syncDynamicProps(): void {
    for (const { mesh, body } of this.dynamicProps) {
      const position = body.translation();
      const rotation = body.rotation();
      mesh.position.set(position.x, position.y, position.z);
      mesh.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
    }
  }

  private tick(dt: number): void {
    if (!this.physics) {
      return;
    }

    this.updatePlayer(dt);
    this.physics.step();
    this.updateCameraPosition();
    this.syncDynamicProps();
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
      this.tick(FIXED_STEP);
      this.accumulator -= FIXED_STEP;
    }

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
