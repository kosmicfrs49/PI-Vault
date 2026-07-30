import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import os from "os";
import { ApiClient } from "./apiClient.js";
import { walkLocal, type LocalNode } from "./localWalk.js";
import { loadManifest, saveManifest, type Manifest, type ManifestEntry } from "./manifest.js";
import { hashFile } from "./hash.js";
import type { RemoteNode } from "../shared/types.js";

export interface SyncDeps {
  /** Move a local file/folder out of the way instead of permanently deleting it (Recycle Bin in the real app). */
  trashLocal: (absPath: string) => Promise<void>;
}

export interface SyncResult {
  log: string[];
  conflicts: string[];
}

export interface SyncOptions {
  deviceTag?: string;
  skip?: (relPath: string) => boolean;
}

function toPosix(relPath: string): string {
  return relPath.split(path.sep).join("/");
}

function localAbs(root: string, relPath: string): string {
  return path.join(root, ...relPath.split("/"));
}

function conflictPathFor(relPath: string, deviceTag: string): string {
  const dir = path.posix.dirname(relPath);
  const name = path.posix.basename(relPath);
  const ext = path.extname(name);
  const base = ext ? name.slice(0, -ext.length) : name;
  const date = new Date().toISOString().slice(0, 10);
  const newName = `${base} (conflict ${date} ${deviceTag})${ext}`;
  return dir === "." ? newName : `${dir}/${newName}`;
}

function dirOf(relPath: string): string {
  const d = path.posix.dirname(relPath);
  return d === "." ? "" : d;
}

