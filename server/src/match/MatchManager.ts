import type { MatchPhase, MatchStateSnapshot } from "../../../shared/net/protocol";

export interface MatchPlayerInfo {
  id: string;
  displayName: string;
  kills: number;
  deaths: number;
}

export type MatchTransition =
  | { type: "startRound"; roundNumber: number }
  | { type: "endRound"; winnerId: string | null; winnerName: string | null }
  | { type: "resetRound"; roundNumber: number };

export const WARMUP_DURATION_MS = 10_000;
export const ACTIVE_DURATION_MS = 180_000;
export const ROUND_OVER_DURATION_MS = 8_000;
export const DEFAULT_FRAG_LIMIT = 15;

export class MatchManager {
  private phase: MatchPhase = "WARMUP";
  private roundNumber = 1;
  private phaseStartedAt = Date.now();
  private phaseDurationMs = WARMUP_DURATION_MS;
  private winnerId: string | null = null;
  private winnerName: string | null = null;
  private readonly fragLimit: number;

  constructor(fragLimit = DEFAULT_FRAG_LIMIT) {
    this.fragLimit = fragLimit;
  }

  getPhase(): MatchPhase {
    return this.phase;
  }

  getSnapshot(now: number): MatchStateSnapshot {
    const elapsed = Math.max(0, now - this.phaseStartedAt);
    const timeRemainingMs = Math.max(0, this.phaseDurationMs - elapsed);
    return {
      phase: this.phase,
      roundNumber: this.roundNumber,
      timeRemainingMs,
      fragLimit: this.fragLimit,
      winnerId: this.winnerId,
      winnerName: this.winnerName
    };
  }

  update(now: number, players: Iterable<MatchPlayerInfo>): MatchTransition | null {
    const playerList = Array.from(players);

    if (playerList.length === 0) {
      if (this.phase !== "WARMUP") {
        this.phase = "WARMUP";
        this.phaseStartedAt = now;
        this.phaseDurationMs = WARMUP_DURATION_MS;
        this.winnerId = null;
        this.winnerName = null;
      } else {
        // Keep warmup timer fresh while waiting for players.
        this.phaseStartedAt = now;
      }
      return null;
    }

    const elapsed = now - this.phaseStartedAt;

    if (this.phase === "WARMUP") {
      if (elapsed >= this.phaseDurationMs) {
        this.phase = "ACTIVE";
        this.phaseStartedAt = now;
        this.phaseDurationMs = ACTIVE_DURATION_MS;
        this.winnerId = null;
        this.winnerName = null;
        return { type: "startRound", roundNumber: this.roundNumber };
      }
      return null;
    }

    if (this.phase === "ACTIVE") {
      const fragLeader = this.findLeader(playerList);
      const fragLimitReached = fragLeader !== null && fragLeader.kills >= this.fragLimit;

      if (fragLimitReached || elapsed >= this.phaseDurationMs) {
        this.phase = "ROUND_OVER";
        this.phaseStartedAt = now;
        this.phaseDurationMs = ROUND_OVER_DURATION_MS;
        this.winnerId = fragLeader?.id ?? null;
        this.winnerName = fragLeader?.displayName ?? null;
        return {
          type: "endRound",
          winnerId: this.winnerId,
          winnerName: this.winnerName
        };
      }
      return null;
    }

    // ROUND_OVER -> WARMUP for next round
    if (elapsed >= this.phaseDurationMs) {
      this.roundNumber += 1;
      this.phase = "WARMUP";
      this.phaseStartedAt = now;
      this.phaseDurationMs = WARMUP_DURATION_MS;
      this.winnerId = null;
      this.winnerName = null;
      return { type: "resetRound", roundNumber: this.roundNumber };
    }

    return null;
  }

  private findLeader(players: MatchPlayerInfo[]): MatchPlayerInfo | null {
    if (players.length === 0) return null;
    const sorted = [...players].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
    return sorted[0].kills > 0 ? sorted[0] : null;
  }
}
