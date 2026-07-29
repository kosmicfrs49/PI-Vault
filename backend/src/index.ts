import express, { type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import multer from "multer";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import {
  isConfigured,
  setupAdmin,
  login,
  userFromToken,
  isHostTrusted,
  getTrustedHosts,
  addTrustedHost,
  removeTrustedHost,
  listUsersPublic,
  createUser,
  deleteUser,
  setUserAdmin,
  changeOwnPassword,
  changeOwnUsername,
  type PublicUser,
} from "./auth.js";
import { listDir, fileForDownload, mkdir, rename, remove, move } from "./files.js";
import { browseAdminRoot } from "./adminBrowse.js";
import {
  listSharesForUser,
  createShare,
  deleteShare,
  setShareAccess,
  resolveShareSafe,
  assertShareAccess,
  requireWritable,
} from "./shares.js";

interface AuthedRequest extends Request {
  user: PublicUser;
}

const app = express();
const PORT = Number(process.env.PORT) || 4001;
const HOST = process.env.HOST || "127.0.0.1"; // 0.0.0.0 in the container

app.use(cors());
app.use(express.json());

function errorResponse(res: Response, err: unknown, status = 400) {
  res.status(status).json({ error: err instanceof Error ? err.message : String(err) });
}

// --- Trusted host gate: applies to every single request, API and frontend alike ---
// Empty allowlist = not yet configured = open (see auth.ts isHostTrusted).

app.use((req, res, next) => {
  const host = req.headers.host || "";
  if (!isHostTrusted(host)) {
    return res.status(403).json({ error: `Το host "${host}" δεν είναι trusted.` });
  }
  next();
});

// --- Public routes (no auth) ---

app.get("/api/health", (_req, res) => res.json({ ok: true }));

app.get("/api/setup/status", (_req, res) => res.json({ configured: isConfigured() }));

app.post("/api/setup", async (req, res) => {
  try {
    await setupAdmin(req.body?.username, req.body?.password, req.headers.host || "");
    res.json({ ok: true });
  } catch (err) {
    errorResponse(res, err);
  }
});

app.post("/api/login", async (req, res) => {
  try {
    const token = await login(req.body?.username, req.body?.password);
    res.json({ token });
  } catch {
    res.status(401).json({ error: "Λάθος username ή κωδικός." });
  }
});

// --- Auth gate: everything below requires a valid token ---

function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const user = userFromToken(token);
  if (!user) return res.status(401).json({ error: "unauthorized" });
  (req as unknown as AuthedRequest).user = user;
  next();
}
app.use("/api", requireAuth);

function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!(req as unknown as AuthedRequest).user.isAdmin)
    return res.status(403).json({ error: "Απαιτούνται δικαιώματα διαχειριστή." });
  next();
}

// --- Shares (filtered to what the current user can see) ---

app.get("/api/shares", (req, res) => {
  res.json(listSharesForUser((req as unknown as AuthedRequest).user));
});

// --- Settings (self-service, any logged-in user) ---

app.get("/api/settings", (req, res) => {
  const u = (req as unknown as AuthedRequest).user;
  res.json({ username: u.username, isAdmin: u.isAdmin });
});

app.post("/api/settings/password", async (req, res) => {
  try {
    await changeOwnPassword((req as unknown as AuthedRequest).user.id, req.body?.current, req.body?.next);
    res.json({ ok: true });
  } catch (err) {
    errorResponse(res, err);
  }
});

app.post("/api/settings/username", async (req, res) => {
  try {
    const username = await changeOwnUsername(
      (req as unknown as AuthedRequest).user.id,
      req.body?.password,
      req.body?.newUsername
    );
    res.json({ ok: true, username });
  } catch (err) {
    errorResponse(res, err);
  }
});

// --- Admin: trusted hosts ---

app.get("/api/admin/trusted-hosts", requireAdmin, (_req, res) => {
  res.json(getTrustedHosts());
});

app.post("/api/admin/trusted-hosts", requireAdmin, (req, res) => {
  try {
    res.json(addTrustedHost(req.body?.host));
  } catch (err) {
    errorResponse(res, err);
  }
});

app.delete("/api/admin/trusted-hosts/:host", requireAdmin, (req, res) => {
  try {
    res.json(removeTrustedHost(decodeURIComponent(String(req.params.host)), req.headers.host || ""));
  } catch (err) {
    errorResponse(res, err);
  }
});

// --- Admin: users ---

app.get("/api/admin/users", requireAdmin, (_req, res) => {
  res.json(listUsersPublic());
});

app.post("/api/admin/users", requireAdmin, async (req, res) => {
  try {
    const user = await createUser(req.body?.username, req.body?.password, Boolean(req.body?.isAdmin));
    res.json(user);
  } catch (err) {
    errorResponse(res, err);
  }
});

app.delete("/api/admin/users/:id", requireAdmin, (req, res) => {
  try {
    deleteUser(String(req.params.id));
    res.json({ ok: true });
  } catch (err) {
    errorResponse(res, err);
  }
});

app.post("/api/admin/users/:id/admin", requireAdmin, (req, res) => {
  try {
    setUserAdmin(String(req.params.id), Boolean(req.body?.isAdmin));
    res.json({ ok: true });
  } catch (err) {
    errorResponse(res, err);
  }
});

// --- Admin: browse the host filesystem + manage shares ---

