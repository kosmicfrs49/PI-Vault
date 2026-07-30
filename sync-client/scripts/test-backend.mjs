// Spins up a throwaway Pi Vault backend on port 4099 with a fresh admin, two shares
// (ShareA/ShareB) and a seeded file, purely for the verify-* scripts. Everything lives in
// temp dirs — it never touches the real deployment or the user's data.
import { spawn } from "child_process";
import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import os from "os";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(__dirname, "../../backend");

const PORT = Number(process.env.PIVAULT_TEST_PORT || 4099);
const BASE = `http://127.0.0.1:${PORT}`;
const USERNAME = "admintest";
const PASSWORD = "testpass1234";

async function waitForHealth(timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${BASE}/api/setup/status`);
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error("test backend did not become healthy in time");
}

async function post(pathname, body, token) {
  const r = await fetch(`${BASE}${pathname}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`POST ${pathname} -> ${r.status} ${text}`);
  return text ? JSON.parse(text) : {};
}

export async function startTestBackend() {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), "pivault-test-data-"));
  const shareRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "pivault-test-root-"));

  // Share names and seed files the verify scripts expect, each backed by its own directory.
  // verify-multipair asserts an exact share count, so PkgTest is opt-in via PIVAULT_TEST_PKGSHARE.
  const seeds = { ShareA: "a.txt", ShareB: "b.txt" };
  if (process.env.PIVAULT_TEST_PKGSHARE === "1") seeds.PkgTest = "test.txt";
  for (const [name, file] of Object.entries(seeds)) {
    await fsp.mkdir(path.join(shareRoot, name), { recursive: true });
    await fsp.writeFile(path.join(shareRoot, name, file), `seed for ${name}\n`);
  }

  const proc = spawn("npx", ["tsx", "src/index.ts"], {
    cwd: backendDir,
    shell: true,
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: "127.0.0.1",
      PIVAULT_DATA_DIR: dataDir,
      ADMIN_BROWSE_ROOT: shareRoot,
    },
    stdio: "ignore",
  });

  await waitForHealth();

  await post("/api/setup", { username: USERNAME, password: PASSWORD });
  const { token } = await post("/api/login", { username: USERNAME, password: PASSWORD });
  for (const name of Object.keys(seeds)) {
    await post("/api/admin/shares", { name, hostPath: name }, token);
  }

  return {
    baseUrl: BASE,
    username: USERNAME,
    password: PASSWORD,
    token,
    shareRoot,
    async stop() {
      proc.kill();
      await fsp.rm(dataDir, { recursive: true, force: true }).catch(() => {});
      await fsp.rm(shareRoot, { recursive: true, force: true }).catch(() => {});
    },
  };
}

// Run directly to keep a backend alive for manual/one-off verify runs.
if (process.argv[1] && fs.existsSync(process.argv[1]) && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const backend = await startTestBackend();
  console.log(`test backend ready at ${backend.baseUrl} (share root: ${backend.shareRoot})`);
  process.on("SIGINT", async () => {
    await backend.stop();
    process.exit(0);
  });
}
