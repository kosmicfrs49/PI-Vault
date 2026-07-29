import fs from "fs";
import crypto from "crypto";
import {
  getShares,
  setShares,
  type Share,
  type ShareAccessEntry,
  type Permission,
  type PublicUser,
} from "./auth.js";
import { resolveWithin } from "./files.js";
import { resolveAdminBrowseSafe } from "./adminBrowse.js";

/** The permission a user effectively has on a share, or null if they have none. Admins always have "write". */
export function permissionFor(share: Share, user: PublicUser): Permission | null {
  if (user.isAdmin) return "write";
  return share.access.find((a) => a.userId === user.id)?.permission ?? null;
}

/**
 * Shares visible to a given user. Admins see every share (with its full
 * access list, so they can manage it); everyone else sees only shares
 * they've been explicitly granted, with their own effective permission.
 */
export function listSharesForUser(
  user: PublicUser
): Array<{ id: string; name: string; readOnly: boolean; access?: ShareAccessEntry[] }> {
  const all = getShares();
  if (user.isAdmin) {
    return all.map(({ id, name, access }) => ({ id, name, readOnly: false, access }));
  }
  return all
    .filter((s) => s.access.some((a) => a.userId === user.id))
    .map((s) => ({
      id: s.id,
      name: s.name,
      readOnly: s.access.find((a) => a.userId === user.id)!.permission === "read",
    }));
}

export function getShareById(id: string): Share | undefined {
  return getShares().find((s) => s.id === id);
}

/** Throws unless the user is an admin or has been explicitly granted this share. */
export function assertShareAccess(share: Share, user: PublicUser): void {
  if (permissionFor(share, user) === null) throw new Error("Δεν έχεις πρόσβαση σε αυτό το share.");
}

export function requireWritable(share: Share, user: PublicUser): void {
  if (permissionFor(share, user) !== "write") throw new Error("Δεν έχεις δικαίωμα εγγραφής σε αυτό το share.");
}

/** Create a share pointing at a folder somewhere inside ADMIN_BROWSE_ROOT. No users granted by default. */
export function createShare(name: string, hostPathRel: string): Share {
  if (!name || !name.trim()) throw new Error("Το share χρειάζεται όνομα.");
  const hostPath = resolveAdminBrowseSafe(hostPathRel || "");
  if (!fs.existsSync(hostPath) || !fs.statSync(hostPath).isDirectory())
    throw new Error("Ο φάκελος δεν υπάρχει.");
  if (getShares().some((s) => s.hostPath === hostPath))
    throw new Error("Αυτός ο φάκελος είναι ήδη share.");

  const share: Share = { id: crypto.randomUUID(), name: name.trim(), hostPath, access: [] };
  setShares([...getShares(), share]);
  return share;
}

/** Un-share only — never touches files on disk. */
export function deleteShare(id: string): void {
  const shares = getShares();
  if (!shares.some((s) => s.id === id)) throw new Error("Άγνωστο share.");
  setShares(shares.filter((s) => s.id !== id));
}

/** Set exactly who can access a share and at what permission level. */
export function setShareAccess(id: string, access: ShareAccessEntry[]): Share {
  const shares = getShares();
  const share = shares.find((s) => s.id === id);
  if (!share) throw new Error("Άγνωστο share.");
  const cleaned = access.filter(
    (a) => a && typeof a.userId === "string" && (a.permission === "read" || a.permission === "write")
  );
  const updated: Share = { ...share, access: cleaned };
  setShares(shares.map((s) => (s.id === id ? updated : s)));
  return updated;
}

/** Resolve a client-supplied relative path against a specific share's root. */
export function resolveShareSafe(shareId: string, rel: string): { share: Share; abs: string } {
  const share = getShareById(shareId);
  if (!share) throw new Error("Άγνωστο share.");
  return { share, abs: resolveWithin(share.hostPath, rel) };
}
