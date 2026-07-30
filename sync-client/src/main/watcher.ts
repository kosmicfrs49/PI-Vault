import path from "path";
import chokidar, { type FSWatcher } from "chokidar";
import type { ApiClient } from "./apiClient.js";
import { runSync, type SyncDeps, type SyncResult } from "./syncEngine.js";

export interface SyncLoopOptions {
  /** Periodic full reconciliation interval, in seconds. Default 60, floor 15 — this is the
   *  only way remote-side changes (no push channel) and any missed local fs events get caught. */
  intervalSec?: number;
  deviceTag?: string;
  onSyncStart?: () => void;
  onSyncEnd?: (result: SyncResult) => void;
  onError?: (err: unknown) => void;
}

/** Debounced local watcher + periodic full reconciliation, driving runSync(). */
export class SyncLoop {
  private watcher: FSWatcher | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private periodicTimer: ReturnType<typeof setInterval> | null = null;
  private running = false; // guards against overlapping sync passes
  private paused = false;

  constructor(
    private client: ApiClient,
    private shareId: string,
    private localRoot: string,
    private manifestPath: string,
    private deps: SyncDeps,
    private opts: SyncLoopOptions = {}
  ) {}

  start(): void {
    const intervalMs = Math.max(15, this.opts.intervalSec ?? 60) * 1000;

    this.watcher = chokidar.watch(this.localRoot, {
      ignoreInitial: true,
      ignored: (p: string) => path.basename(p).startsWith(".pivault"),
      awaitWriteFinish: { stabilityThreshold: 800, pollInterval: 100 },
    });
    const trigger = () => this.scheduleDebounced();
    this.watcher.on("add", trigger).on("change", trigger).on("unlink", trigger);
    this.watcher.on("addDir", trigger).on("unlinkDir", trigger);

    this.periodicTimer = setInterval(() => void this.runOnce(), intervalMs);
    void this.runOnce(); // initial sync on start
  }

  private scheduleDebounced(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => void this.runOnce(), 1500);
  }

  /** Force an immediate sync pass, bypassing the debounce/interval (e.g. a "sync now" button). */
  async runOnce(): Promise<void> {
    if (this.paused || this.running) return;
    this.running = true;
    this.opts.onSyncStart?.();
    try {
      const result = await runSync(this.client, this.shareId, this.localRoot, this.manifestPath, this.deps, {
        deviceTag: this.opts.deviceTag,
      });
      this.opts.onSyncEnd?.(result);
    } catch (err) {
      this.opts.onError?.(err);
    } finally {
      this.running = false;
    }
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
    void this.runOnce();
  }

  isPaused(): boolean {
    return this.paused;
  }

  async stop(): Promise<void> {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    if (this.periodicTimer) clearInterval(this.periodicTimer);
    if (this.watcher) await this.watcher.close();
  }
}