app.get("/api/admin/browse", requireAdmin, async (req, res) => {
  try {
    const rel = String(req.query.path || "");
    const dirsOnly = req.query.dirsOnly === "1";
    const entries = await browseAdminRoot(rel);
    res.json({ path: rel, entries: dirsOnly ? entries.filter((e) => e.type === "dir") : entries });
  } catch (err) {
    errorResponse(res, err);
  }
});

app.post("/api/admin/shares", requireAdmin, (req, res) => {
  try {
    const share = createShare(req.body?.name, req.body?.hostPath);
    res.json({ id: share.id, name: share.name, access: share.access });
  } catch (err) {
    errorResponse(res, err);
  }
});

app.delete("/api/admin/shares/:id", requireAdmin, (req, res) => {
  try {
    deleteShare(String(req.params.id));
    res.json({ ok: true });
  } catch (err) {
    errorResponse(res, err);
  }
});

app.post("/api/admin/shares/:id/access", requireAdmin, (req, res) => {
  try {
    const access = Array.isArray(req.body?.access) ? req.body.access : [];
    const share = setShareAccess(String(req.params.id), access);
    res.json({ id: share.id, access: share.access });
  } catch (err) {
    errorResponse(res, err);
  }
});

// --- Per-share file operations ---

app.get("/api/shares/:shareId/files", async (req, res) => {
  try {
    const rel = String(req.query.path || "");
    const { share } = resolveShareSafe(req.params.shareId, rel);
    assertShareAccess(share, (req as unknown as AuthedRequest).user);
    res.json({ path: rel, entries: await listDir(share.hostPath, rel) });
  } catch (err) {
    errorResponse(res, err);
  }
});

app.get("/api/shares/:shareId/files/download", (req, res) => {
  try {
    const rel = String(req.query.path || "");
    const { share } = resolveShareSafe(req.params.shareId, rel);
    assertShareAccess(share, (req as unknown as AuthedRequest).user);
    const { abs, name } = fileForDownload(share.hostPath, rel);
    res.download(abs, name);
  } catch (err) {
    errorResponse(res, err);
  }
});

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, _file, cb) => {
      try {
        const { share, abs } = resolveShareSafe(String(req.params.shareId), String(req.query.path || ""));
        assertShareAccess(share, (req as unknown as AuthedRequest).user);
        requireWritable(share, (req as unknown as AuthedRequest).user);
        cb(null, abs);
      } catch (err) {
        cb(err as Error, "");
      }
    },
    filename: (_req, file, cb) => cb(null, file.originalname.replace(/[/\\]/g, "_")),
  }),
});
app.post("/api/shares/:shareId/files/upload", upload.single("file"), (_req, res) => {
  res.json({ ok: true });
});

app.post("/api/shares/:shareId/files/mkdir", async (req, res) => {
  try {
    const { share } = resolveShareSafe(req.params.shareId, req.body?.path || "");
    assertShareAccess(share, (req as unknown as AuthedRequest).user);
    requireWritable(share, (req as unknown as AuthedRequest).user);
    await mkdir(share.hostPath, req.body?.path || "", req.body?.name);
    res.json({ ok: true });
  } catch (err) {
    errorResponse(res, err);
  }
});

app.post("/api/shares/:shareId/files/rename", async (req, res) => {
  try {
    const { share } = resolveShareSafe(req.params.shareId, req.body?.path || "");
    assertShareAccess(share, (req as unknown as AuthedRequest).user);
    requireWritable(share, (req as unknown as AuthedRequest).user);
    await rename(share.hostPath, req.body?.path, req.body?.newName);
    res.json({ ok: true });
  } catch (err) {
    errorResponse(res, err);
  }
});

app.post("/api/shares/:shareId/files/move", async (req, res) => {
  try {
    const { share } = resolveShareSafe(req.params.shareId, req.body?.srcPath || "");
    assertShareAccess(share, (req as unknown as AuthedRequest).user);
    requireWritable(share, (req as unknown as AuthedRequest).user);
    await move(share.hostPath, req.body?.srcPath, req.body?.destPath);
    res.json({ ok: true });
  } catch (err) {
    errorResponse(res, err);
  }
});

app.delete("/api/shares/:shareId/files", async (req, res) => {
  try {
    const rel = String(req.query.path || "");
    const { share } = resolveShareSafe(req.params.shareId, rel);
    assertShareAccess(share, (req as unknown as AuthedRequest).user);
    requireWritable(share, (req as unknown as AuthedRequest).user);
    await remove(share.hostPath, rel);
    res.json({ ok: true });
  } catch (err) {
    errorResponse(res, err);
  }
});

// --- Serve the built frontend (production) ---
// In dev the frontend runs on Vite (:5174); in the container we copy the Vite
// build here and Express serves it as static files + SPA fallback.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = process.env.PUBLIC_DIR || path.resolve(__dirname, "../public");
if (fs.existsSync(PUBLIC_DIR)) {
  app.use(express.static(PUBLIC_DIR));
  app.get("*", (req, res, next) => {
    if (req.path.startsWith("/api")) return next();
    res.sendFile(path.join(PUBLIC_DIR, "index.html"));
  });
  console.log(`pivault serving frontend from ${PUBLIC_DIR}`);
}

app.listen(PORT, HOST, () => {
  console.log(`pivault backend listening on http://${HOST}:${PORT}`);
});
