import path from "path";
import { listDir, resolveWithin, type FileEntry } from "./files.js";

// The filesystem scope the admin can pick "shares" from — set via
// ADMIN_BROWSE_ROOT (see docker-compose.yml / .env.example) to whatever host
// directory you want browsable, e.g. your home directory.
export const ADMIN_BROWSE_ROOT = path.resolve(
  process.env.ADMIN_BROWSE_ROOT || path.resolve("shared-root")
);

export async function browseAdminRoot(rel: string): Promise<FileEntry[]> {
  return listDir(ADMIN_BROWSE_ROOT, rel);
}

/** Resolve + validate a relative path stays inside ADMIN_BROWSE_ROOT (used when creating a share). */
export function resolveAdminBrowseSafe(rel: string): string {
  return resolveWithin(ADMIN_BROWSE_ROOT, rel);
}
