import fs from "fs";
import path from "path";
import crypto from "crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

// Users + shares registry live in a JSON config on disk (gitignored).
// On the Pi this directory is a mounted volume, so it persists across restarts.
const DATA_DIR = process.env.PIVAULT_DATA_DIR || path.resolve("data");
const CONFIG_PATH = path.join(DATA_DIR, "config.json");

export type Permission = "read" | "write";

export interface ShareAccessEntry {
  userId: string;
  permission: Permission;
}

export interface Share {
  id: string;
  name: string;
  hostPath: string; // absolute path on disk, always inside ADMIN_BROWSE_ROOT
  access: ShareAccessEntry[]; // per-user permission; a user not listed here has no access at all. Admins always have full access regardless.
}

export interface User {
  id: string;
  username: string;
  passwordHash: string;
  isAdmin: boolean;
  createdAt: string;
}

/** User shape safe to send to the client — never includes passwordHash. */
export interface PublicUser {
  id: string;
  username: string;
  isAdmin: boolean;
  createdAt: string;
}

function toPublic(u: User): PublicUser {
  return { id: u.id, username: u.username, isAdmin: u.isAdmin, createdAt: u.createdAt };
}

interface Config {
  jwtSecret: string;
  users: User[];
  shares: Share[];
  trustedHosts: string[]; // Host header allowlist (e.g. "100.64.0.1:4001", "pi5:4001")
}

function normalizeHost(h: string): string {
  return (h || "").trim().toLowerCase();
}

let cache: Config | null = null;

/** Upgrade a share from the old { readOnly, allowedUserIds } shape to { access }, if needed. */
function migrateShare(s: any): Share {
  if (Array.isArray(s.access)) return s as Share;
  const access: ShareAccessEntry[] = (s.allowedUserIds ?? []).map((userId: string) => ({
    userId,
    permission: s.readOnly ? "read" : "write",
  }));
  return { id: s.id, name: s.name, hostPath: s.hostPath, access };
}

/** Upgrade an on-disk config from the old single-admin shape, if needed. */
function migrate(raw: any): Config {
  if (Array.isArray(raw.users)) {
    return {
      ...raw,
      shares: (raw.shares ?? []).map(migrateShare),
      trustedHosts: raw.trustedHosts ?? [],
    };
  }
  const legacyAdmin: User = {
    id: crypto.randomUUID(),
    username: raw.username,
    passwordHash: raw.passwordHash,
    isAdmin: true,
    createdAt: raw.createdAt ?? new Date().toISOString(),
  };
  return {
    jwtSecret: raw.jwtSecret,
    users: [legacyAdmin],
    shares: (raw.shares ?? []).map(migrateShare),
    trustedHosts: [],
  };
}

function readConfig(): Config | null {
  if (cache) return cache;
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
    const migrated = migrate(raw);
    cache = migrated;
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(migrated, null, 2)); // persist the migration once
    return cache;
  } catch {
    return null;
  }
}

function writeConfig(cfg: Config): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2));
  cache = cfg;
}

function requireConfig(): Config {
  const cfg = readConfig();
  if (!cfg) throw new Error("not configured");
  return cfg;
}

/** Has the admin account been created yet? */
export function isConfigured(): boolean {
  return readConfig() !== null;
}

/** First-run setup — create the first (admin) account. Fails if already configured. */
export async function setupAdmin(username: string, password: string, host: string): Promise<void> {
  if (isConfigured()) throw new Error("Ο διαχειριστής έχει ήδη ρυθμιστεί.");
  if (!username || username.trim().length < 3)
    throw new Error("Το username χρειάζεται τουλάχιστον 3 χαρακτήρες.");
  if (!password || password.length < 10)
    throw new Error("Ο κωδικός χρειάζεται τουλάχιστον 10 χαρακτήρες.");

  const user: User = {
    id: crypto.randomUUID(),
    username: username.trim(),
    passwordHash: await bcrypt.hash(password, 10),
    isAdmin: true,
    createdAt: new Date().toISOString(),
  };
  const normalizedHost = normalizeHost(host);
  writeConfig({
    jwtSecret: crypto.randomBytes(32).toString("hex"),
    users: [user],
    shares: [],
    trustedHosts: normalizedHost ? [normalizedHost] : [],
  });
}

/** Verify credentials and return a signed JWT (30-day expiry — mobile app, no remember-me UX to reduce). */
export async function login(username: string, password: string): Promise<string> {
  const cfg = requireConfig();
  const user = cfg.users.find((u) => u.username === username);
  if (!user) throw new Error("invalid credentials");
  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) throw new Error("invalid credentials");
  return jwt.sign({ sub: user.id }, cfg.jwtSecret, { expiresIn: "30d" });
}

/** Validate a bearer token and return the authenticated user (fresh from disk, not the token payload). */
export function userFromToken(token: string): PublicUser | null {
  const cfg = readConfig();
  if (!cfg) return null;
  try {
    const payload = jwt.verify(token, cfg.jwtSecret) as { sub: string };
    const user = cfg.users.find((u) => u.id === payload.sub);
    return user ? toPublic(user) : null;
  } catch {
    return null;
  }
}

// --- Users (admin management) ---

export function listUsersPublic(): PublicUser[] {
  return (readConfig()?.users ?? []).map(toPublic);
}

