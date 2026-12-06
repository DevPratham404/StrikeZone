const MOUSE_SENSITIVITY = 0.0022;

export class InputController {
  private readonly keys = new Set<string>();
  private readonly look = { yaw: 0, pitch: 0 };
  private jumpQueued = false;
  private locked = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly onLockChange: (locked: boolean) => void,
  ) {
    document.addEventListener("pointerlockchange", this.handlePointerLockChange);
    document.addEventListener("mousemove", this.handleMouseMove);
    window.addEventListener("keydown", this.handleKeyDown);
    window.addEventListener("keyup", this.handleKeyUp);
    window.addEventListener("blur", this.clearKeys);
  }

  get isLocked(): boolean {
    return this.locked;
  }

  get yaw(): number {
    return this.look.yaw;
  }

  get pitch(): number {
    return this.look.pitch;
  }

  requestPointerLock(): void {
    if (document.pointerLockElement === this.canvas) {
      return;
    }

    try {
      const result = this.canvas.requestPointerLock();
      if (result instanceof Promise) {
        result.catch((error: unknown) => {
          console.error("[input] Pointer lock failed", error);
        });
      }
    } catch (error) {
      console.error("[input] Pointer lock failed", error);
    }
  }

  consumeJump(): boolean {
    const jump = this.jumpQueued;
    this.jumpQueued = false;
    return jump;
  }

  getMovement(): { forward: number; right: number; sprint: boolean } {
    const forward =
      (this.keys.has("KeyW") || this.keys.has("ArrowUp") ? 1 : 0) -
      (this.keys.has("KeyS") || this.keys.has("ArrowDown") ? 1 : 0);
    const right =
      (this.keys.has("KeyD") || this.keys.has("ArrowRight") ? 1 : 0) -
      (this.keys.has("KeyA") || this.keys.has("ArrowLeft") ? 1 : 0);

    return {
      forward,
      right,
      sprint: this.keys.has("ShiftLeft") || this.keys.has("ShiftRight"),
    };
  }

  dispose(): void {
    document.removeEventListener("pointerlockchange", this.handlePointerLockChange);
    document.removeEventListener("mousemove", this.handleMouseMove);
    window.removeEventListener("keydown", this.handleKeyDown);
    window.removeEventListener("keyup", this.handleKeyUp);
    window.removeEventListener("blur", this.clearKeys);
  }

  private handlePointerLockChange = (): void => {
    this.locked = document.pointerLockElement === this.canvas;
    if (!this.locked) {
      this.clearKeys();
    }
    this.onLockChange(this.locked);
  };

  private handleMouseMove = (event: MouseEvent): void => {
    if (!this.locked) {
      return;
    }

    this.look.yaw -= event.movementX * MOUSE_SENSITIVITY;
    this.look.pitch -= event.movementY * MOUSE_SENSITIVITY;
    this.look.pitch = Math.max(-Math.PI / 2 + 0.08, Math.min(Math.PI / 2 - 0.08, this.look.pitch));
  };

  private handleKeyDown = (event: KeyboardEvent): void => {
    if (event.code === "Space" && !event.repeat) {
      this.jumpQueued = true;
    }
    if (event.code.startsWith("Arrow")) {
      event.preventDefault();
    }
    this.keys.add(event.code);
  };

  private handleKeyUp = (event: KeyboardEvent): void => {
    this.keys.delete(event.code);
  };

  private clearKeys = (): void => {
    this.keys.clear();
    this.jumpQueued = false;
  };
}
