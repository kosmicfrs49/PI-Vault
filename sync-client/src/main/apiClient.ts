import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import type { FileEntry, RemoteNode, Share } from "../shared/types.js";

/**
 * Minimal concurrency-limited task runner — a hand-rolled p-limit equivalent. p-limit is
 * ESM-only and its CJS/ESM interop breaks once externalized in the Electron main-process
 * bundle (require() returns the namespace object, not the callable default export), so this
 * avoids that class of bug entirely for what's a very small amount of logic anyway.
 */
function createLimiter(concurrency: number) {
  let active = 0;
  const queue: Array<() => void> = [];
  const runNext = () => {
    if (active >= concurrency || queue.length === 0) return;
    active++;
    queue.shift()!();
  };
  return function limit<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      queue.push(() => {
        fn()
          .then(resolve, reject)
          .finally(() => {
            active--;
            runNext();
          });
      });
      runNext();
    });
  };
}

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

/**
 * Node-side REST client mirroring frontend/src/api.ts's fetch wrapper, but
 * for the Electron main process: uses Node's global fetch/FormData/Blob
 * instead of browser APIs, and reads/writes real files on disk.
 */
export class ApiClient {
  private token: string | null = null;

  constructor(private baseUrl: string) {}

  setToken(token: string | null): void {
    this.token = token;
  }

  private authHeaders(): Record<string, string> {
    return this.token ? { Authorization: `Bearer ${this.token}` } : {};
  }

  private async request<T>(urlPath: string, init?: RequestInit): Promise<T> {
    const r = await fetch(`${this.baseUrl}${urlPath}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...this.authHeaders(), ...(init?.headers || {}) },
    });
    if (!r.ok) {
      const body = await r.json().catch(() => ({}));
      throw new ApiError(body.error || `${r.status}`, r.status);
    }
    return r.json() as Promise<T>;
  }

  async login(username: string, password: string): Promise<string> {
    const { token } = await this.request<{ token: string }>("/api/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    });
    this.token = token;
    return token;
  }

  listShares(): Promise<Share[]> {
    return this.request<Share[]>("/api/shares");
  }

  listDir(shareId: string, relPath: string): Promise<FileEntry[]> {
    return this.request<{ path: string; entries: FileEntry[] }>(
      `/api/shares/${shareId}/files?path=${encodeURIComponent(relPath)}`
    ).then((r) => r.entries);
  }

  /** Recursively walk the whole share (or a subtree) via listDir, concurrency-limited. */
  async walkTree(shareId: string, root = ""): Promise<Map<string, RemoteNode>> {
    const limit = createLimiter(4);
    const out = new Map<string, RemoteNode>();

    const visit = async (relPath: string): Promise<void> => {
      const entries = await this.listDir(shareId, relPath);
      await Promise.all(
        entries.map((e) =>
          limit(async () => {
            const childPath = relPath ? `${relPath}/${e.name}` : e.name;
            out.set(childPath, { path: childPath, type: e.type, size: e.size, mtimeMs: e.mtimeMs });
            if (e.type === "dir") await visit(childPath);
          })
        )
      );
    };

    await visit(root);
    return out;
  }

  async mkdir(shareId: string, dirPath: string, name: string): Promise<void> {
    await this.request(`/api/shares/${shareId}/files/mkdir`, {
      method: "POST",
      body: JSON.stringify({ path: dirPath, name }),
    });
  }

  async rename(shareId: string, dirPath: string, newName: string): Promise<void> {
    await this.request(`/api/shares/${shareId}/files/rename`, {
      method: "POST",
      body: JSON.stringify({ path: dirPath, newName }),
    });
  }

  async move(shareId: string, srcPath: string, destPath: string): Promise<void> {
    await this.request(`/api/shares/${shareId}/files/move`, {
      method: "POST",
      body: JSON.stringify({ srcPath, destPath }),
    });
  }

  async remove(shareId: string, relPath: string): Promise<void> {
    await this.request(`/api/shares/${shareId}/files?path=${encodeURIComponent(relPath)}`, { method: "DELETE" });
  }

  /** Upload a local file to a remote directory (relDirPath), keeping the local basename. */
  /**
   * Ensure a remote directory chain exists (mkdir -p equivalent) — the server's mkdir
   * endpoint only creates one level and errors if it already exists, so walk segment by
   * segment and ignore "already exists" failures.
   */
  async ensureRemoteDir(shareId: string, dirPath: string): Promise<void> {
    if (!dirPath) return;
    const segments = dirPath.split("/").filter(Boolean);
    let current = "";
    for (const seg of segments) {
      const parent = current;
      current = current ? `${current}/${seg}` : seg;
      try {
        await this.mkdir(shareId, parent, seg);
      } catch (e) {
        if (e instanceof ApiError && /EEXIST|already exists/i.test(e.message)) continue;
        throw e;
      }
    }
  }

  async upload(shareId: string, relDirPath: string, localFilePath: string): Promise<void> {
    await this.ensureRemoteDir(shareId, relDirPath);
    const blob = await fs.openAsBlob(localFilePath);
    const form = new FormData();
    form.append("file", blob, path.basename(localFilePath));
    const r = await fetch(
      `${this.baseUrl}/api/shares/${shareId}/files/upload?path=${encodeURIComponent(relDirPath)}`,
      { method: "POST", headers: this.authHeaders(), body: form }
    );
    if (!r.ok) {
      const body = await r.json().catch(() => ({}));
      throw new ApiError(body.error || `${r.status}`, r.status);
    }
  }

  /** Download a remote file to a local path, streaming to a temp file then atomically renaming over the target. */
  async download(shareId: string, relPath: string, localDestPath: string): Promise<void> {
    const r = await fetch(
      `${this.baseUrl}/api/shares/${shareId}/files/download?path=${encodeURIComponent(relPath)}`,
      { headers: this.authHeaders() }
    );
    if (!r.ok || !r.body) throw new ApiError(`download failed: ${r.status}`, r.status);

    const tmpPath = `${localDestPath}.pivault-tmp-${process.pid}`;
    await fsp.mkdir(path.dirname(localDestPath), { recursive: true });
    const dest = fs.createWriteStream(tmpPath);
    const { Readable } = await import("stream");
    await new Promise<void>((resolve, reject) => {
      const nodeStream = Readable.fromWeb(r.body as any);
      nodeStream.pipe(dest);
      nodeStream.on("error", reject);
      dest.on("error", reject);
      dest.on("finish", () => resolve());
    });
    await fsp.rename(tmpPath, localDestPath);
  }
}