export async function createUser(username: string, password: string, isAdmin: boolean): Promise<PublicUser> {
  const cfg = requireConfig();
  const trimmed = (username || "").trim();
  if (trimmed.length < 3) throw new Error("Το username χρειάζεται τουλάχιστον 3 χαρακτήρες.");
  if (cfg.users.some((u) => u.username === trimmed)) throw new Error("Το username χρησιμοποιείται ήδη.");
  if (!password || password.length < 10) throw new Error("Ο κωδικός χρειάζεται τουλάχιστον 10 χαρακτήρες.");

  const user: User = {
    id: crypto.randomUUID(),
    username: trimmed,
    passwordHash: await bcrypt.hash(password, 10),
    isAdmin: !!isAdmin,
    createdAt: new Date().toISOString(),
  };
  writeConfig({ ...cfg, users: [...cfg.users, user] });
  return toPublic(user);
}

/** Remove a user. Also strips them from every share's access list. Refuses to remove the last admin. */
export function deleteUser(id: string): void {
  const cfg = requireConfig();
  const target = cfg.users.find((u) => u.id === id);
  if (!target) throw new Error("Άγνωστος χρήστης.");
  if (target.isAdmin && cfg.users.filter((u) => u.isAdmin).length <= 1)
    throw new Error("Δεν μπορείς να διαγράψεις τον μοναδικό διαχειριστή.");
  writeConfig({
    ...cfg,
    users: cfg.users.filter((u) => u.id !== id),
    shares: cfg.shares.map((s) => ({ ...s, access: s.access.filter((a) => a.userId !== id) })),
  });
}

/** Grant/revoke admin rights. Refuses to demote the last remaining admin. */
export function setUserAdmin(id: string, isAdmin: boolean): void {
  const cfg = requireConfig();
  const target = cfg.users.find((u) => u.id === id);
  if (!target) throw new Error("Άγνωστος χρήστης.");
  if (target.isAdmin && !isAdmin && cfg.users.filter((u) => u.isAdmin).length <= 1)
    throw new Error("Δεν μπορείς να αφαιρέσεις δικαιώματα από τον μοναδικό διαχειριστή.");
  writeConfig({ ...cfg, users: cfg.users.map((u) => (u.id === id ? { ...u, isAdmin } : u)) });
}

// --- Self-service account settings (the logged-in user's own account) ---

export async function changeOwnPassword(userId: string, current: string, next: string): Promise<void> {
  const cfg = requireConfig();
  const user = cfg.users.find((u) => u.id === userId);
  if (!user) throw new Error("not configured");
  if (!(await bcrypt.compare(current, user.passwordHash))) throw new Error("Λάθος τρέχων κωδικός.");
  if (!next || next.length < 10) throw new Error("Ο νέος κωδικός χρειάζεται τουλάχιστον 10 χαρακτήρες.");
  const passwordHash = await bcrypt.hash(next, 10);
  writeConfig({ ...cfg, users: cfg.users.map((u) => (u.id === userId ? { ...u, passwordHash } : u)) });
}

/** Change your own username — requires your current password as confirmation. */
export async function changeOwnUsername(userId: string, password: string, newUsername: string): Promise<string> {
  const cfg = requireConfig();
  const user = cfg.users.find((u) => u.id === userId);
  if (!user) throw new Error("not configured");
  if (!(await bcrypt.compare(password, user.passwordHash))) throw new Error("Λάθος κωδικός.");
  const trimmed = (newUsername || "").trim();
  if (trimmed.length < 3) throw new Error("Το username χρειάζεται τουλάχιστον 3 χαρακτήρες.");
  if (cfg.users.some((u) => u.id !== userId && u.username === trimmed))
    throw new Error("Το username χρησιμοποιείται ήδη.");
  writeConfig({ ...cfg, users: cfg.users.map((u) => (u.id === userId ? { ...u, username: trimmed } : u)) });
  return trimmed;
}

// --- Trusted hosts (Host header allowlist) ---
// An empty list means "not yet configured" and is treated as open, so an
// upgrade from a config predating this feature never locks the admin out —
// enforcement only kicks in once at least one host has been recorded (which
// happens automatically at setup, and manually afterwards via Settings).

export function isHostTrusted(host: string): boolean {
  const cfg = readConfig();
  if (!cfg) return true; // not configured yet — bootstrap
  if (cfg.trustedHosts.length === 0) return true;
  return cfg.trustedHosts.includes(normalizeHost(host));
}

export function getTrustedHosts(): string[] {
  return readConfig()?.trustedHosts ?? [];
}

export function addTrustedHost(host: string): string[] {
  const cfg = requireConfig();
  const normalized = normalizeHost(host);
  if (!normalized) throw new Error("Μη έγκυρο host.");
  if (cfg.trustedHosts.includes(normalized)) throw new Error("Το host υπάρχει ήδη στη λίστα.");
  const trustedHosts = [...cfg.trustedHosts, normalized];
  writeConfig({ ...cfg, trustedHosts });
  return trustedHosts;
}

/** currentHost is the Host header of the request making this call — refused so the admin can never lock out their own session. */
export function removeTrustedHost(host: string, currentHost: string): string[] {
  const cfg = requireConfig();
  const normalized = normalizeHost(host);
  if (normalized === normalizeHost(currentHost))
    throw new Error("Δεν μπορείς να αφαιρέσεις το host από το οποίο είσαι συνδεδεμένος τώρα.");
  if (cfg.trustedHosts.length <= 1)
    throw new Error("Δεν μπορείς να αφαιρέσεις το μοναδικό trusted host — θα κλειδωθείς έξω.");
  const trustedHosts = cfg.trustedHosts.filter((h) => h !== normalized);
  writeConfig({ ...cfg, trustedHosts });
  return trustedHosts;
}

// --- Shares registry (read/write access for shares.ts) ---

export function getShares(): Share[] {
  return readConfig()?.shares ?? [];
}

export function setShares(shares: Share[]): void {
  const cfg = requireConfig();
  writeConfig({ ...cfg, shares });
}
