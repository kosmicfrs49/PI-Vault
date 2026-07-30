import fsp from "fs/promises";
import path from "path";

export interface LocalNode {
  path: string; // POSIX-style, relative to the local root
  type: "dir" | "file";
  size: number;
  mtimeMs: number;
}

/** Recursively walk a local folder. Symlinks are skipped (never followed). */
export async function walkLocal(
  root: string,
  skip: (relPath: string) => boolean = () => false
): Promise<Map<string, LocalNode>> {
  const out = new Map<string, LocalNode>();

  async function visit(dirAbs: string, dirRel: string): Promise<void> {
    let dirents;
    try {
      dirents = await fsp.readdir(dirAbs, { withFileTypes: true });
    } catch {
      return; // directory vanished mid-walk — treat as empty
    }
    for (const d of dirents) {
      if (d.isSymbolicLink()) continue;
      const rel = dirRel ? `${dirRel}/${d.name}` : d.name;
      if (skip(rel)) continue;
      const abs = path.join(dirAbs, d.name);
      if (d.isDirectory()) {
        const st = await fsp.stat(abs).catch(() => null);
        if (!st) continue;
        out.set(rel, { path: rel, type: "dir", size: 0, mtimeMs: st.mtimeMs });
        await visit(abs, rel);
      } else if (d.isFile()) {
        const st = await fsp.stat(abs).catch(() => null);
        if (!st) continue;
        out.set(rel, { path: rel, type: "file", size: st.size, mtimeMs: st.mtimeMs });
      }
    }
  }

  await visit(root, "");
  return out;
}
