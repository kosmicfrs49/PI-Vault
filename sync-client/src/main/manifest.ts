import fsp from "fs/promises";
import path from "path";

export interface ManifestEntry {
  path: string;
  type: "file" | "dir";
  size: number;
  mtimeMs: number; // local mtime at last successful sync
  remoteMtimeMs: number; // remote mtime at last successful sync
  hash: string | null; // sha1 of local content at last sync; null for dirs
}

export type Manifest = Map<string, ManifestEntry>;

export async function loadManifest(manifestPath: string): Promise<Manifest> {
  try {
    const raw = JSON.parse(await fsp.readFile(manifestPath, "utf8")) as Record<string, ManifestEntry>;
    return new Map(Object.entries(raw));
  } catch {
    return new Map(); // missing or corrupted — fail safe into "first sync" (merge-only) mode
  }
}

/** Atomic write: temp file + rename, so a crash mid-write never leaves a corrupted manifest. */
export async function saveManifest(manifestPath: string, manifest: Manifest): Promise<void> {
  const obj = Object.fromEntries(manifest);
  const tmp = `${manifestPath}.tmp-${process.pid}`;
  await fsp.mkdir(path.dirname(manifestPath), { recursive: true });
  await fsp.writeFile(tmp, JSON.stringify(obj, null, 2));
  await fsp.rename(tmp, manifestPath);
}
