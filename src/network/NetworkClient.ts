import {
  PROTOCOL_VERSION,
  type ClientMessage,
  type InputCommand,
  type InputMessage,
  type DamageMessage,
  type DeathMessage,
  type MatchStateSnapshot,
  type PlayerStateSnapshot,
  type RespawnMessage,
  type ServerMessage,
  type ShootMessage,
  type ShotFiredMessage,
  type SnapshotMessage,
  type WelcomeMessage,
} from "../../shared/net/protocol";

export type NetworkStatus = "connecting" | "online" | "offline";

export interface WelcomeInfo {
  playerId: string;
  displayName: string;
  roomId: string;
  roomName: string;
  serverTickRate: number;
  serverTime: number;
  tick: number;
  players: PlayerStateSnapshot[];
  match: MatchStateSnapshot;
}

export interface NetworkClientOptions {
  onStatus: (status: NetworkStatus, rttMs: number | null) => void;
  onLatency?: (rttMs: number) => void;
}

export interface GameplayHandlers {
  onWelcome?: (info: WelcomeInfo) => void;
  onSnapshot?: (snapshot: SnapshotMessage) => void;
  onPlayerJoined?: (player: PlayerStateSnapshot) => void;
  onPlayerLeft?: (playerId: string) => void;
  onShotFired?: (event: ShotFiredMessage) => void;
  onDamage?: (event: DamageMessage) => void;
  onDeath?: (event: DeathMessage) => void;
  onRespawn?: (event: RespawnMessage) => void;
}

export class NetworkClient {
  private readonly url: string;
  private socket: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private reconnectAttempts = 0;
  private rttMs: number | null = null;
  private disposed = false;
  private localPlayerId: string | null = null;
  private requestedRoomId: string | null = null;
  private latestSnapshot: SnapshotMessage | null = null;
  private handlers: GameplayHandlers = {};

  constructor(private readonly options: NetworkClientOptions) {
    const configuredUrl = import.meta.env.VITE_WS_URL as string | undefined;
    if (configuredUrl) {
      this.url = configuredUrl;
    } else {
      const scheme = window.location.protocol === "https:" ? "wss" : "ws";
      this.url = `${scheme}://${window.location.host}/ws`;
    }
  }

  get playerId(): string | null {
    return this.localPlayerId;
  }

  get roomId(): string | null {
    return this.requestedRoomId;
  }

  /**
   * Join a room. The socket may already be connected (the client opens one
   * eagerly at startup) but no player is created until `hello` names a room.
   */
  joinRoom(roomId?: string): void {
    this.requestedRoomId = roomId ?? null;
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.sendHello();
      return;
    }
    if (!this.socket) {
      this.connect();
    }
  }

  get snapshot(): SnapshotMessage | null {
    return this.latestSnapshot;
  }

  get isOnline(): boolean {
    return this.socket?.readyState === WebSocket.OPEN;
  }

  get latencyMs(): number | null {
    return this.rttMs;
  }

  /** Register gameplay callbacks once the Game instance exists. */
  setGameplayHandlers(handlers: GameplayHandlers): void {
    this.handlers = handlers;
  }

  connect(): void {
    if (this.disposed || this.socket !== null) {
      return;
    }

    this.emitStatus("connecting");
    const socket = new WebSocket(this.url);
    this.socket = socket;

    socket.addEventListener("open", this.handleOpen);
    socket.addEventListener("message", this.handleMessage);
    socket.addEventListener("close", this.handleClose);
    socket.addEventListener("error", this.handleError);
  }

  /** Send one sequenced fixed-step command to the authoritative server. */
  sendInput(input: InputCommand): void {
    this.send({ type: "input", ...input });
  }

  /** Send a hitscan shot for authoritative validation. */
  sendShoot(shoot: Omit<ShootMessage, "type">): void {
    this.send({ type: "shoot", ...shoot });
  }

  dispose(): void {
    this.disposed = true;
    this.clearReconnectTimer();
    this.stopPing();

    if (this.socket) {
      this.socket.removeEventListener("open", this.handleOpen);
      this.socket.removeEventListener("message", this.handleMessage);
      this.socket.removeEventListener("close", this.handleClose);
      this.socket.removeEventListener("error", this.handleError);
      this.socket.close(1000, "client disposed");
      this.socket = null;
    }
  }

  private handleOpen = (): void => {
    this.reconnectAttempts = 0;
    this.emitStatus("online");
    if (this.requestedRoomId) {
      this.sendHello();
    }
    this.startPing();
  };

  private sendHello(): void {
    this.send({
      type: "hello",
      protocolVersion: PROTOCOL_VERSION,
      roomId: this.requestedRoomId ?? undefined,
    });
  }

  private handleMessage = (event: MessageEvent<string>): void => {
    let message: ServerMessage;
    try {
      message = JSON.parse(event.data) as ServerMessage;
    } catch {
      console.warn("[net] Ignoring malformed server message");
      return;
    }

    switch (message.type) {
      case "welcome": {
        this.localPlayerId = message.playerId;
        console.info(
          `[net] connected as ${message.playerId} (${message.serverTickRate} Hz server)`,
        );
        this.handlers.onWelcome?.(this.toWelcomeInfo(message));
        break;
      }
      case "snapshot":
        this.latestSnapshot = message;
        this.handlers.onSnapshot?.(message);
        break;
      case "playerJoined":
        this.handlers.onPlayerJoined?.(message.player);
        break;
      case "playerLeft":
        this.handlers.onPlayerLeft?.(message.playerId);
        break;
      case "shotFired":
        this.handlers.onShotFired?.(message);
        break;
      case "damage":
        this.handlers.onDamage?.(message);
        break;
      case "death":
        this.handlers.onDeath?.(message);
        break;
      case "respawn":
        this.handlers.onRespawn?.(message);
        break;
      case "pong": {
        const rtt = Math.max(0, Date.now() - message.sentAt);
        this.rttMs = rtt;
        this.emitStatus("online");
        this.options.onLatency?.(rtt);
        break;
      }
      case "error":
        console.error(`[net] ${message.code}: ${message.message}`);
        break;
      default:
        break;
    }
  };

  private toWelcomeInfo(message: WelcomeMessage): WelcomeInfo {
    return {
      playerId: message.playerId,
      displayName: message.displayName,
      roomId: message.roomId,
      roomName: message.roomName,
      serverTickRate: message.serverTickRate,
      serverTime: message.serverTime,
      tick: message.tick,
      players: message.players,
      match: message.match,
    };
  }

  private handleClose = (): void => {
    this.stopPing();
    this.socket = null;
    this.rttMs = null;
    this.localPlayerId = null;
    this.latestSnapshot = null;
    this.emitStatus("offline");
    this.scheduleReconnect();
  };

  private handleError = (): void => {
    // The close event follows and owns reconnection.
    console.warn("[net] WebSocket transport error");
  };

  private startPing(): void {
    this.stopPing();
    this.sendPing();
    this.pingTimer = window.setInterval(() => this.sendPing(), 3000);
  }

  private stopPing(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private sendPing(): void {
    this.send({ type: "ping", sentAt: Date.now() });
  }

  private send(message: ClientMessage | InputMessage): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
    }
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.reconnectTimer !== null) {
      return;
    }

    const delay = Math.min(800 * 2 ** this.reconnectAttempts, 8000);
    this.reconnectAttempts += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private emitStatus(status: NetworkStatus): void {
    this.options.onStatus(status, this.rttMs);
  }
}
