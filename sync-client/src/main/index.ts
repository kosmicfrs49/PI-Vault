import { app, BrowserWindow, Tray, Menu, dialog, ipcMain, shell, nativeImage } from "electron";
import path from "path";
import crypto from "crypto";
import { fileURLToPath } from "url";
import fsp from "fs/promises";
import { ApiClient } from "./apiClient.js";
import { SyncLoop } from "./watcher.js";
import { loadConfig, saveConfig, loadToken, saveToken, manifestPathFor, clearSession, addPair, removePair, updatePairInterval } from "./config.js";
import type { AppConfig, SyncPairConfig, SyncState, SyncStatusUpdate } from "../shared/types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Only one instance may run: two sync engines on the same manifests would race and could
 *  lose data, and a stale instance holding the exe open makes the installer fail/retry. */
const gotInstanceLock = app.requestSingleInstanceLock();
if (!gotInstanceLock) app.quit();

/** Set only by the launch-at-login entry, so an auto-start boots quietly into the tray while
 *  a launch the user (or the installer) triggered always shows the window. */
const startedHidden = process.argv.includes("--hidden");

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let appQuitting = false;

interface Session {
  client: ApiClient;
  config: AppConfig;
}
let session: Session | null = null;
const loops = new Map<string, SyncLoop>();
const statuses = new Map<string, SyncStatusUpdate>();

function trashLocal(absPath: string): Promise<void> {
  return shell.trashItem(absPath);
}

function aggregateState(): SyncState {
  const states = [...statuses.values()].map((s) => s.state);
  if (states.includes("error")) return "error";
  if (states.includes("syncing")) return "syncing";
  if (states.length > 0 && states.every((s) => s === "paused")) return "paused";
  return "idle";
}

function aggregateLabel(): string {
  const n = session?.config.pairs.length ?? 0;
  if (n === 0) return "Pi Vault Sync — χωρίς sync";
  switch (aggregateState()) {
    case "syncing":
      return `Pi Vault Sync — συγχρονισμός… (${n})`;
    case "paused":
      return `Pi Vault Sync — σε παύση (${n})`;
    case "error":
      return "Pi Vault Sync — σφάλμα σε ένα sync";
    default:
      return `Pi Vault Sync — ενημερωμένο (${n})`;
  }
}

function pushStatuses(): void {
  const pairs = session?.config.pairs ?? [];
  const list = pairs.map((pair) => ({
    pair,
    status: statuses.get(pair.id) ?? { state: "idle" as SyncState },
  }));
  mainWindow?.webContents.send("pairs:statusChanged", list);
  if (tray) {
    tray.setToolTip(aggregateLabel());
    buildTrayMenu();
  }
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 480,
    height: 680,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.on("close", (e) => {
    if (!appQuitting) {
      e.preventDefault();
      win.hide();
    }
  });
  // A Windows shutdown/logoff must not be blocked by the hide-on-close behaviour above,
  // otherwise the process lingers and keeps the exe locked against an installer replacing it.
  win.on("session-end", () => {
    appQuitting = true;
    app.quit();
  });
  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    win.loadFile(path.join(__dirname, "../renderer/index.html"));
  }
  return win;
}

