import { contextBridge, ipcRenderer } from "electron";
import type { PairStatus, Share } from "../shared/types.js";

const api = {
  // --- Auth / session ---
  getSession: (): Promise<{ serverUrl: string; username: string } | null> => ipcRenderer.invoke("auth:getSession"),
  login: (serverUrl: string, username: string, password: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke("auth:login", serverUrl, username, password),
  logout: (): Promise<void> => ipcRenderer.invoke("auth:logout"),
  onLoggedOut: (cb: () => void): (() => void) => {
    const listener = () => cb();
    ipcRenderer.on("auth:loggedOut", listener);
    return () => ipcRenderer.removeListener("auth:loggedOut", listener);
  },

  // --- Shares / pairs ---
  listShares: (): Promise<Share[]> => ipcRenderer.invoke("shares:list"),
  listPairs: (): Promise<PairStatus[]> => ipcRenderer.invoke("pairs:list"),
  addPair: (
    shareId: string,
    shareName: string,
    localFolderPath: string,
    syncIntervalSec: number
  ): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke("pairs:add", shareId, shareName, localFolderPath, syncIntervalSec),
  removePair: (pairId: string): Promise<void> => ipcRenderer.invoke("pairs:remove", pairId),
  setPairInterval: (pairId: string, syncIntervalSec: number): Promise<void> =>
    ipcRenderer.invoke("pairs:setInterval", pairId, syncIntervalSec),
  pausePair: (pairId: string): Promise<void> => ipcRenderer.invoke("pairs:pause", pairId),
  resumePair: (pairId: string): Promise<void> => ipcRenderer.invoke("pairs:resume", pairId),
  syncPairNow: (pairId: string): Promise<void> => ipcRenderer.invoke("pairs:syncNow", pairId),
  onPairsChanged: (cb: (pairs: PairStatus[]) => void): (() => void) => {
    const listener = (_e: unknown, pairs: PairStatus[]) => cb(pairs);
    ipcRenderer.on("pairs:statusChanged", listener);
    return () => ipcRenderer.removeListener("pairs:statusChanged", listener);
  },

  // --- Folder picker ---
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke("setup:pickFolder"),
  folderInfo: (folderPath: string): Promise<{ exists: boolean; empty: boolean }> =>
    ipcRenderer.invoke("setup:folderInfo", folderPath),

  // --- Settings ---
  getLaunchAtLogin: (): Promise<boolean> => ipcRenderer.invoke("settings:getLaunchAtLogin"),
  setLaunchAtLogin: (enabled: boolean): Promise<void> => ipcRenderer.invoke("settings:setLaunchAtLogin", enabled),
};

contextBridge.exposeInMainWorld("pivault", api);

export type PivaultApi = typeof api;
