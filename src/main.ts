import "./styles.css";
import { AssetManager } from "./core/AssetManager";
import { Game } from "./core/Game";
import { NetworkClient } from "./network/NetworkClient";
import { DownloadLobby } from "./ui/DownloadLobby";
import { Hud } from "./ui/Hud";

const hud = new Hud();
const network = new NetworkClient({
  onStatus: (status, rttMs) => hud.setNetworkStatus(status, rttMs),
});
const assets = new AssetManager();

network.connect();

let game: Game | null = null;

const lobby = new DownloadLobby(assets, {
  onEnter: (roomId) => {
    if (roomId) {
      network.joinRoom(roomId);
    }
    game?.refreshCachedAssets();
  },
});

async function bootstrapGame(): Promise<void> {
  try {
    game = new Game(hud, network, assets);
    await game.start();
  } catch (error) {
    console.error("[strikezone] Startup failed", error);
    const message = error instanceof Error ? error.message : "Unknown startup error";
    hud.setFatal(`STARTUP FAILED // ${message}`);
  }
}

void bootstrapGame();
void lobby.start();

window.addEventListener("beforeunload", () => {
  lobby.dispose();
  void assets.close();
  network.dispose();
  game?.dispose();
});
