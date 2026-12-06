import type { NetworkStatus } from "../network/NetworkClient";

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) {
    throw new Error(`Missing required UI element: #${id}`);
  }
  return found as T;
}

export class Hud {
  private readonly app = element<HTMLDivElement>("app");
  private readonly overlay = element<HTMLDivElement>("start-overlay");
  private readonly deployButton = element<HTMLButtonElement>("deploy-button");
  private readonly deployLabel = element<HTMLSpanElement>("deploy-label");
  private readonly bootStatus = element<HTMLDivElement>("boot-status");
  private readonly bootMessage = element<HTMLSpanElement>("boot-message");
  private readonly eyebrow = element<HTMLParagraphElement>("overlay-eyebrow");
  private readonly netPill = element<HTMLDivElement>("net-pill");
  private readonly netLabel = element<HTMLSpanElement>("net-label");
  private readonly netRtt = element<HTMLSpanElement>("net-rtt");
  private readonly statFps = element<HTMLElement>("stat-fps");
  private readonly statPos = element<HTMLElement>("stat-pos");
  private readonly statNet = element<HTMLElement>("stat-net");
  private readonly statPlayers = element<HTMLElement>("stat-players");

  private playHandler: (() => void) | null = null;
  private ready = false;

  constructor() {
    this.deployButton.addEventListener("click", () => {
      if (this.ready) {
        this.playHandler?.();
      }
    });
  }

  onPlayRequest(handler: () => void): void {
    this.playHandler = handler;
  }

  setReady(): void {
    this.ready = true;
    this.deployButton.disabled = false;
    this.deployLabel.textContent = "CLICK TO DEPLOY";
    this.bootStatus.dataset.state = "ready";
    this.bootMessage.textContent = "RENDERER + RAPIER ONLINE // LINK READY";
    this.eyebrow.textContent = "NETWORK BUILD // PHASE 2";
  }

  setPlaying(): void {
    this.app.classList.add("is-playing");
    this.overlay.setAttribute("aria-hidden", "true");
    this.deployButton.blur();
  }

  setPaused(): void {
    if (!this.ready) {
      return;
    }
    this.app.classList.remove("is-playing");
    this.overlay.removeAttribute("aria-hidden");
    this.deployLabel.textContent = "RESUME";
    this.eyebrow.textContent = "PAUSED // CLICK TO RETURN";
    this.bootStatus.dataset.state = "ready";
    this.bootMessage.textContent = "POINTER LOCK RELEASED // SIMULATION PAUSED";
    this.overlay.focus?.();
  }

  setNetworkStatus(status: NetworkStatus, rttMs: number | null): void {
    this.netPill.dataset.state = status;
    this.netLabel.textContent =
      status === "online" ? "ONLINE" : status === "connecting" ? "LINKING" : "OFFLINE";

    if (status === "online" && rttMs !== null) {
      this.netRtt.textContent = `${Math.round(rttMs)}ms`;
      this.statNet.textContent = `${Math.round(rttMs)} ms`;
    } else if (status === "online") {
      this.netRtt.textContent = "—";
      this.statNet.textContent = "SYNC";
    } else {
      this.netRtt.textContent = "";
      this.statNet.textContent = status.toUpperCase();
    }
  }

  setStats(fps: number, x: number, y: number, z: number): void {
    this.statFps.textContent = String(Math.round(fps));
    this.statPos.textContent = `${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)}`;
  }

  setPlayerCount(count: number): void {
    this.statPlayers.textContent = String(count);
  }

  setFatal(message: string): void {
    this.ready = false;
    this.deployButton.disabled = true;
    this.deployLabel.textContent = "UNAVAILABLE";
    this.bootStatus.dataset.state = "error";
    this.bootMessage.textContent = message;
    this.eyebrow.textContent = "STARTUP FAILED";
  }
}
