import { _electron as electron } from "playwright";
import electronPath from "electron";
import fs from "fs/promises";
import fsSync from "fs";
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

async function main() {
  const folderA = await fs.mkdtemp(path.join(os.tmpdir(), "pivault-mp-a-"));
  const folderB = await fs.mkdtemp(path.join(os.tmpdir(), "pivault-mp-b-"));
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), "pivault-mp-userdata-"));

  const appEntry = path.join(process.cwd(), "out", "main", "index.cjs");
  const launchEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) launchEnv[k] = v;
  delete launchEnv.ELECTRON_RUN_AS_NODE;

  const app = await electron.launch({
    executablePath: electronPath as unknown as string,
    args: [appEntry, `--user-data-dir=${userDataDir}`],
    env: launchEnv,
  });

  // Re-stub the native folder-picker dialog before each pick since the two pairs need
  // different folders (native dialogs aren't part of the web content Playwright can drive).
  async function stubFolder(folder: string) {
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }) as any;
    }, folder);
  }

  const win = await app.firstWindow();
  await win.waitForSelector("text=Server URL", { timeout: 15000 });
  await win.fill('input[placeholder="http://100.x.x.x:4001"]', BASE_URL);
  await win.locator('label:has-text("Username") input').fill(USERNAME);
  await win.locator('label:has-text("Κωδικός") input').fill(PASSWORD);
  await win.click('button:has-text("Σύνδεση")');

  await win.waitForSelector("text=ShareA", { timeout: 10000 });
  check("[login] shares screen shows both shares", (await win.locator(".share-row").count()) === 2);

  // --- Add sync for ShareA ---
  await stubFolder(folderA);
  await win.click('.share-row:has-text("ShareA") button:has-text("Προσθήκη sync")');
  await win.waitForSelector('.share-row:has-text("ShareA") button:has-text("Αφαίρεση")', { timeout: 10000 });
  check("[add A] ShareA row now shows manage controls", true);

  // --- Add sync for ShareB ---
  await stubFolder(folderB);
  await win.click('.share-row:has-text("ShareB") button:has-text("Προσθήκη sync")');
  await win.waitForSelector('.share-row:has-text("ShareB") button:has-text("Αφαίρεση")', { timeout: 10000 });
  check("[add B] ShareB row now shows manage controls", true);

  // Both should sync independently and pull their pre-existing files down.
  let aOk = false;
  let bOk = false;
  for (let i = 0; i < 10; i++) {
    aOk = fsSync.existsSync(path.join(folderA, "a.txt"));
    bOk = fsSync.existsSync(path.join(folderB, "b.txt"));
    if (aOk && bOk) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  check("[sync A] pulled ShareA's file into folderA", aOk);
  check("[sync B] pulled ShareB's file into folderB", bOk);
  check("[isolation] ShareB's file did NOT land in folderA", !fsSync.existsSync(path.join(folderA, "b.txt")));
  check("[isolation] ShareA's file did NOT land in folderB", !fsSync.existsSync(path.join(folderB, "a.txt")));

  // --- Remove the ShareA pairing — files must survive, ShareB must keep working ---
  win.once("dialog", (d) => d.accept());
  await win.click('.share-row:has-text("ShareA") button:has-text("Αφαίρεση")');
  await win.waitForSelector('.share-row:has-text("ShareA") button:has-text("Προσθήκη sync")', { timeout: 10000 });
  check("[remove A] ShareA row back to 'add sync' state", true);
  check("[remove A] folderA's file was NOT deleted", fsSync.existsSync(path.join(folderA, "a.txt")));

  // create a new local file in folderB and confirm it still uploads (pair B still active)
  await fs.writeFile(path.join(folderB, "new-from-b.txt"), "still syncing");
  await win.click('.share-row:has-text("ShareB") button:has-text("Τώρα")');
  await new Promise((r) => setTimeout(r, 2000));
  const tokenResp = await fetch(`${BASE_URL}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: USERNAME, password: PASSWORD }),
  }).then((r) => r.json());
  const shareBId = await fetch(`${BASE_URL}/api/shares`, { headers: { Authorization: `Bearer ${tokenResp.token}` } })
    .then((r) => r.json())
    .then((shares: any[]) => shares.find((s) => s.name === "ShareB")?.id);
  const listing = await fetch(`${BASE_URL}/api/shares/${shareBId}/files?path=`, {
    headers: { Authorization: `Bearer ${tokenResp.token}` },
  }).then((r) => r.json());
  check(
    "[pair B still active] new local file in folderB uploaded",
    listing.entries?.some((e: any) => e.name === "new-from-b.txt")
  );

  // --- Logout — everything stops, files survive, back to login ---
  win.once("dialog", (d) => d.accept());
  await win.click('button:has-text("⚙ Ρυθμίσεις")');
  await win.waitForSelector("text=Αποσύνδεση λογαριασμού", { timeout: 5000 });
  await win.click('button:has-text("Αποσύνδεση λογαριασμού")');
  await win.waitForSelector("text=Server URL", { timeout: 10000 });
  check("[logout] back to login screen", true);
  check("[logout] folderA file survived", fsSync.existsSync(path.join(folderA, "a.txt")));
  check("[logout] folderB file survived", fsSync.existsSync(path.join(folderB, "b.txt")));

  await app.close();

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error("VERIFY SCRIPT CRASHED:", e);
  process.exit(1);
});
