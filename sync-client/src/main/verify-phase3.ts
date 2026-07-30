import fs from "fs/promises";
import fsSync from "fs";
import path from "path";
import os from "os";
import { ApiClient } from "./apiClient.js";
import { SyncLoop } from "./watcher.js";
import { runSync, type SyncDeps, type SyncResult } from "./syncEngine.js";
import { loadManifest } from "./manifest.js";

const BASE_URL = process.env.PIVAULT_TEST_BASE || "http://127.0.0.1:4099";
const USERNAME = process.env.PIVAULT_TEST_USERNAME || "admintest";
const PASSWORD = process.env.PIVAULT_TEST_PASSWORD || "testpass1234";
const SHARED_ROOT = process.env.PIVAULT_ADMIN_BROWSE_ROOT!;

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

function makeTestTrash(trashRoot: string): SyncDeps {
  return {
    trashLocal: async (absPath: string) => {
      await fs.mkdir(trashRoot, { recursive: true });
      await fs.rename(absPath, path.join(trashRoot, `${path.basename(absPath)}-${Date.now()}`));
    },
  };
}

async function createShare(adminToken: string, name: string, hostPath: string): Promise<string> {
  const r = await fetch(`${BASE_URL}/api/admin/shares`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ name, hostPath }),
  });
  const body = await r.json();
  if (!r.ok) throw new Error(`createShare failed: ${JSON.stringify(body)}`);
  return body.id;
}

async function uploadAs(client: ApiClient, shareId: string, dirPath: string, name: string, content: string) {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "pivault-seed-"));
  const tmpFile = path.join(tmpDir, name);
  await fs.writeFile(tmpFile, content);
  await client.upload(shareId, dirPath, tmpFile);
  await fs.rm(tmpDir, { recursive: true, force: true });
}

async function newScenario(adminToken: string, tag: string) {
  const hostSubdir = `phase3-${tag}-${Date.now()}`;
  await fs.mkdir(path.join(SHARED_ROOT, hostSubdir), { recursive: true });
  const shareId = await createShare(adminToken, `phase3-${tag}`, hostSubdir);
  const client = new ApiClient(BASE_URL);
  await client.login(USERNAME, PASSWORD);
  const localRoot = await fs.mkdtemp(path.join(os.tmpdir(), "pivault-sync-p3-"));
  const manifestPath = path.join(localRoot, "..", `manifest-p3-${tag}-${Date.now()}.json`);
  const trashRoot = path.join(localRoot, "..", `trash-p3-${tag}-${Date.now()}`);
  return { client, shareId, localRoot, manifestPath, trashRoot };
}

function wait(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  if (!SHARED_ROOT) throw new Error("PIVAULT_ADMIN_BROWSE_ROOT env var required");
  const admin = new ApiClient(BASE_URL);
  const adminToken = await admin.login(USERNAME, PASSWORD);
  console.log("admin login: OK\n");

  // --- A: burst of local changes coalesces into ONE sync pass, all files land remotely ---
  {
    const s = await newScenario(adminToken, "burst");
    let syncEndCount = 0;
    const results: SyncResult[] = [];
    const loop = new SyncLoop(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot), {
      onSyncEnd: (r) => {
        syncEndCount++;
        results.push(r);
      },
    });
    loop.start();
    await wait(300); // let the initial (empty) sync pass finish
    const countBefore = syncEndCount;

    // rapid burst: 5 files created within well under the 1.5s debounce window
    for (let i = 0; i < 5; i++) {
      await fs.writeFile(path.join(s.localRoot, `burst${i}.txt`), `content ${i}`);
      await wait(50);
    }
    // wait for awaitWriteFinish (800ms) + debounce (1.5s) + margin
    await wait(3500);
    await loop.stop();

    const syncsTriggeredByBurst = syncEndCount - countBefore;
    check("[burst] coalesced into a single sync pass (not 5)", syncsTriggeredByBurst === 1);
    const tree = await s.client.walkTree(s.shareId);
    let allUploaded = true;
    for (let i = 0; i < 5; i++) if (!tree.has(`burst${i}.txt`)) allUploaded = false;
    check("[burst] all 5 files ended up on the remote", allUploaded);
  }

  // --- B: restart mid-flow is idempotent — a fresh SyncLoop instance re-run is a no-op ---
  {
    const s = await newScenario(adminToken, "restart");
    await fs.writeFile(path.join(s.localRoot, "stable.txt"), "stable content");
    const deps = makeTestTrash(s.trashRoot);
    await runSync(s.client, s.shareId, s.localRoot, s.manifestPath, deps);

    // simulate a process restart: brand new client/loop instance, same local root + manifest path
    const client2 = new ApiClient(BASE_URL);
    await client2.login(USERNAME, PASSWORD);
    let secondRunResult: SyncResult | null = null;
    const loop2 = new SyncLoop(client2, s.shareId, s.localRoot, s.manifestPath, deps, {
      onSyncEnd: (r) => (secondRunResult = r),
    });
    await loop2.runOnce();
    check(
      "[restart] resumed cleanly with no duplicate actions",
      !!secondRunResult && (secondRunResult as SyncResult).log.length === 0
    );
    const manifest = await loadManifest(s.manifestPath);
    check("[restart] manifest still correct after restart", manifest.has("stable.txt"));
  }

  // --- C: a remote-only change (no local fs event at all) is caught by periodic reconciliation ---
  {
    const s = await newScenario(adminToken, "periodic");
    const syncEnds: SyncResult[] = [];
    const loop = new SyncLoop(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot), {
      intervalSec: 15, // floor value — smallest the implementation allows
      onSyncEnd: (r) => syncEnds.push(r),
    });
    loop.start();
    await wait(300); // let the initial sync finish (nothing to do yet)

    // another client uploads directly — no local fs event ever fires for this
    await uploadAs(s.client, s.shareId, "", "fromelsewhere.txt", "uploaded by another device");

    // wait past one periodic tick (15s) with a margin, WITHOUT touching the local folder ourselves
    await wait(17000);
    await loop.stop();

    check(
      "[periodic] remote-only change downloaded without any local trigger",
      fsSync.existsSync(path.join(s.localRoot, "fromelsewhere.txt"))
    );
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error("VERIFY SCRIPT CRASHED:", e);
  process.exit(1);
});
