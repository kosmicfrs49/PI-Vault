// Verifies the single-instance lock and the launch-visibility rules that keep the installer
// from failing/hanging: a second launch must exit instead of running a rival sync engine,
// a normal launch must show its window, and only --hidden (login auto-start) stays in the tray.
import { _electron as electron } from "playwright";
import { spawn } from "child_process";
import electronPath from "electron";
import fs from "fs/promises";
import path from "path";
import os from "os";
import { fileURLToPath } from "url";

const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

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

function launchEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  delete env.ELECTRON_RUN_AS_NODE; // set machine-wide here; would make electron behave as plain node
  return env;
}

/** Spawns a rival instance and resolves with its exit code, or null if it outlived the timeout. */
function spawnSecondInstance(userDataDir: string, timeoutMs: number): Promise<number | null> {
  return new Promise((resolve) => {
    const child = spawn(electronPath as unknown as string, [projectDir, `--user-data-dir=${userDataDir}`], {
      env: launchEnv(),
      stdio: "ignore",
    });
    const timer = setTimeout(() => {
      child.kill();
      resolve(null);
    }, timeoutMs);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve(code ?? 0);
    });
  });
}

async function main() {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), "pivault-instance-"));

  // --- Normal launch: window must be visible, so "Finish + Launch" never looks like a no-op ---
  const app = await electron.launch({
    executablePath: electronPath as unknown as string,
    args: [projectDir, `--user-data-dir=${userDataDir}`],
    env: launchEnv(),
  });
  const win = await app.firstWindow();
  await win.waitForSelector("text=Server URL", { timeout: 20000 });
  const visible = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible() ?? false);
  check("normal launch shows its window", visible);

  // --- Rival instance must refuse to run ---
  const exitCode = await spawnSecondInstance(userDataDir, 20000);
  check("second instance exits instead of running a rival sync engine", exitCode !== null);

  const stillOne = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
  check("first instance survives the second launch", stillOne === 1);

  const shownAfter = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible() ?? false);
  check("second launch surfaces the existing window", shownAfter);

  await app.close();

  // --- --hidden (login auto-start) must stay in the tray ---
  const hiddenDir = await fs.mkdtemp(path.join(os.tmpdir(), "pivault-hidden-"));
  const hiddenApp = await electron.launch({
    executablePath: electronPath as unknown as string,
    args: [projectDir, `--user-data-dir=${hiddenDir}`, "--hidden"],
    env: launchEnv(),
  });
  await hiddenApp.firstWindow();
  const hiddenVisible = await hiddenApp.evaluate(
    ({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible() ?? false
  );
  check("--hidden launch stays in the tray", !hiddenVisible);
  await hiddenApp.close();

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error("VERIFY SCRIPT CRASHED:", e);
  process.exit(1);
});
