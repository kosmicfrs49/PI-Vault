import { _electron as electron } from "playwright";
import fs from "fs/promises";
import fsSync from "fs";
import path from "path";
import os from "os";

const BASE_URL = process.env.PIVAULT_TEST_BASE || "http://127.0.0.1:4099";
const USERNAME = process.env.PIVAULT_TEST_USERNAME || "admintest";
const PASSWORD = process.env.PIVAULT_TEST_PASSWORD || "testpass1234";
const EXE_PATH = process.env.PIVAULT_PACKAGED_EXE!;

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
  if (!EXE_PATH) throw new Error("PIVAULT_PACKAGED_EXE env var required");

  const localFolder = await fs.mkdtemp(path.join(os.tmpdir(), "pivault-pkg-local-"));
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), "pivault-pkg-userdata-"));

  const launchEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) launchEnv[k] = v;
  delete launchEnv.ELECTRON_RUN_AS_NODE;

  // The packaged exe IS the electron binary — no separate executablePath override needed.
  const app = await electron.launch({
    executablePath: EXE_PATH,
    args: [`--user-data-dir=${userDataDir}`],
    env: launchEnv,
  });
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }) as any;
  }, localFolder);

  const win = await app.firstWindow();
  await win.waitForSelector("text=Server URL", { timeout: 20000 });
  check("[packaged] login screen rendered", true);

  await win.fill('input[placeholder="http://100.x.x.x:4001"]', BASE_URL);
  await win.locator('label:has-text("Username") input').fill(USERNAME);
  await win.locator('label:has-text("Κωδικός") input').fill(PASSWORD);
  await win.click('button:has-text("Σύνδεση")');

  await win.waitForSelector(".share-row", { timeout: 10000 });
  check("[packaged] logged in, shares screen shown", true);

  await win.click('.share-row:has-text("PkgTest") button:has-text("Προσθήκη sync")');
  await win.waitForSelector('.share-row:has-text("PkgTest") button:has-text("Αφαίρεση")', { timeout: 10000 });

  let downloaded = false;
  for (let i = 0; i < 10; i++) {
    if (fsSync.existsSync(path.join(localFolder, "test.txt"))) {
      downloaded = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  check("[packaged] sync actually downloaded the file (asar/native modules work)", downloaded);

  await app.close();

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error("VERIFY SCRIPT CRASHED:", e);
  process.exit(1);
});
