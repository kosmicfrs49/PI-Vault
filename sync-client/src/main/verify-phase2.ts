import fs from "fs/promises";
import fsSync from "fs";
import path from "path";
import os from "os";
import { ApiClient } from "./apiClient.js";
import { runSync, type SyncDeps } from "./syncEngine.js";
import { loadManifest } from "./manifest.js";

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

// A test-only "trash" that just moves files into a sibling .trash dir instead of the real
// OS Recycle Bin (which is Electron-only) — lets us assert the file was NOT permanently deleted.
function makeTestTrash(trashRoot: string): SyncDeps {
  return {
    trashLocal: async (absPath: string) => {
      await fs.mkdir(trashRoot, { recursive: true });
      const dest = path.join(trashRoot, `${path.basename(absPath)}-${Date.now()}`);
      await fs.rename(absPath, dest);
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

async function freshLocalDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "pivault-sync-verify-"));
}

/** Upload content to the remote share under an EXACT filename (apiClient.upload uses the local basename as-is). */
async function uploadAs(client: ApiClient, shareId: string, dirPath: string, name: string, content: string): Promise<void> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "pivault-seed-"));
  const tmpFile = path.join(tmpDir, name);
  await fs.writeFile(tmpFile, content);
  await client.upload(shareId, dirPath, tmpFile);
  await fs.rm(tmpDir, { recursive: true, force: true });
}

async function writeLocal(root: string, relPath: string, content: string) {
  const abs = path.join(root, ...relPath.split("/"));
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, content);
}

function readLocal(root: string, relPath: string): string | null {
  const abs = path.join(root, ...relPath.split("/"));
  try {
    return fsSync.readFileSync(abs, "utf8");
  } catch {
    return null;
  }
}

function existsLocal(root: string, relPath: string): boolean {
  return fsSync.existsSync(path.join(root, ...relPath.split("/")));
}

// The admin server-side hostPath must live under ADMIN_BROWSE_ROOT — reuse the same
// shared-root the backend was started with, creating a fresh subfolder per scenario.
const SHARED_ROOT = process.env.PIVAULT_ADMIN_BROWSE_ROOT!;

