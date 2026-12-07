import type { NetworkStatus } from "../network/NetworkClient";
import type { MatchStateSnapshot, PlayerStateSnapshot } from "../../shared/net/protocol";
import { MAX_HEALTH } from "../../shared/combat";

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
  private readonly matchBanner = element<HTMLDivElement>("match-banner");
  private readonly matchRoom = element<HTMLSpanElement>("match-room");
  private readonly matchRound = element<HTMLSpanElement>("match-round");
  private readonly matchPhase = element<HTMLSpanElement>("match-phase");
  private readonly matchTimer = element<HTMLElement>("match-timer");
  private readonly matchLimit = element<HTMLSpanElement>("match-limit");
  private readonly roundOverOverlay = element<HTMLDivElement>("round-over-overlay");
  private readonly roundOverEyebrow = element<HTMLParagraphElement>("round-over-eyebrow");
  private readonly roundOverWinner = element<HTMLHeadingElement>("round-over-winner");
  private readonly roundOverStandings = element<HTMLDivElement>("round-over-standings");
  private readonly roundOverCountdown = element<HTMLElement>("round-over-countdown");
  private readonly statNet = element<HTMLElement>("stat-net");
  private readonly statPlayers = element<HTMLElement>("stat-players");
  private readonly statKills = element<HTMLElement>("stat-kills");
  private readonly statDeaths = element<HTMLElement>("stat-deaths");
  private readonly healthValue = element<HTMLElement>("health-value");
  private readonly healthFill = element<HTMLElement>("health-fill");
  private readonly vitalsStatus = element<HTMLElement>("vitals-status");
  private readonly hitmarker = element<HTMLDivElement>("hitmarker");
  private readonly damageFlash = element<HTMLDivElement>("damage-flash");
  private readonly scoreboardRows = element<HTMLDivElement>("scoreboard-rows");
  private readonly scoreboardCount = element<HTMLElement>("scoreboard-count");
  private readonly killfeed = element<HTMLDivElement>("killfeed");
  private readonly combatBanner = element<HTMLDivElement>("combat-banner");
  private readonly deathOverlay = element<HTMLDivElement>("death-overlay");
  private readonly deathKiller = element<HTMLElement>("death-killer");
  private readonly deathCountdown = element<HTMLElement>("death-countdown");
  private readonly deathEyebrow = element<HTMLElement>("death-eyebrow");

  private playHandler: (() => void) | null = null;
  private ready = false;
  private hitmarkerTimer = 0;
  private damageTimer = 0;
  private bannerTimer = 0;
  private respawnTimer = 0;
  private respawnDeadline = 0;
  private scoreboardSignature = "";

  constructor() {
    this.deployButton.addEventListener("click", () => {
      if (this.ready) {
        this.playHandler?.();
      }
    });
    this.setHealth(MAX_HEALTH, true);
    this.setScore(0, 0);
  }

  onPlayRequest(handler: () => void): void {
    this.playHandler = handler;
  }

  setReady(): void {
    this.ready = true;
    this.deployButton.disabled = false;
    this.deployLabel.textContent = "CLICK TO DEPLOY";
    this.bootStatus.dataset.state = "ready";
    this.bootMessage.textContent = "RENDERER + RAPIER ONLINE // COMBAT READY";
    this.eyebrow.textContent = "COMBAT BUILD // PHASE 5";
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
    this.bootMessage.textContent = "POINTER LOCK RELEASED // INPUT PAUSED";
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

  setRoomName(name: string): void {
    this.matchRoom.textContent = name;
  }

  setHealth(health: number, alive: boolean): void {
    const clamped = Math.max(0, Math.min(MAX_HEALTH, Math.round(health)));
    this.healthValue.textContent = String(clamped);
    this.healthFill.style.width = `${(clamped / MAX_HEALTH) * 100}%`;
    this.healthFill.dataset.state =
      clamped <= 25 ? "critical" : clamped <= 55 ? "wounded" : "healthy";
    this.vitalsStatus.textContent = alive ? "LIVE" : "DOWN";
    this.vitalsStatus.dataset.state = alive ? "live" : "down";
  }

  setScore(kills: number, deaths: number): void {
    this.statKills.textContent = String(kills);
    this.statDeaths.textContent = String(deaths);
  }

  setScoreboard(players: readonly PlayerStateSnapshot[], localPlayerId: string | null): void {
    const ordered = [...players].sort(
      (left, right) =>
        right.kills - left.kills ||
        left.deaths - right.deaths ||
        left.displayName.localeCompare(right.displayName),
    );
    const signature = ordered
      .map(
        (player) =>
          `${player.id}:${player.displayName}:${player.kills}:${player.deaths}:${player.alive}:${player.health}`,
      )
      .join("|");
    if (signature === this.scoreboardSignature) {
      return;
    }
    this.scoreboardSignature = signature;

    this.scoreboardCount.textContent = `${ordered.length} PLAYER${ordered.length === 1 ? "" : "S"}`;
    this.scoreboardRows.replaceChildren();
    for (const player of ordered) {
      const row = document.createElement("div");
      row.className = "scoreboard-row";
      if (player.id === localPlayerId) {
        row.classList.add("is-self");
      }
      if (!player.alive) {
        row.classList.add("is-dead");
      }

      const name = document.createElement("span");
      name.className = "scoreboard-name";
      name.textContent = player.displayName;

      const score = document.createElement("span");
      score.className = "scoreboard-score";
      score.textContent = `${player.kills} / ${player.deaths}`;

      const health = document.createElement("span");
      health.className = "scoreboard-health";
      health.textContent = player.alive ? String(player.health) : "—";

      row.append(name, score, health);
      this.scoreboardRows.append(row);
    }
  }

  pushKillFeed(killerName: string | null, victimName: string, headshot: boolean): void {
    const item = document.createElement("div");
    item.className = "killfeed-item";

    const killer = document.createElement("span");
    killer.className = "killfeed-killer";
    killer.textContent = killerName ?? "ARENA";

    const weapon = document.createElement("span");
    weapon.className = "killfeed-weapon";
    weapon.textContent = headshot ? "HEADSHOT" : "AR-20";

    const victim = document.createElement("span");
    victim.className = "killfeed-victim";
    victim.textContent = victimName;

    item.append(killer, weapon, victim);
    this.killfeed.prepend(item);
    while (this.killfeed.childElementCount > 4) {
      this.killfeed.lastElementChild?.remove();
    }

    window.setTimeout(() => {
      item.classList.add("is-expiring");
      window.setTimeout(() => item.remove(), 260);
    }, 4200);
  }

  showHitmarker(headshot: boolean): void {
    this.hitmarker.classList.toggle("is-headshot", headshot);
    this.hitmarker.classList.remove("is-visible");
    // Restart the CSS transition even for rapid consecutive hits.
    void this.hitmarker.offsetWidth;
    this.hitmarker.classList.add("is-visible");
    window.clearTimeout(this.hitmarkerTimer);
    this.hitmarkerTimer = window.setTimeout(() => {
      this.hitmarker.classList.remove("is-visible");
    }, 150);
  }

  flashDamage(): void {
    this.damageFlash.classList.add("is-visible");
    window.clearTimeout(this.damageTimer);
    this.damageTimer = window.setTimeout(() => {
      this.damageFlash.classList.remove("is-visible");
    }, 260);
  }

  showKillBanner(victimName: string, headshot: boolean): void {
    this.combatBanner.textContent = `${headshot ? "HEADSHOT // " : "ELIMINATED // "}${victimName}`;
    this.combatBanner.classList.add("is-visible");
    window.clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => {
      this.combatBanner.classList.remove("is-visible");
    }, 1400);
  }

  showDeath(killerName: string | null, respawnInMs: number, headshot: boolean): void {
    this.deathEyebrow.textContent = headshot ? "HEADSHOT // ELIMINATED" : "ELIMINATED";
    this.deathKiller.textContent = killerName ? `BY ${killerName}` : "BY THE ARENA";
    this.respawnDeadline = performance.now() + Math.max(0, respawnInMs);
    this.deathOverlay.hidden = false;
    this.tickRespawn();
    window.clearInterval(this.respawnTimer);
    this.respawnTimer = window.setInterval(() => this.tickRespawn(), 100);
  }

  hideDeath(): void {
    this.deathOverlay.hidden = true;
    window.clearInterval(this.respawnTimer);
    this.respawnTimer = 0;
  }

  setFatal(message: string): void {
    this.ready = false;
    this.deployButton.disabled = true;
    this.deployLabel.textContent = "UNAVAILABLE";
    this.bootStatus.dataset.state = "error";
    this.bootMessage.textContent = message;
    this.eyebrow.textContent = "STARTUP FAILED";
  }

  private tickRespawn(): void {
    const remaining = Math.max(0, this.respawnDeadline - performance.now());
    this.deathCountdown.textContent = (remaining / 1000).toFixed(1);
  }

  setMatchState(
    match: MatchStateSnapshot,
    players: readonly PlayerStateSnapshot[],
    localPlayerId: string | null,
  ): void {
    this.matchBanner.dataset.phase = match.phase;
    this.matchRound.textContent = `R${match.roundNumber}`;
    this.matchPhase.textContent = match.phase.replace("_", " ");
    this.matchLimit.textContent = `FT${match.fragLimit}`;

    const totalSeconds = Math.ceil(match.timeRemainingMs / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    this.matchTimer.textContent = `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;

    if (match.phase === "ROUND_OVER") {
      this.roundOverOverlay.hidden = false;
      this.roundOverEyebrow.textContent = `ROUND ${match.roundNumber} COMPLETE`;
      this.roundOverWinner.innerHTML = match.winnerName
        ? `WINNER: <span>${match.winnerName}</span>`
        : `MATCH <span>DRAW</span>`;
      this.roundOverCountdown.textContent = String(totalSeconds);

      const sorted = [...players].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
      this.roundOverStandings.replaceChildren(
        ...sorted.slice(0, 6).map((p, idx) => {
          const row = document.createElement("div");
          row.className = p.id === localPlayerId ? "round-over-row is-local" : "round-over-row";
          const name = document.createElement("span");
          name.textContent = `#${idx + 1} ${p.displayName}`;
          const kd = document.createElement("strong");
          kd.textContent = `${p.kills}K / ${p.deaths}D`;
          row.append(name, kd);
          return row;
        }),
      );
    } else {
      this.roundOverOverlay.hidden = true;
    }
  }
}
