// Verifies the per-share sync-interval picker: the choice made before adding a pair is the one
// persisted, changing it on a live pair rewrites the config, and the pair keeps syncing after
// the change (i.e. the loop was restarted cleanly rather than left dead).
import { _electron as electron } from "playwright";
import electronPath from "electron";
import fs from "fs/promises";
import path from "path";
import os from "os";

const BASE_URL = process.env.PIVAULT_TEST_BASE || "http://127.0.0.1:4099";
const USERNAME = process.env.PIVAULT_TEST_USERNAME || "admintest";
const PASSWORD = process.env.PIVAULT_TEST_PASSWORD || "testpass1234";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean) {
  if (cond) {
    passed++;
    console.log(`  OK   ${name}`);
  } else {
    failed++;
    console.log(`  FAIL ${name}`);
  }
}

async function readPairs(userDataDir: string): Promise<Array<{ shareName: string; syncIntervalSec: number }>> {
  const raw = await fs.readFile(path.join(userDataDir, "config.json"), "utf8");
  return JSON.parse(raw).pairs;
}

/** Polls until the predicate holds, so we assert on settled state rather than a fixed sleep. */
async function until(predicate: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

async function main() {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "pivault-int-"));
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), "pivault-int-userdata-"));

  const appEntry = path.join(process.cwd(), "out", "main", "index.cjs");
  const launchEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) launchEnv[k] = v;
  delete launchEnv.ELECTRON_RUN_AS_NODE;

  const app = await electron.launch({
    executablePath: electronPath as unknown as string,
    args: [appEntry, `--user-data-dir=${userDataDir}`],
    env: launchEnv,
  });
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }) as any;
  }, folder);

  const win = await app.firstWindow();
  await win.waitForSelector("text=Server URL", { timeout: 20000 });
  await win.fill('input[placeholder="http://100.x.x.x:4001"]', BASE_URL);
  await win.locator('label:has-text("Username") input').fill(USERNAME);
  await win.locator('label:has-text("Κωδικός") input').fill(PASSWORD);
  await win.click('button:has-text("Σύνδεση")');
  await win.waitForSelector("text=ShareA", { timeout: 15000 });

  const row = win.locator('.share-row:has-text("ShareA")');
  check("interval picker is offered before a pair exists", (await row.locator("select").count()) === 1);

  // --- The pre-add choice must be the interval the pair is created with ---
  await row.locator("select").selectOption("300");
  await row.locator('button:has-text("Προσθήκη sync")').click();
  await row.locator('button:has-text("Αφαίρεση")').waitFor({ timeout: 15000 });

  const afterAdd = await readPairs(userDataDir);
  check("pre-add interval choice is what gets persisted (300s)", afterAdd[0]?.syncIntervalSec === 300);
  check("live row reflects the stored interval", (await row.locator("select").inputValue()) === "300");

  // --- Changing it on a live pair must rewrite the config ---
  await row.locator("select").selectOption("30");
  const rewritten = await until(async () => (await readPairs(userDataDir))[0]?.syncIntervalSec === 30, 15000);
  check("changing the interval on a live pair rewrites the config (30s)", rewritten);

  // --- ...and the pair must still be syncing afterwards (loop restarted, not killed) ---
  const marker = `interval-restart-${Date.now()}.txt`;
  await fs.writeFile(path.join(folder, marker), "loop still alive");
  const uploaded = await until(async () => {
    const r = await fetch(`${BASE_URL}/api/shares`, { headers: { Authorization: `Bearer ${await tokenFor()}` } });
    const shares = (await r.json()) as Array<{ id: string; name: string }>;
    const shareA = shares.find((s) => s.name === "ShareA")!;
    const l = await fetch(`${BASE_URL}/api/shares/${shareA.id}/files?path=`, {
      headers: { Authorization: `Bearer ${await tokenFor()}` },
    });
    const listing = (await l.json()) as { entries?: Array<{ name: string }> };
    return listing.entries?.some((e) => e.name === marker) ?? false;
  }, 45000);
  check("pair keeps syncing after the interval change", uploaded);

  // --- The change must survive a restart ---
  await app.close();
  const app2 = await electron.launch({
    executablePath: electronPath as unknown as string,
    args: [appEntry, `--user-data-dir=${userDataDir}`],
    env: launchEnv,
  });
  const win2 = await app2.firstWindow();
  await win2.waitForSelector("text=ShareA", { timeout: 20000 });
  const row2 = win2.locator('.share-row:has-text("ShareA")');
  check("interval survives an app restart", (await row2.locator("select").inputValue()) === "30");
  await app2.close();

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

let cachedToken: string | null = null;
async function tokenFor(): Promise<string> {
  if (cachedToken) return cachedToken;
  const r = await fetch(`${BASE_URL}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: USERNAME, password: PASSWORD }),
  });
  cachedToken = ((await r.json()) as { token: string }).token;
  return cachedToken;
}

main().catch((e) => {
  console.error("VERIFY SCRIPT CRASHED:", e);
  process.exit(1);
});