export async function runSync(
  client: ApiClient,
  shareId: string,
  localRoot: string,
  manifestPath: string,
  deps: SyncDeps,
  opts: SyncOptions = {}
): Promise<SyncResult> {
  const deviceTag = opts.deviceTag ?? os.hostname();
  const skip = opts.skip ?? ((p: string) => p.startsWith(".pivault"));

  await fsp.mkdir(localRoot, { recursive: true });

  const manifest = await loadManifest(manifestPath);
  const firstSync = manifest.size === 0;

  const localState = await walkLocal(localRoot, skip);
  const remoteState = await client.walkTree(shareId);

  const result: SyncResult = { log: [], conflicts: [] };
  const touchedForManifest = new Set<string>(); // paths whose manifest entry should be refreshed from a final re-walk
  const droppedFromManifest = new Set<string>(); // paths to remove from the manifest outright

  // --- Pass 1: files ---
  const allFilePaths = new Set<string>();
  for (const [p, n] of localState) if (n.type === "file") allFilePaths.add(p);
  for (const [p, n] of remoteState) if (n.type === "file") allFilePaths.add(p);
  for (const [p, e] of manifest) if (e.type === "file") allFilePaths.add(p);

  async function downloadToTemp(relPath: string): Promise<{ tempPath: string; hash: string }> {
    const tempPath = localAbs(localRoot, relPath) + `.pivault-conflict-tmp-${process.pid}`;
    await client.download(shareId, relPath, tempPath);
    const hash = await hashFile(tempPath);
    return { tempPath, hash };
  }

  async function resolveConflict(relPath: string, localAlreadyHashed?: string): Promise<void> {
    const abs = localAbs(localRoot, relPath);
    const { tempPath, hash: remoteHash } = await downloadToTemp(relPath);
    const localHash = localAlreadyHashed ?? (fs.existsSync(abs) ? await hashFile(abs) : null);

    if (localHash !== null && localHash === remoteHash) {
      // Converged to the same content — no real conflict, just adopt the remote copy as canonical.
      await fsp.rm(tempPath, { force: true });
      touchedForManifest.add(relPath);
      result.log.push(`same content, no conflict: ${relPath}`);
      return;
    }

    if (localHash !== null) {
      const conflictRel = conflictPathFor(relPath, deviceTag);
      await fsp.mkdir(path.dirname(localAbs(localRoot, conflictRel)), { recursive: true });
      await fsp.rename(abs, localAbs(localRoot, conflictRel));
      await fsp.rename(tempPath, abs);
      await client.upload(shareId, dirOf(conflictRel), localAbs(localRoot, conflictRel));
      touchedForManifest.add(relPath);
      touchedForManifest.add(conflictRel);
      result.conflicts.push(relPath);
      result.log.push(`CONFLICT kept both: ${relPath} -> ${conflictRel}`);
    } else {
      // Local vanished between the walk and now — just take the remote copy.
      await fsp.mkdir(path.dirname(abs), { recursive: true });
      await fsp.rename(tempPath, abs);
      touchedForManifest.add(relPath);
    }
  }

  for (const relPath of allFilePaths) {
    const l = localState.get(relPath);
    const r = remoteState.get(relPath) as RemoteNode | undefined;
    const m = manifest.get(relPath);
    const localExists = !!l;
    const remoteExists = !!r;
    const wasKnown = !!m && !firstSync;

    if (!localExists && !remoteExists) {
      droppedFromManifest.add(relPath);
      continue;
    }

    const abs = localAbs(localRoot, relPath);

    if (!wasKnown) {
      // Never synced before (or first-sync merge-only mode): create-only, never delete/overwrite.
      if (localExists && !remoteExists) {
        await client.upload(shareId, dirOf(relPath), abs);
        touchedForManifest.add(relPath);
        result.log.push(`upload (new local): ${relPath}`);
      } else if (!localExists && remoteExists) {
        await client.download(shareId, relPath, abs);
        touchedForManifest.add(relPath);
        result.log.push(`download (new remote): ${relPath}`);
      } else {
        await resolveConflict(relPath);
      }
      continue;
    }

    // Previously synced — full three-way diff.
    let localChanged = false;
    if (!localExists) {
      localChanged = true; // "deleted" — handled by existence branches below
    } else if (l!.size !== m!.size || l!.mtimeMs !== m!.mtimeMs) {
      const h = await hashFile(abs);
      localChanged = h !== m!.hash;
    }
    const remoteChanged = !remoteExists || r!.size !== m!.size || r!.mtimeMs !== m!.remoteMtimeMs;

    if (!localExists && !remoteExists) {
      droppedFromManifest.add(relPath);
    } else if (!localExists && remoteExists) {
      if (remoteChanged) {
        await client.download(shareId, relPath, abs);
        touchedForManifest.add(relPath);
        result.log.push(`download (remote changed after local delete): ${relPath}`);
      } else {
        await client.remove(shareId, relPath);
        droppedFromManifest.add(relPath);
        result.log.push(`delete remote (local deleted): ${relPath}`);
      }
    } else if (localExists && !remoteExists) {
      if (localChanged) {
        await client.upload(shareId, dirOf(relPath), abs);
        touchedForManifest.add(relPath);
        result.log.push(`upload (local changed after remote delete): ${relPath}`);
      } else {
        await deps.trashLocal(abs);
        droppedFromManifest.add(relPath);
        result.log.push(`trash local (remote deleted): ${relPath}`);
      }
    } else if (!localChanged && !remoteChanged) {
      // no-op
    } else if (localChanged && !remoteChanged) {
      await client.upload(shareId, dirOf(relPath), abs);
      touchedForManifest.add(relPath);
      result.log.push(`upload: ${relPath}`);
    } else if (!localChanged && remoteChanged) {
      await client.download(shareId, relPath, abs);
      touchedForManifest.add(relPath);
      result.log.push(`download: ${relPath}`);
    } else {
      await resolveConflict(relPath);
    }
  }

  // --- Pass 2: directories (existence/emptiness bookkeeping only) ---
  const allDirPaths = new Set<string>();
  for (const [p, n] of localState) if (n.type === "dir") allDirPaths.add(p);
  for (const [p, n] of remoteState) if (n.type === "dir") allDirPaths.add(p);
  for (const [p, e] of manifest) if (e.type === "dir") allDirPaths.add(p);
  const sortedDirs = [...allDirPaths].sort((a, b) => a.split("/").length - b.split("/").length);

  // Re-walk once, cheaply, to know what's actually left after the file pass.
  const localAfterFiles = await walkLocal(localRoot, skip);

  function hasSurvivingChildren(root: Set<string> | Map<string, unknown>, dirPath: string): boolean {
    const prefix = dirPath + "/";
    for (const p of root instanceof Map ? root.keys() : root) {
      if (p !== dirPath && p.startsWith(prefix) && !droppedFromManifest.has(p)) return true;
    }
    return false;
  }

  for (const relPath of sortedDirs) {
    if (droppedFromManifest.has(relPath)) continue;
    const l = localAfterFiles.get(relPath);
    const r = remoteState.get(relPath);
    const m = manifest.get(relPath);
    const localExists = !!l;
    const remoteExists = !!r;
    const wasKnown = !!m && !firstSync;
    const abs = localAbs(localRoot, relPath);

    if (localExists && remoteExists) {
      touchedForManifest.add(relPath);
      continue;
    }
    if (!localExists && !remoteExists) {
      droppedFromManifest.add(relPath);
      continue;
    }
    if (!wasKnown) {
      // New directory on one side only — create it on the other.
      if (localExists && !remoteExists) {
        await client.ensureRemoteDir(shareId, relPath); // idempotent — Pass 1 may have already created it while uploading a file inside
        result.log.push(`mkdir remote: ${relPath}`);
      } else {
        await fsp.mkdir(abs, { recursive: true });
        result.log.push(`mkdir local: ${relPath}`);
      }
      touchedForManifest.add(relPath);
      continue;
    }
    // Known directory, missing on one side — only propagate the deletion if it's now empty
    // on the surviving side (files that needed preserving were already kept by Pass 1).
    const survivingRoot = localExists ? localAfterFiles : remoteState;
    if (hasSurvivingChildren(survivingRoot, relPath)) {
      touchedForManifest.add(relPath); // keep it — something under it still needs a home
      continue;
    }
    if (localExists) {
      await deps.trashLocal(abs);
      result.log.push(`trash local dir (now empty, remote deleted): ${relPath}`);
    } else {
      await client.remove(shareId, relPath);
      result.log.push(`delete remote dir (now empty, local deleted): ${relPath}`);
    }
    droppedFromManifest.add(relPath);
  }

  // --- Final re-walk: build the authoritative manifest from what actually exists now ---
  const finalLocal = await walkLocal(localRoot, skip);
  const finalRemote = await client.walkTree(shareId);
  const newManifest: Manifest = new Map(manifest);
  for (const p of droppedFromManifest) newManifest.delete(p);

  for (const relPath of touchedForManifest) {
    const l = finalLocal.get(relPath);
    const r = finalRemote.get(relPath);
    if (!l || !r) continue; // only record paths that ended up present on both sides
    const entry: ManifestEntry = {
      path: relPath,
      type: l.type,
      size: l.size,
      mtimeMs: l.mtimeMs,
      remoteMtimeMs: r.mtimeMs,
      hash: l.type === "file" ? await hashFile(localAbs(localRoot, relPath)) : null,
    };
    newManifest.set(relPath, entry);
  }

  await saveManifest(manifestPath, newManifest);
  return result;
}
