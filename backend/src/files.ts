import fs from "fs";
import fsp from "fs/promises";
import path from "path";

export interface FileEntry {
  name: string;
  type: "dir" | "file";
  size: number;
  mtimeMs: number;
}

/**
 * Resolve a client-supplied relative path against a given root and guarantee
 * it stays inside it (blocks ../ traversal, absolute paths, etc.). Every file
 * op below takes an explicit root so the same logic serves multiple shares
 * (each with its own root) plus the admin filesystem browser.
 */
export function resolveWithin(root: string, rel: string): string {
  const cleaned = (rel || "").replace(/^[/\\]+/, "");
  const resolved = path.resolve(root, cleaned);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error("Μη επιτρεπτή διαδρομή.");
  }
  return resolved;
}

export async function listDir(root: string, rel: string): Promise<FileEntry[]> {
  const dir = resolveWithin(root, rel);
  const dirents = await fsp.readdir(dir, { withFileTypes: true });
  const entries = await Promise.all(
    dirents.map(async (d) => {
      const full = path.join(dir, d.name);
      let size = 0;
      let mtimeMs = 0;
      try {
        const st = await fsp.stat(full);
        size = st.size;
        mtimeMs = st.mtimeMs;
      } catch {
        // broken symlink / permission — show with zeros
      }
      return {
        name: d.name,
        type: d.isDirectory() ? ("dir" as const) : ("file" as const),
        size,
        mtimeMs,
      };
    })
  );
  // Folders first, then alphabetical.
  return entries.sort((a, b) => {
    if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

/** Absolute path of a file for download (throws if it's a directory). */
export function fileForDownload(root: string, rel: string): { abs: string; name: string } {
  const abs = resolveWithin(root, rel);
  if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory())
    throw new Error("Το αρχείο δεν βρέθηκε.");
  return { abs, name: path.basename(abs) };
}

export async function mkdir(root: string, rel: string, name: string): Promise<void> {
  if (!name || /[/\\]/.test(name)) throw new Error("Μη έγκυρο όνομα φακέλου.");
  const target = resolveWithin(root, path.join(rel || "", name));
  await fsp.mkdir(target, { recursive: false });
}

export async function remove(root: string, rel: string): Promise<void> {
  const target = resolveWithin(root, rel);
  if (target === path.resolve(root)) throw new Error("Δεν μπορείς να σβήσεις το root.");
  await fsp.rm(target, { recursive: true, force: true });
}

export async function rename(root: string, rel: string, newName: string): Promise<void> {
  if (!newName || /[/\\]/.test(newName)) throw new Error("Μη έγκυρο όνομα.");
  const src = resolveWithin(root, rel);
  const dst = resolveWithin(root, path.join(path.dirname(rel), newName));
  await fsp.rename(src, dst);
}

/** Move (cut-paste) within the same root. destRel is the full new relative path, including filename. */
export async function move(root: string, srcRel: string, destRel: string): Promise<void> {
  const src = resolveWithin(root, srcRel);
  const dst = resolveWithin(root, destRel);
  if (src === path.resolve(root)) throw new Error("Δεν μπορείς να μετακινήσεις το root.");
  await fsp.rename(src, dst);
}