function buildTrayMenu(): void {
  if (!tray) return;
  const hasPairs = (session?.config.pairs.length ?? 0) > 0;
  const menu = Menu.buildFromTemplate([
    { label: aggregateLabel(), enabled: false },
    { type: "separator" },
    { label: "Άνοιγμα", click: () => mainWindow?.show() },
    {
      label: "Παύση όλων",
      enabled: hasPairs,
      click: () => {
        for (const loop of loops.values()) loop.pause();
        for (const [id] of statuses) statuses.set(id, { ...statuses.get(id)!, state: "paused" });
        pushStatuses();
      },
    },
    {
      label: "Συνέχιση όλων",
      enabled: hasPairs,
      click: () => {
        for (const loop of loops.values()) loop.resume();
        pushStatuses();
      },
    },
    { label: "Συγχρονισμός όλων τώρα", enabled: hasPairs, click: () => loops.forEach((l) => void l.runOnce()) },
    { type: "separator" },
    {
      label: "Έξοδος",
      click: () => {
        appQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function createTray(): void {
  const iconPath = path.join(__dirname, "../../assets/tray.png");
  tray = new Tray(nativeImage.createFromPath(iconPath));
  tray.setToolTip(aggregateLabel());
  tray.on("click", () => mainWindow?.show());
  buildTrayMenu();
}

function startPair(pair: SyncPairConfig): void {
  if (!session) return;
  const manifestPath = manifestPathFor(pair.id);
  const loop = new SyncLoop(session.client, pair.shareId, pair.localFolderPath, manifestPath, { trashLocal }, {
    intervalSec: pair.syncIntervalSec,
    onSyncStart: () => {
      statuses.set(pair.id, { ...statuses.get(pair.id), state: "syncing" });
      pushStatuses();
    },
    onSyncEnd: (result) => {
      statuses.set(pair.id, {
        state: "idle",
        lastSyncAt: Date.now(),
        lastLog: result.log,
        conflicts: result.conflicts,
        lastError: undefined,
      });
      pushStatuses();
    },
    onError: (err) => {
      statuses.set(pair.id, {
        ...statuses.get(pair.id),
        state: "error",
        lastError: err instanceof Error ? err.message : String(err),
      });
      pushStatuses();
    },
  });
  loops.set(pair.id, loop);
  statuses.set(pair.id, { state: "idle" });
  loop.start();
}

async function stopPair(pairId: string): Promise<void> {
  await loops.get(pairId)?.stop();
  loops.delete(pairId);
  statuses.delete(pairId);
}

async function stopAllPairs(): Promise<void> {
  await Promise.all([...loops.keys()].map(stopPair));
}

// --- IPC: auth / session ---

ipcMain.handle("auth:getSession", () => (session ? { serverUrl: session.config.serverUrl, username: session.config.username } : null));

ipcMain.handle("auth:login", async (_e, serverUrl: string, username: string, password: string) => {
  try {
    const client = new ApiClient(serverUrl);
    const token = await client.login(username, password);
    const cfg: AppConfig = { serverUrl, username, pairs: [], launchAtLogin: false };
    await saveConfig(cfg);
    saveToken(token);
    session = { client, config: cfg };
    pushStatuses();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});

ipcMain.handle("auth:logout", async () => {
  await stopAllPairs();
  await clearSession();
  session = null;
  mainWindow?.webContents.send("auth:loggedOut");
  buildTrayMenu();
});

// --- IPC: shares / pairs ---

ipcMain.handle("shares:list", async () => {
  if (!session) throw new Error("not logged in");
  return session.client.listShares();
});

ipcMain.handle("pairs:list", () => {
  const pairs = session?.config.pairs ?? [];
  return pairs.map((pair) => ({ pair, status: statuses.get(pair.id) ?? { state: "idle" as SyncState } }));
});

ipcMain.handle(
  "pairs:add",
  async (_e, shareId: string, shareName: string, localFolderPath: string, syncIntervalSec: number) => {
    if (!session) return { ok: false, error: "not logged in" };
    const pair: SyncPairConfig = { id: crypto.randomUUID(), shareId, shareName, localFolderPath, syncIntervalSec };
    session.config = await addPair(session.config, pair);
    startPair(pair);
    pushStatuses();
    return { ok: true };
  }
);

ipcMain.handle("pairs:remove", async (_e, pairId: string) => {
  if (!session) return;
  await stopPair(pairId);
  session.config = await removePair(session.config, pairId);
  pushStatuses();
});

ipcMain.handle("pairs:setInterval", async (_e, pairId: string, syncIntervalSec: number) => {
  if (!session) return;
  session.config = await updatePairInterval(session.config, pairId, syncIntervalSec);
  const pair = session.config.pairs.find((p) => p.id === pairId);
  if (!pair) return;
  const wasPaused = loops.get(pairId)?.isPaused() ?? false;
  await stopPair(pairId);
  startPair(pair);
  if (wasPaused) loops.get(pairId)?.pause();
  pushStatuses();
});

ipcMain.handle("pairs:pause", (_e, pairId: string) => {
  loops.get(pairId)?.pause();
  const s = statuses.get(pairId);
  if (s) statuses.set(pairId, { ...s, state: "paused" });
  pushStatuses();
});
ipcMain.handle("pairs:resume", (_e, pairId: string) => {
  loops.get(pairId)?.resume();
  pushStatuses();
});
ipcMain.handle("pairs:syncNow", (_e, pairId: string) => loops.get(pairId)?.runOnce());

// --- IPC: folder picker, settings ---

ipcMain.handle("setup:pickFolder", async () => {
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, { properties: ["openDirectory", "createDirectory"] });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});

ipcMain.handle("setup:folderInfo", async (_e, folderPath: string) => {
  try {
    const entries = await fsp.readdir(folderPath);
    return { exists: true, empty: entries.length === 0 };
  } catch {
    return { exists: false, empty: true };
  }
});

ipcMain.handle("settings:getLaunchAtLogin", () => app.getLoginItemSettings().openAtLogin);
ipcMain.handle("settings:setLaunchAtLogin", async (_e, enabled: boolean) => {
  app.setLoginItemSettings({ openAtLogin: enabled, args: ["--hidden"] });
  if (session) {
    session.config = { ...session.config, launchAtLogin: enabled };
    await saveConfig(session.config);
  }
});

// --- App lifecycle ---

app.on("second-instance", () => {
  mainWindow?.show();
  mainWindow?.focus();
});

app.whenReady().then(async () => {
  if (!gotInstanceLock) return; // another instance owns the tray icon and the sync loops
  app.setAppUserModelId("site.error405.pivaultsync");

  mainWindow = createWindow();
  createTray();

  const cfg = await loadConfig();
  const token = cfg ? loadToken() : null;
  if (cfg && token) {
    const client = new ApiClient(cfg.serverUrl);
    client.setToken(token);
    session = { client, config: cfg };
    for (const pair of cfg.pairs) startPair(pair);
    pushStatuses();
  }
  // Auto-start at login goes straight to the tray; any other launch shows the window, so
  // starting the app never looks like nothing happened.
  if (!startedHidden) mainWindow.show();
});

app.on("window-all-closed", () => {
  // Tray app — keep running even with the window closed/hidden.
});

app.on("before-quit", () => {
  appQuitting = true;
});
