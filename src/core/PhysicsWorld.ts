import RAPIER from "@dimforge/rapier3d";

export class PhysicsWorld {
  private constructor(readonly world: RAPIER.World) {}

  static async create(): Promise<PhysicsWorld> {
    const world = new RAPIER.World({ x: 0, y: -22, z: 0 });
    world.timestep = 1 / 30;
    return new PhysicsWorld(world);
  }

  addStaticBox(
    width: number,
    height: number,
    depth: number,
    x: number,
    y: number,
    z: number,
  ): RAPIER.RigidBody {
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(x, y, z),
    );
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(width / 2, height / 2, depth / 2),
      body,
    );
    return body;
  }

  addDynamicBox(
    size: number,
    x: number,
    y: number,
    z: number,
  ): { body: RAPIER.RigidBody; collider: RAPIER.Collider } {
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(x, y, z)
        .setLinearDamping(0.2)
        .setAngularDamping(0.4),
    );
    const collider = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(size / 2, size / 2, size / 2).setFriction(0.9),
      body,
    );
    return { body, collider };
  }

  step(): void {
    this.world.step();
  }

  dispose(): void {
    this.world.free();
  }
}