async function main() {
  if (!SHARED_ROOT) throw new Error("PIVAULT_ADMIN_BROWSE_ROOT env var required");

  const admin = new ApiClient(BASE_URL);
  const adminToken = await admin.login(USERNAME, PASSWORD);
  console.log("admin login: OK\n");

  async function newScenarioShare(tag: string): Promise<{ client: ApiClient; shareId: string; localRoot: string; manifestPath: string; trashRoot: string }> {
    const hostSubdir = `scenario-${tag}-${Date.now()}`;
    await fs.mkdir(path.join(SHARED_ROOT, hostSubdir), { recursive: true });
    const shareId = await createShare(adminToken, `scenario-${tag}`, hostSubdir);
    const client = new ApiClient(BASE_URL);
    await client.login(USERNAME, PASSWORD);
    const localRoot = await freshLocalDir();
    const manifestPath = path.join(localRoot, "..", `manifest-${tag}-${Date.now()}.json`);
    const trashRoot = path.join(localRoot, "..", `trash-${tag}-${Date.now()}`);
    return { client, shareId, localRoot, manifestPath, trashRoot };
  }

  // --- Scenario 1: new local file, nothing remote, no manifest -> uploads ---
  {
    const s = await newScenarioShare("new-local");
    await writeLocal(s.localRoot, "a.txt", "hello local");
    await runSync(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot));
    const tree = await s.client.walkTree(s.shareId);
    check("[new-local] uploaded to remote", tree.has("a.txt"));
    const manifest = await loadManifest(s.manifestPath);
    check("[new-local] manifest recorded", manifest.has("a.txt"));
  }

  // --- Scenario 2: new remote file, nothing local -> downloads ---
  {
    const s = await newScenarioShare("new-remote");
    // create the file via the API (simulating another client uploading it) rather than touching the host fs directly
    await uploadAs(s.client, s.shareId, "", "seed.txt", "hello remote");
    await runSync(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot));
    check("[new-remote] downloaded to local", existsLocal(s.localRoot, "seed.txt"));
  }

  // --- Scenario 3: local edit after prior sync -> remote updated ---
  {
    const s = await newScenarioShare("local-edit");
    await writeLocal(s.localRoot, "b.txt", "v1");
    await runSync(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot));
    await new Promise((r) => setTimeout(r, 20));
    await writeLocal(s.localRoot, "b.txt", "v2-edited-locally");
    await runSync(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot));
    const tmp = path.join(os.tmpdir(), `check-${Date.now()}.txt`);
    await s.client.download(s.shareId, "b.txt", tmp);
    check("[local-edit] remote content updated", (await fs.readFile(tmp, "utf8")) === "v2-edited-locally");
  }

  // --- Scenario 4: remote edit after prior sync -> local updated ---
  {
    const s = await newScenarioShare("remote-edit");
    await writeLocal(s.localRoot, "c.txt", "v1");
    await runSync(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot));
    await new Promise((r) => setTimeout(r, 20));
    // simulate another client editing remotely: delete + re-upload with new content (no in-place edit API)
    await s.client.remove(s.shareId, "c.txt");
    await uploadAs(s.client, s.shareId, "", "c.txt", "v2-edited-remotely");
    await runSync(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot));
    check("[remote-edit] local content updated", readLocal(s.localRoot, "c.txt") === "v2-edited-remotely");
  }

  // --- Scenario 5: local delete after prior sync, remote unchanged -> remote deleted ---
  {
    const s = await newScenarioShare("local-delete");
    await writeLocal(s.localRoot, "d.txt", "to be deleted locally");
    await runSync(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot));
    await fs.rm(path.join(s.localRoot, "d.txt"));
    await runSync(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot));
    const tree = await s.client.walkTree(s.shareId);
    check("[local-delete] removed from remote", !tree.has("d.txt"));
  }

  // --- Scenario 6: remote delete after prior sync, local unchanged -> local TRASHED (not permanently deleted) ---
  {
    const s = await newScenarioShare("remote-delete");
    await writeLocal(s.localRoot, "e.txt", "to be deleted remotely");
    await runSync(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot));
    await s.client.remove(s.shareId, "e.txt");
    await runSync(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot));
    check("[remote-delete] gone from local working folder", !existsLocal(s.localRoot, "e.txt"));
    const trashed = fsSync.existsSync(s.trashRoot) && fsSync.readdirSync(s.trashRoot).some((f) => f.startsWith("e.txt"));
    check("[remote-delete] preserved in trash, not permanently lost", trashed);
  }

  // --- Scenario 7: real conflict — both changed differently since prior sync -> keep both ---
  {
    const s = await newScenarioShare("conflict");
    await writeLocal(s.localRoot, "f.txt", "original");
    await runSync(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot));
    await new Promise((r) => setTimeout(r, 20));
    await writeLocal(s.localRoot, "f.txt", "local-version");
    await s.client.remove(s.shareId, "f.txt");
    await uploadAs(s.client, s.shareId, "", "f.txt", "remote-version");
    const res = await runSync(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot));
    check("[conflict] detected", res.conflicts.includes("f.txt"));
    check("[conflict] original path now has remote's content", readLocal(s.localRoot, "f.txt") === "remote-version");
    const files = fsSync.readdirSync(s.localRoot);
    const conflictFile = files.find((f) => f.includes("conflict") && f !== "f.txt");
    check("[conflict] a 'keep both' copy exists locally", !!conflictFile);
    check(
      "[conflict] the keep-both copy has the local version's content",
      !!conflictFile && readLocal(s.localRoot, conflictFile) === "local-version"
    );
  }

  // --- Scenario 8: first sync, same file exists both sides with IDENTICAL content -> no conflict, just adopted ---
  {
    const s = await newScenarioShare("firstsync-same");
    await writeLocal(s.localRoot, "g.txt", "identical content");
    await uploadAs(s.client, s.shareId, "", "g.txt", "identical content");
    const res = await runSync(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot));
    check("[firstsync-same] no conflict when content already matches", res.conflicts.length === 0);
    check("[firstsync-same] file untouched", readLocal(s.localRoot, "g.txt") === "identical content");
  }

  // --- Scenario 9: first sync, same-named file DIFFERS on both sides -> keep-both, NEVER delete ---
  {
    const s = await newScenarioShare("firstsync-diff");
    await writeLocal(s.localRoot, "h.txt", "local original data");
    await uploadAs(s.client, s.shareId, "", "h.txt", "remote original data");
    const res = await runSync(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot));
    check("[firstsync-diff] flagged as conflict, not silently overwritten", res.conflicts.includes("h.txt"));
    check("[firstsync-diff] nothing in trash (first sync never deletes)", !fsSync.existsSync(s.trashRoot));
    const files = fsSync.readdirSync(s.localRoot);
    check("[firstsync-diff] both versions present locally", files.length === 2);
  }

  // --- Scenario 10: deleted locally BUT remote also changed since manifest -> do not delete remote, re-download ---
  {
    const s = await newScenarioShare("del-local-remote-changed");
    await writeLocal(s.localRoot, "i.txt", "v1");
    await runSync(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot));
    await fs.rm(path.join(s.localRoot, "i.txt"));
    await s.client.remove(s.shareId, "i.txt");
    await uploadAs(s.client, s.shareId, "", "i.txt", "v2-someone-else-edited-remotely");
    await runSync(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot));
    check(
      "[del-local-remote-changed] remote edit wins, re-downloaded rather than deleted",
      readLocal(s.localRoot, "i.txt") === "v2-someone-else-edited-remotely"
    );
  }

  // --- Scenario 11: deleted remotely BUT local also changed since manifest -> do not delete local, re-upload ---
  {
    const s = await newScenarioShare("del-remote-local-changed");
    await writeLocal(s.localRoot, "j.txt", "v1");
    await runSync(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot));
    await s.client.remove(s.shareId, "j.txt");
    await new Promise((r) => setTimeout(r, 20));
    await writeLocal(s.localRoot, "j.txt", "v2-i-edited-it-locally");
    await runSync(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot));
    const tree = await s.client.walkTree(s.shareId);
    check("[del-remote-local-changed] local edit wins, re-uploaded rather than lost", tree.has("j.txt"));
    check("[del-remote-local-changed] local file untouched (not trashed)", existsLocal(s.localRoot, "j.txt"));
  }

  // --- Scenario 12: directory creation propagation, both directions ---
  {
    const s = await newScenarioShare("dir-create");
    await writeLocal(s.localRoot, "folder1/nested.txt", "in a new local folder");
    const tmp = path.join(os.tmpdir(), `k-${Date.now()}.txt`);
    await fs.writeFile(tmp, "seed");
    await s.client.mkdir(s.shareId, "", "folder2");
    await s.client.upload(s.shareId, "folder2", tmp);
    await runSync(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot));
    const tree = await s.client.walkTree(s.shareId);
    check("[dir-create] local folder propagated to remote", tree.get("folder1")?.type === "dir");
    check("[dir-create] file inside new local folder uploaded", tree.has("folder1/nested.txt"));
    check("[dir-create] remote folder propagated to local", existsLocal(s.localRoot, "folder2"));
    check("[dir-create] file inside new remote folder downloaded", existsLocal(s.localRoot, "folder2/" + path.basename(tmp)));
  }

  // --- Scenario 13: directory deletion when it becomes empty ---
  {
    const s = await newScenarioShare("dir-delete");
    await writeLocal(s.localRoot, "folder3/only.txt", "only file");
    await runSync(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot));
    await fs.rm(path.join(s.localRoot, "folder3"), { recursive: true, force: true });
    await runSync(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot));
    const tree = await s.client.walkTree(s.shareId);
    check("[dir-delete] empty folder removed from remote", !tree.has("folder3") && !tree.has("folder3/only.txt"));
  }

  // --- Scenario 14: idempotency — second run with zero changes performs zero actions ---
  {
    const s = await newScenarioShare("idempotent");
    await writeLocal(s.localRoot, "l.txt", "stable content");
    await runSync(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot));
    const res2 = await runSync(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot));
    check("[idempotent] second run is a no-op", res2.log.length === 0 && res2.conflicts.length === 0);
  }

  // --- Scenario 15: corrupted/missing manifest fails safe (no deletions) ---
  {
    const s = await newScenarioShare("corrupted-manifest");
    await writeLocal(s.localRoot, "m.txt", "shared content");
    await uploadAs(s.client, s.shareId, "", "m.txt", "shared content");
    await runSync(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot));
    // corrupt the manifest
    await fs.writeFile(s.manifestPath, "{not valid json");
    await runSync(s.client, s.shareId, s.localRoot, s.manifestPath, makeTestTrash(s.trashRoot));
    check("[corrupted-manifest] local file survived", existsLocal(s.localRoot, "m.txt"));
    const tree = await s.client.walkTree(s.shareId);
    check("[corrupted-manifest] remote file survived", tree.has("m.txt"));
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error("VERIFY SCRIPT CRASHED:", e);
  process.exit(1);
});
