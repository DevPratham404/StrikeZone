import {
  type AssetManifest,
  type AssetManifestEntry,
  type AssetProgressEvent,
  type AssetProgressStatus,
  AssetManager,
} from "../core/AssetManager";
import type { RoomSummary } from "../../shared/net/protocol";

const KIND_LABELS: Record<AssetManifestEntry["kind"], string> = {
  map: "MAP",
  weapon: "WEAPON",
  audio: "AUDIO",
  texture: "TEXTURE",
  other: "PACK",
};

const STATUS_LABELS: Record<AssetProgressStatus, string> = {
  queued: "QUEUED",
  checking: "CHECKING CACHE",
  downloading: "DOWNLOADING",
  verifying: "VERIFYING SHA-256",
  cached: "ON DEVICE",
  ready: "VERIFIED",
  error: "ERROR",
};

interface AssetViewState {
  status: AssetProgressStatus;
  loaded: number;
  total: number;
  error?: string;
}

interface PackCard {
  root: HTMLElement;
  status: HTMLElement;
  bytes: HTMLElement;
  fill: HTMLElement;
  error: HTMLElement;
}

export interface DownloadLobbyOptions {
  onEnter?: (roomId?: string) => void;
}

function roomsUrl(): string {
  const configured = import.meta.env.VITE_WS_URL as string | undefined;
  if (configured) {
    try {
      const url = new URL(configured);
      url.protocol = url.protocol === "wss:" ? "https:" : "http:";
      url.pathname = "/rooms";
      url.search = "";
      return url.toString();
    } catch {
      // Fall through to the same-origin proxy.
    }
  }
  return "/rooms";
}

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) {
    throw new Error(`Missing download lobby element: #${id}`);
  }
  return found as T;
}

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) {
    return "0 B";
  }
  if (value < 1024) {
    return `${Math.round(value)} B`;
  }
  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(1)} KB`;
  }
  if (value < 1024 * 1024 * 1024) {
    return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatRate(bytesPerSecond: number): string {
  return bytesPerSecond > 0 ? `${formatBytes(bytesPerSecond)}/s` : "IDLE";
}

export class DownloadLobby {
  private readonly lobby = element<HTMLDivElement>("download-lobby");
  private readonly buildId = element<HTMLElement>("lobby-build-id");
  private readonly status = element<HTMLElement>("lobby-status");
  private readonly percent = element<HTMLElement>("lobby-percent");
  private readonly barFill = element<HTMLElement>("lobby-bar-fill");
  private readonly bytes = element<HTMLElement>("lobby-bytes");
  private readonly speed = element<HTMLElement>("lobby-speed");
  private readonly cacheState = element<HTMLElement>("lobby-cache-state");
  private readonly enterButton = element<HTMLButtonElement>("lobby-enter");
  private readonly optionalButton = element<HTMLButtonElement>("lobby-optional");
  private readonly retryButton = element<HTMLButtonElement>("lobby-retry");
  private readonly errorText = element<HTMLParagraphElement>("lobby-error");
  private readonly packCount = element<HTMLElement>("lobby-pack-count");
  private readonly packList = element<HTMLDivElement>("lobby-pack-list");
  private readonly roomList = element<HTMLDivElement>("lobby-room-list");
  private readonly roomRefresh = element<HTMLElement>("lobby-room-refresh");

  private manifest: AssetManifest | null = null;
  private readonly states = new Map<string, AssetViewState>();
  private readonly cards = new Map<string, PackCard>();
  private readonly activeKeys = new Set<string>();

  private criticalStarted = false;
  private criticalReady = false;
  private criticalBusy = false;
  private optionalStarted = false;
  private starting = false;
  private lastLoaded = 0;
  private lastSampleAt = 0;
  private transferRate = 0;
  private updateHandle = 0;

  private rooms: RoomSummary[] = [];
  private selectedRoomId: string | null = null;
  private roomsPollTimer: number | null = null;
  private roomsBusy = false;
  private roomsSignature = "";

  constructor(
    private readonly assets: AssetManager,
    private readonly options: DownloadLobbyOptions = {},
  ) {
    this.enterButton.addEventListener("click", this.handleEnter);
    this.optionalButton.addEventListener("click", this.handleOptional);
    this.retryButton.addEventListener("click", this.handleRetry);
    this.applyIdleLabels();
  }

  async start(): Promise<void> {
    if (this.starting || this.criticalStarted) {
      return;
    }
    this.starting = true;
    this.showLobby();
    this.startRoomPolling();

    try {
      const manifest = await this.assets.init();
      this.manifest = manifest;
      this.buildId.textContent = manifest.buildId;
      this.renderManifest(manifest);
      await this.syncCacheStates(manifest.assets);
      this.starting = false;
      this.updateSummary();
      void this.downloadCritical();
    } catch (error) {
      this.starting = false;
      const message = error instanceof Error ? error.message : "Unknown manifest error.";
      console.error("[assets] Lobby manifest failed", error);
      this.showError(`VERSION CHECK FAILED // ${message}`);
      this.status.textContent = "MANIFEST VERIFICATION FAILED";
      this.retryButton.hidden = false;
      this.enterButton.disabled = true;
      this.enterButton.textContent = "ASSETS UNAVAILABLE";
    }
  }

  dispose(): void {
    if (this.updateHandle) {
      cancelAnimationFrame(this.updateHandle);
      this.updateHandle = 0;
    }
    if (this.roomsPollTimer !== null) {
      window.clearInterval(this.roomsPollTimer);
      this.roomsPollTimer = null;
    }
    this.enterButton.removeEventListener("click", this.handleEnter);
    this.optionalButton.removeEventListener("click", this.handleOptional);
    this.retryButton.removeEventListener("click", this.handleRetry);
  }

  // -------------------------------------------------------------------------
  // User actions
  // -------------------------------------------------------------------------

  private handleEnter = (): void => {
    if (!this.criticalReady || !this.selectedRoomId) {
      return;
    }
    this.hideLobby();
    this.options.onEnter?.(this.selectedRoomId);

    // Optional/high-detail packs continue in the background.
    window.setTimeout(() => {
      void this.downloadOptional();
    }, 600);
  };

  private handleOptional = (): void => {
    if (!this.criticalReady) {
      return;
    }
    void this.downloadOptional();
  };

  private handleRetry = (): void => {
    this.errorText.hidden = true;
    this.errorText.textContent = "";
    this.retryButton.hidden = true;

    if (!this.manifest) {
      void this.start();
      return;
    }

    if (!this.criticalReady) {
      void this.downloadCritical();
    } else {
      void this.downloadOptional();
    }
  };

  // -------------------------------------------------------------------------
  // Rooms
  // -------------------------------------------------------------------------

  private startRoomPolling(): void {
    if (this.roomsPollTimer !== null) {
      return;
    }
    void this.refreshRooms();
    this.roomsPollTimer = window.setInterval(() => {
      void this.refreshRooms();
    }, 3000);
  }

  private async refreshRooms(): Promise<void> {
    if (this.roomsBusy) {
      return;
    }
    this.roomsBusy = true;
    try {
      const response = await fetch(roomsUrl(), { cache: "no-store" });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const data = (await response.json()) as { rooms?: RoomSummary[] };
      const rooms = Array.isArray(data.rooms) ? data.rooms : [];
      this.roomRefresh.textContent = "LIVE";
      this.roomRefresh.dataset.state = "live";
      this.applyRooms(rooms);
    } catch (error) {
      console.warn("[lobby] Room listing failed", error);
      this.roomRefresh.textContent = "OFFLINE";
      this.roomRefresh.dataset.state = "offline";
      if (this.rooms.length === 0) {
        this.roomList.replaceChildren();
        const empty = document.createElement("p");
        empty.className = "room-empty";
        empty.textContent = "ROOM LIST UNAVAILABLE — RETRYING";
        this.roomList.append(empty);
      }
    } finally {
      this.roomsBusy = false;
    }
  }

  private applyRooms(rooms: RoomSummary[]): void {
    this.rooms = rooms;

    const selectedStillValid = rooms.some(
      (room) => room.id === this.selectedRoomId && room.players < room.maxPlayers,
    );
    if (!selectedStillValid) {
      const available = rooms.find((room) => room.players < room.maxPlayers);
      this.selectedRoomId = available?.id ?? rooms[0]?.id ?? null;
    }

    const signature = rooms
      .map(
        (room) =>
          `${room.id}:${room.players}:${room.maxPlayers}:${room.phase}:${room.roundNumber}:${Math.ceil(room.timeRemainingMs / 1000)}`,
      )
      .concat(this.selectedRoomId ?? "")
      .join("|");
    if (signature !== this.roomsSignature) {
      this.roomsSignature = signature;
      this.renderRooms(rooms);
    }
    this.updateEnterAvailability();
  }

  private renderRooms(rooms: RoomSummary[]): void {
    this.roomList.replaceChildren();
    if (rooms.length === 0) {
      const empty = document.createElement("p");
      empty.className = "room-empty";
      empty.textContent = "NO ACTIVE ROOMS — WAITING FOR SERVER";
      this.roomList.append(empty);
      return;
    }

    for (const room of rooms) {
      const full = room.players >= room.maxPlayers;
      const selected = room.id === this.selectedRoomId;

      const card = document.createElement("button");
      card.type = "button";
      card.className = "room-card";
      card.dataset.roomId = room.id;
      card.dataset.phase = room.phase;
      card.setAttribute("role", "option");
      card.setAttribute("aria-selected", selected ? "true" : "false");
      card.classList.toggle("is-selected", selected);
      card.disabled = full;

      const name = document.createElement("span");
      name.className = "room-name";
      name.textContent = room.name;

      const meta = document.createElement("span");
      meta.className = "room-meta";
      const totalSeconds = Math.ceil(room.timeRemainingMs / 1000);
      const minutes = Math.floor(totalSeconds / 60);
      const seconds = totalSeconds % 60;
      const clock = `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
      meta.textContent = full
        ? `FULL // ${room.players}/${room.maxPlayers}`
        : `${room.players}/${room.maxPlayers} PLAYERS // ${room.phase.replace("_", " ")} ${clock}`;

      card.append(name, meta);
      card.addEventListener("click", () => {
        if (full) {
          return;
        }
        this.selectedRoomId = room.id;
        this.roomsSignature = "";
        this.applyRooms(this.rooms);
      });
      this.roomList.append(card);
    }
  }

  private updateEnterAvailability(): void {
    if (!this.criticalReady) {
      // The download flow owns the "preparing"/"retry" button states.
      return;
    }
    const selected = this.rooms.find((room) => room.id === this.selectedRoomId);
    const ready = Boolean(selected && selected.players < selected.maxPlayers);
    this.enterButton.disabled = !ready;
    this.enterButton.textContent = ready ? "ENTER ROOM" : "WAITING FOR A ROOM";
  }

  // -------------------------------------------------------------------------
  // Manifest + downloads
  // -------------------------------------------------------------------------

  private renderManifest(manifest: AssetManifest): void {
    this.packList.replaceChildren();
    this.cards.clear();
    this.states.clear();

    for (const asset of manifest.assets) {
      this.states.set(asset.key, {
        status: "queued",
        loaded: 0,
        total: asset.bytes,
      });
      this.packList.append(this.createPackCard(asset));
    }

    this.packCount.textContent = `${manifest.assets.length} PACKS`;
    this.applyIdleLabels();
  }

  private createPackCard(asset: AssetManifestEntry): HTMLElement {
    const card = document.createElement("article");
    card.className = "pack-card";
    card.dataset.status = "queued";
    card.dataset.priority = asset.priority;

    const icon = document.createElement("div");
    icon.className = "pack-icon";
    icon.textContent = KIND_LABELS[asset.kind];

    const body = document.createElement("div");
    body.className = "pack-body";

    const header = document.createElement("div");
    header.className = "pack-header";
    const titleGroup = document.createElement("div");
    const title = document.createElement("h4");
    title.textContent = asset.name;
    const meta = document.createElement("p");
    meta.className = "pack-subtitle";
    meta.textContent = `${asset.priority === "critical" ? "REQUIRED" : "OPTIONAL"} // v${asset.version}`;
    titleGroup.append(title, meta);
    const size = document.createElement("span");
    size.className = "pack-size";
    size.textContent = formatBytes(asset.bytes);
    header.append(titleGroup, size);

    const description = document.createElement("p");
    description.className = "pack-description";
    description.textContent = asset.description ?? asset.url;

    const bar = document.createElement("div");
    bar.className = "pack-bar";
    const fill = document.createElement("span");
    bar.append(fill);

    const footer = document.createElement("div");
    footer.className = "pack-footer";
    const status = document.createElement("span");
    status.className = "pack-status";
    status.textContent = "QUEUED";
    const bytes = document.createElement("span");
    bytes.className = "pack-bytes";
    bytes.textContent = `0 B / ${formatBytes(asset.bytes)}`;
    const hash = document.createElement("span");
    hash.className = "pack-hash";
    hash.textContent = `#${asset.hash.slice(0, 10)}`;
    footer.append(status, bytes, hash);

    const error = document.createElement("p");
    error.className = "pack-error";
    error.hidden = true;

    body.append(header, description, bar, footer, error);
    card.append(icon, body);
    this.cards.set(asset.key, { root: card, status, bytes, fill, error });
    return card;
  }

  private async syncCacheStates(
    assets: readonly AssetManifestEntry[],
  ): Promise<void> {
    await Promise.all(
      assets.map(async (asset) => {
        try {
          if (await this.assets.isCached(asset.key)) {
            this.handleProgress({
              key: asset.key,
              status: "cached",
              loaded: asset.bytes,
              total: asset.bytes,
            });
          }
        } catch {
          // A missing/failed cache probe should not block the lobby.
        }
      }),
    );
    this.scheduleSummary();
  }

  private async downloadCritical(): Promise<void> {
    if (!this.manifest || this.criticalBusy) {
      return;
    }

    const critical = this.manifest.assets.filter(
      (asset) => asset.priority === "critical",
    );
    this.criticalBusy = true;
    this.criticalStarted = true;
    this.errorText.hidden = true;
    this.retryButton.hidden = true;
    this.status.textContent = "CHECKING DEVICE CACHE";
    this.enterButton.disabled = true;
    this.enterButton.textContent = "PREPARING ASSETS";
    this.optionalButton.disabled = true;

    for (const asset of critical) {
      this.activeKeys.add(asset.key);
      if (!this.states.has(asset.key)) {
        this.states.set(asset.key, {
          status: "queued",
          loaded: 0,
          total: asset.bytes,
        });
      }
    }
    this.scheduleSummary();

    const results = await this.assets.ensureAssets(critical, {
      concurrency: 2,
      onProgress: (event) => this.handleProgress(event),
    });

    this.criticalBusy = false;
    this.criticalReady = results.length > 0 && results.every((result) => result.ok);

    if (!this.criticalReady) {
      const failed = results.find((result) => !result.ok);
      this.showError(
        failed
          ? `REQUIRED PACK FAILED // ${failed.asset.name}: ${failed.error ?? "download error"}`
          : "No required asset packs were declared by the server.",
      );
      this.status.textContent = "REQUIRED ASSETS FAILED";
      this.retryButton.hidden = false;
      this.enterButton.disabled = true;
      this.enterButton.textContent = "RETRY REQUIRED";
      this.optionalButton.disabled = true;
    } else {
      this.status.textContent = "CRITICAL PACKS READY";
      this.updateEnterAvailability();
      this.optionalButton.disabled =
        this.optionalStarted ||
        !this.manifest.assets.some((asset) => asset.priority === "optional");
    }
    this.updateSummary();
  }

  private async downloadOptional(): Promise<void> {
    if (!this.manifest || this.optionalStarted) {
      return;
    }
    const optional = this.manifest.assets.filter(
      (asset) => asset.priority === "optional",
    );
    if (optional.length === 0) {
      return;
    }

    this.optionalStarted = true;
    this.optionalButton.disabled = true;
    for (const asset of optional) {
      this.activeKeys.add(asset.key);
      if (!this.states.has(asset.key)) {
        this.states.set(asset.key, {
          status: "queued",
          loaded: 0,
          total: asset.bytes,
        });
      }
    }
    this.scheduleSummary();

    await this.assets.ensureAssets(optional, {
      concurrency: 2,
      onProgress: (event) => this.handleProgress(event),
    });

    this.scheduleSummary();
  }

  private handleProgress(event: AssetProgressEvent): void {
    const current = this.states.get(event.key);
    if (!current) {
      return;
    }

    const next: AssetViewState = {
      status: event.status,
      loaded:
        event.status === "cached" || event.status === "ready"
          ? event.total
          : event.loaded,
      total: event.total || current.total,
      error: event.error,
    };
    this.states.set(event.key, next);
    this.updateCard(event.key, next);
    this.scheduleSummary();
  }

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------

  private updateCard(key: string, state: AssetViewState): void {
    const card = this.cards.get(key);
    if (!card) {
      return;
    }

    const ratio =
      state.total > 0 ? Math.min(1, Math.max(0, state.loaded / state.total)) : 0;
    card.root.dataset.status = state.status;
    card.fill.style.width = `${(ratio * 100).toFixed(1)}%`;
    card.bytes.textContent = `${formatBytes(state.loaded)} / ${formatBytes(state.total)}`;
    card.status.textContent =
      state.status === "downloading"
        ? `STREAMING ${Math.round(ratio * 100)}%`
        : STATUS_LABELS[state.status];

    if (state.error) {
      card.error.hidden = false;
      card.error.textContent = state.error;
    } else {
      card.error.hidden = true;
    }
  }

  private scheduleSummary(): void {
    if (this.updateHandle) {
      return;
    }
    this.updateHandle = requestAnimationFrame(() => {
      this.updateHandle = 0;
      this.updateSummary();
    });
  }

  private updateSummary(): void {
    if (!this.manifest) {
      return;
    }

    const active = this.manifest.assets.filter((asset) =>
      this.activeKeys.has(asset.key),
    );
    let loaded = 0;
    let total = 0;
    let cachedCount = 0;
    let downloading = false;
    let verifying = false;
    let checking = false;
    let failed = false;

    for (const asset of this.manifest.assets) {
      const state = this.states.get(asset.key);
      if (state?.status === "cached" || state?.status === "ready") {
        cachedCount += 1;
      }
    }

    for (const asset of active) {
      const state = this.states.get(asset.key);
      total += asset.bytes;
      loaded += state?.loaded ?? 0;
      if (state?.status === "downloading") downloading = true;
      if (state?.status === "verifying") verifying = true;
      if (state?.status === "checking") checking = true;
      if (state?.status === "error") failed = true;
    }

    const ratio = total > 0 ? Math.min(1, Math.max(0, loaded / total)) : 0;
    const percent = Math.round(ratio * 100);
    this.percent.textContent = `${percent}%`;
    this.barFill.style.width = `${(ratio * 100).toFixed(1)}%`;
    this.bytes.textContent = `${formatBytes(loaded)} / ${formatBytes(total)}`;
    this.cacheState.textContent = `CACHE ${cachedCount}/${this.manifest.assets.length}`;
    this.packCount.textContent = `${cachedCount} / ${this.manifest.assets.length} PACKS CACHED`;

    const sampleAt = performance.now();
    if (this.lastSampleAt > 0) {
      const elapsed = (sampleAt - this.lastSampleAt) / 1000;
      const delta = loaded - this.lastLoaded;
      if (elapsed > 0.2) {
        const instantaneous = delta > 0 ? delta / elapsed : 0;
        this.transferRate = this.transferRate * 0.55 + instantaneous * 0.45;
        this.lastSampleAt = sampleAt;
        this.lastLoaded = loaded;
      }
    } else {
      this.lastSampleAt = sampleAt;
      this.lastLoaded = loaded;
    }

    this.speed.textContent =
      downloading && this.transferRate > 256
        ? formatRate(this.transferRate)
        : downloading
          ? "LINK ACTIVE"
          : "IDLE";

    if (failed) {
      this.status.textContent = "DOWNLOAD ERROR";
    } else if (downloading) {
      this.status.textContent = "STREAMING PACKS";
    } else if (verifying) {
      this.status.textContent = "VERIFYING SHA-256";
    } else if (checking) {
      this.status.textContent = "CHECKING DEVICE CACHE";
    } else if (this.criticalReady) {
      this.status.textContent =
        this.optionalStarted && active.some((asset) => asset.priority === "optional")
          ? "ALL REQUESTED PACKS READY"
          : "CRITICAL PACKS READY";
    }
  }

  private applyIdleLabels(): void {
    this.status.textContent = "CHECKING DEVICE CACHE";
    this.percent.textContent = "0%";
    this.barFill.style.width = "0%";
    this.bytes.textContent = "0 B / 0 B";
    this.speed.textContent = "IDLE";
    this.cacheState.textContent = "CACHE —";
    this.enterButton.disabled = true;
    this.enterButton.textContent = "PREPARING ASSETS";
    this.optionalButton.disabled = true;
    this.retryButton.hidden = true;
    this.errorText.hidden = true;
  }

  private showError(message: string): void {
    this.errorText.textContent = message;
    this.errorText.hidden = false;
  }

  private showLobby(): void {
    this.lobby.classList.remove("is-hidden");
    this.lobby.setAttribute("aria-hidden", "false");
  }

  private hideLobby(): void {
    this.lobby.classList.add("is-hidden");
    this.lobby.setAttribute("aria-hidden", "true");
  }
}
