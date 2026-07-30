import fs from "fs/promises";
import path from "path";
import os from "os";
import { ApiClient, ApiError } from "./apiClient.js";

const BASE_URL = process.env.PIVAULT_TEST_BASE || "http://127.0.0.1:4099";
const SHARE_ID = process.env.PIVAULT_TEST_SHARE_ID!;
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
  if (!SHARE_ID) throw new Error("PIVAULT_TEST_SHARE_ID env var required");

  const client = new ApiClient(BASE_URL);
  await client.login(USERNAME, PASSWORD);
  console.log("login: OK (token acquired)");

  const shares = await client.listShares();
  check("listShares includes the test share", shares.some((s) => s.id === SHARE_ID));

  const tree1 = await client.walkTree(SHARE_ID);
  check("walkTree finds seed.txt", tree1.has("seed.txt"));
  check("seed.txt is type file", tree1.get("seed.txt")?.type === "file");

  await client.mkdir(SHARE_ID, "", "sub");
  const tree2 = await client.walkTree(SHARE_ID);
  check("walkTree finds new dir 'sub'", tree2.get("sub")?.type === "dir");

  // Upload a local temp file into sub/
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "pivault-verify-"));
  const localFile = path.join(tmpDir, "hello.txt");
  await fs.writeFile(localFile, "hello from sync-client verify script");
  await client.upload(SHARE_ID, "sub", localFile);
  const tree3 = await client.walkTree(SHARE_ID);
  check("walkTree finds uploaded sub/hello.txt", tree3.has("sub/hello.txt"));

  // Download it back and compare content
  const downloadDest = path.join(tmpDir, "hello-downloaded.txt");
  await client.download(SHARE_ID, "sub/hello.txt", downloadDest);
  const downloaded = await fs.readFile(downloadDest, "utf8");
  check("downloaded content matches uploaded content", downloaded === "hello from sync-client verify script");

  // Rename
  await client.rename(SHARE_ID, "sub/hello.txt", "renamed.txt");
  const tree4 = await client.walkTree(SHARE_ID);
  check("rename: old name gone", !tree4.has("sub/hello.txt"));
  check("rename: new name present", tree4.has("sub/renamed.txt"));

  // Move to root
  await client.move(SHARE_ID, "sub/renamed.txt", "renamed.txt");
  const tree5 = await client.walkTree(SHARE_ID);
  check("move: gone from sub/", !tree5.has("sub/renamed.txt"));
  check("move: present at root", tree5.has("renamed.txt"));

  // Remove file and dir
  await client.remove(SHARE_ID, "renamed.txt");
  await client.remove(SHARE_ID, "sub");
  const tree6 = await client.walkTree(SHARE_ID);
  check("remove: file gone", !tree6.has("renamed.txt"));
  check("remove: dir gone", !tree6.has("sub"));
  check("seed.txt untouched throughout", tree6.has("seed.txt"));

  // Unknown share should 404/400, not crash
  try {
    await client.listDir("nonexistent-share-id", "");
    check("unknown share rejected", false);
  } catch (e) {
    check("unknown share rejected", e instanceof ApiError);
  }

  // Read-only user should be able to read but not write
  const readOnlyUsername = process.env.PIVAULT_TEST_READONLY_USERNAME;
  if (readOnlyUsername) {
    const roClient = new ApiClient(BASE_URL);
    await roClient.login(readOnlyUsername, process.env.PIVAULT_TEST_READONLY_PASSWORD || "readonlypass1");
    const roTree = await roClient.walkTree(SHARE_ID);
    check("read-only user can list/read", roTree.has("seed.txt"));
    try {
      await roClient.mkdir(SHARE_ID, "", "should-fail");
      check("read-only user blocked from writing", false);
    } catch (e) {
      check("read-only user blocked from writing", e instanceof ApiError);
    }
  }

  await fs.rm(tmpDir, { recursive: true, force: true });

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => {
  console.error("VERIFY SCRIPT CRASHED:", e);
  process.exit(1);
});
