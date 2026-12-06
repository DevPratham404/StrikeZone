import {
  PROTOCOL_VERSION,
  type ClientMessage,
  type ServerMessage,
} from "../../shared/net/protocol";

export type NetworkStatus = "connecting" | "online" | "offline";

export interface NetworkClientOptions {
  onStatus: (status: NetworkStatus, rttMs: number | null) => void;
  onLatency?: (rttMs: number) => void;
}

export class NetworkClient {
  private readonly url: string;
  private socket: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private reconnectAttempts = 0;
  private rttMs: number | null = null;
  private disposed = false;

  constructor(private readonly options: NetworkClientOptions) {
    const configuredUrl = import.meta.env.VITE_WS_URL as string | undefined;
    if (configuredUrl) {
      this.url = configuredUrl;
    } else {
      const scheme = window.location.protocol === "https:" ? "wss" : "ws";
      this.url = `${scheme}://${window.location.host}/ws`;
    }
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
    this.send({
      type: "hello",
      protocolVersion: PROTOCOL_VERSION,
    });
    this.startPing();
  };

  private handleMessage = (event: MessageEvent<string>): void => {
    let message: ServerMessage;
    try {
      message = JSON.parse(event.data) as ServerMessage;
    } catch {
      console.warn("[net] Ignoring malformed server message");
      return;
    }

    switch (message.type) {
      case "welcome":
        console.info(
          `[net] connected as ${message.playerId} (${message.serverTickRate} Hz server)`,
        );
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
      case "tick":
        break;
      default:
        break;
    }
  };

  private handleClose = (): void => {
    this.stopPing();
    this.socket = null;
    this.rttMs = null;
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

  private send(message: ClientMessage): void {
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
