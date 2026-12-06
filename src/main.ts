import "./styles.css";
import { Game } from "./core/Game";
import { NetworkClient } from "./network/NetworkClient";
import { Hud } from "./ui/Hud";

const hud = new Hud();
const network = new NetworkClient({
  onStatus: (status, rttMs) => hud.setNetworkStatus(status, rttMs),
});

network.connect();

let game: Game | null = null;

async function bootstrap(): Promise<void> {
  try {
    game = new Game(hud, network);
    await game.start();
  } catch (error) {
    console.error("[strikezone] Startup failed", error);
    const message = error instanceof Error ? error.message : "Unknown startup error";
    hud.setFatal(`STARTUP FAILED // ${message}`);
  }
}

void bootstrap();

window.addEventListener("beforeunload", () => {
  network.dispose();
  game?.dispose();
});
