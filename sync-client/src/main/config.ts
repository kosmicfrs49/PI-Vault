import { app, safeStorage } from "electron";
import fsp from "fs/promises";
import fsSync from "fs";
import path from "path";
import type { AppConfig, SyncPairConfig } from "../shared/types.js";

function configPath(): string {
  return path.join(app.getPath("userData"), "config.json");
}

function tokenPath(): string {
  return path.join(app.getPath("userData"), "credentials.enc");
}

export async function loadConfig(): Promise<AppConfig | null> {
  try {
    return JSON.parse(await fsp.readFile(configPath(), "utf8")) as AppConfig;
  } catch {
    return null;
  }
}

export async function saveConfig(cfg: AppConfig): Promise<void> {
  await fsp.mkdir(path.dirname(configPath()), { recursive: true });
  await fsp.writeFile(configPath(), JSON.stringify(cfg, null, 2));
}

/** The single account session's JWT, OS-account-encrypted via safeStorage (DPAPI on Windows). */
export function loadToken(): string | null {
  try {
    const buf = fsSync.readFileSync(tokenPath());
    return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString("utf8");
  } catch {
    return null;
  }
}

export function saveToken(token: string): void {
  fsSync.mkdirSync(path.dirname(tokenPath()), { recursive: true });
  const data = safeStorage.isEncryptionAvailable()
    ? safeStorage.encryptString(token)
    : Buffer.from(token, "utf8");
  fsSync.writeFileSync(tokenPath(), data);
}

export function manifestPathFor(pairId: string): string {
  return path.join(app.getPath("userData"), `manifest-${pairId}.json`);
}

/** Log out — forgets the session and every pairing entirely. Never touches synced files. */
export async function clearSession(): Promise<void> {
  const cfg = await loadConfig();
  await fsp.rm(configPath(), { force: true });
  await fsp.rm(tokenPath(), { force: true });
  if (cfg) {
    await Promise.all(cfg.pairs.map((p) => fsp.rm(manifestPathFor(p.id), { force: true })));
  }
}

export async function addPair(cfg: AppConfig, pair: SyncPairConfig): Promise<AppConfig> {
  const next = { ...cfg, pairs: [...cfg.pairs, pair] };
  await saveConfig(next);
  return next;
}

/** Remove one pairing only — its manifest is deleted (bookkeeping only), synced files are untouched. */
export async function removePair(cfg: AppConfig, pairId: string): Promise<AppConfig> {
  const next = { ...cfg, pairs: cfg.pairs.filter((p) => p.id !== pairId) };
  await saveConfig(next);
  await fsp.rm(manifestPathFor(pairId), { force: true });
  return next;
}

export async function updatePairInterval(cfg: AppConfig, pairId: string, syncIntervalSec: number): Promise<AppConfig> {
  const next = { ...cfg, pairs: cfg.pairs.map((p) => (p.id === pairId ? { ...p, syncIntervalSec } : p)) };
  await saveConfig(next);
  return next;
}
