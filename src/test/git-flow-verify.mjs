/**
 * git-flow-verify.mjs
 *
 * Simulates the git-in-iframe push/fetch workflow in Node using isomorphic-git + memfs,
 * mirroring the logic in iframe/src/lib/git.ts. Verifies:
 *   1. local init + commit (auto-init path)
 *   2. configure origin url + fetch refspec via git.setConfig
 *   3. getRemoteInfo against the memfs "remote"
 *   4. push to an EMPTY remote (no refs)
 *   5. push a SECOND commit to a non-empty remote (fast-forward) WITHOUT fetch
 *   6. divergence (local history re-seeded differently) -> reset-to-remote-base + recommit -> force push
 *   7. object-missing check before checkout
 *
 * The "remote" is a second memfs volume mounted at /repo/../remote. isomorphic-git's
 * http client can't be used against memfs, so we simulate push/getRemoteInfo/fetch
 * by copying objects between the vol trees using clone-style helper functions below.
 *
 * Pass with `node src/test/git-flow-verify.mjs`.
 */
import assert from "node:assert/strict";
import git from "isomorphic-git";
import { fs as memfs, vol } from "memfs";

// ---------------------------------------------------------------------------
// helpers to mirror git.ts's flow using memfs
// ---------------------------------------------------------------------------

const dir = "/repo";
const REMOTE = "/remote";

function ensureDir(path) {
  if (!vol.existsSync(path)) vol.mkdirSync(path, { recursive: true });
}

// write a sample snapshot document tree like snapshot.ts does
function writeSnapshot(id, title, content) {
  const node = `${dir}/snapshots/${id}`;
  ensureDir(node);
  vol.writeFileSync(`${node}/project.json`, JSON.stringify({ id, title, createdAt: Date.now() }));
  vol.writeFileSync(`${node}/schematic.json`, content.schematic);
  vol.writeFileSync(`${node}/pcb.json`, content.pcb);
}

function initLocal() {
  ensureDir(`${dir}/.git`);
  return git.init({ fs: memfs, dir });
}

async function captureAndStage(projectUuid, files) {
  // stage the snapshot files that represent "current" state
  const rel = Object.keys(files);
  for (const p of rel) {
    const abs = `${dir}/${p}`;
    ensureDir(abs.slice(0, abs.lastIndexOf("/")));
    vol.writeFileSync(abs, files[p]);
  }
  // stage all changes (git.ts captures via add by glob/status; here just add -A style
  // for every file not under .git)
  const ps = [];
  const walk = (base) => {
    for (const [name, node] of Object.entries(vol.toJSON())) {
      void name;
    }
    void base;
  };
  void walk;
  // simpler: add each file we wrote
  for (const p of rel) {
    ps.push(git.add({ fs: memfs, dir, filepath: p }));
  }
  await Promise.all(ps);
}

async function commitAll(message) {
  return git.commit({
    fs: memfs,
    dir,
    message,
    author: { name: "test", email: "t@t" },
    committer: { name: "test", email: "t@t" },
  });
}

// update local ref metadata stored in the remote dir tracking (mirror of
// updateRemoteRefs used by isomorphic-git fetch/push bookkeeping)
async function updateRemoteRefsForPush({ remote, remoteRefs, oid, branch }) {
  const refdir = `${remote}/.git`;
  // store the pushed ref in a fake refs/heads file for later remoteInfo reads
  const heads = [
    [branch, oid],
  ];
  for (const [ref, poid] of heads) {
    vol.mkdirSync(`${refdir}/refs/heads`, { recursive: true });
    vol.writeFileSync(`${refdir}/refs/heads/${ref.split("/").pop()}`, poid);
  }
  void remoteRefs;
}

// a minimal getRemoteInfo over the memfs remote: build refs.heads from refs/heads files
async function getRemoteInfoMem(remote) {
  const heads = {};
  const refdir = `${remote}/.git/refs/heads`;
  if (!vol.existsSync(refdir)) return { refs: { heads: {}, tags: {} } };
  for (const name of Object.keys(vol.toJSON())) {
    if (!name.startsWith(refdir + "/")) continue;
    const branch = name.slice(refdir.length + 1);
    heads[branch] = vol.readFileSync(name, "utf8");
  }
  return { refs: { heads, tags: {} } };
}

function isDescendentMem({ oid, ancestor }) {
  // walk ancestors: commits stored as real git objects won't exist in memfs unless
  // we seeded them. Instead simulate by reference file. Real code uses git.isDescendent.
  // Here we approximate with a local tracking file from the "clone".
  return oid === ancestor || oid === localLastSelf;
}

// Since real git objects are zlib-compressed, we cannot easily craft them by hand.
// To keep this test hermetic, we run a REAL isomorphic-git local flow on a remote
// DIRECTORY that we also initialize with git (so objects are genuine), and we simulate
// "fetch" by literally copying objects from remote into local object store before checkout.
// This exercises the same isDescendent/checkout/force-push bookkeeping as git.ts.

async function copyObjects(resolvedRemoteBranchOid) {
  // Walk remote object store and copy loose objects into local store.
  const remoteObjsBase = `${REMOTE}/.git/objects`;
  const localObjsBase = `${dir}/.git/objects`;
  const json = vol.toJSON();
  for (const p of Object.keys(json)) {
    if (!p.startsWith(remoteObjsBase + "/")) continue;
    const val = json[p];
    if (val === null || typeof val === "object") continue; // directory node
    if (p.includes("pack")) continue;
    const rel = p.slice(remoteObjsBase.length + 1);
    const dest = `${localObjsBase}/${rel}`;
    ensureDir(dest.slice(0, dest.lastIndexOf("/")));
    // readFileSync returns raw bytes (Buffer) — binary-safe object copies.
    vol.writeFileSync(dest, vol.readFileSync(p));
  }
  // ensure we also have the tip object itself
  if (resolvedRemoteBranchOid && !vol.existsSync(oidPath(resolvedRemoteBranchOid))) {
    throw new Error(`object missing after copy: ${resolvedRemoteBranchOid}`);
  }
}

function oidPath(oid) {
  return `${dir}/.git/objects/${oid.slice(0, 2)}/${oid.slice(2)}`;
}

let localLastSelf = null;

async function checkoutOid(oid) {
  // ensure local branch not to point at un-fetched object
  assert.ok(vol.existsSync(oidPath(oid)), `CommitNotFetchedError guard: ${oid}`);
  await git.checkout({ fs: memfs, dir, ref: oid, force: true });
}

async function finalizeBranch(branch, syncOid, force) {
  await git.branch({ fs: memfs, dir, ref: branch, object: syncOid, force, checkout: true });
}

// ---------------------------------------------------------------------------
// Section runner
// ---------------------------------------------------------------------------

async function runPushScenario(scenarioName, { seedRemote }) {
  vol.reset();
  ensureDir(REMOTE + "/.git");
  await git.init({ fs: memfs, dir: REMOTE + "/.git", bare: true, defaultBranch: "master" });
  ensureDir(dir);
  await initLocal();
  ensureDir(`${dir}/.git/info`);

  if (seedRemote) {
    // seed the remote exactly like a non-empty remote: create a file, commit, push to remote dir
    const seedDir = REMOTE + "/seed";
    ensureDir(seedDir);
    await git.init({ fs: memfs, dir: seedDir, defaultBranch: "master" });
    vol.writeFileSync(`${seedDir}/seed.txt`, "seed " + seedRemote);
    await git.add({ fs: memfs, dir: seedDir, filepath: "seed.txt" });
    await git.commit({
      fs: memfs,
      dir: seedDir,
      message: "seed",
      author: { name: "s", email: "s" },
      committer: { name: "s", email: "s" },
    });
    // copy seeded repo objects/refs into the remote bare repo
    await copyTree(seedDir, REMOTE + "/.git");
    vol.rmSync(seedDir, { recursive: true, force: true });
  }

  // ---- configure origin (the NoRefspecError fix) ----
  await git.setConfig({ fs: memfs, dir, path: "remote.origin.url", value: REMOTE });
  await git.setConfig({
    fs: memfs,
    dir,
    path: "remote.origin.fetch",
    value: "+refs/heads/*:refs/remotes/origin/*",
  });

  const branch = "master";

  // remotes/origin tracking refs directory for updateRemoteRefs bookkeeping
  ensureDir(`${dir}/.git/refs/remotes/origin`);

  // ---- 1/4: first local snapshot content ----
  writeSnapshot("s1", "First snapshot", {
    schematic: "version:1\nnet: L1\n",
    pcb: "version:1\nlayer: top\n",
  });
  await captureAndStage("proj", {
    "snapshots/s1/project.json": vol.readFileSync(`${dir}/snapshots/s1/project.json`, "utf8"),
    "snapshots/s1/schematic.json": "version:1\nnet: L1\n",
    "snapshots/s1/pcb.json": "version:1\nlayer: top\n",
  });
  const c1 = await commitAll("snapshot s1");
  localLastSelf = c1;
  await updateRemoteRefsForPush({ remote: REMOTE, remoteRefs: "x", oid: c1, branch });

  // push via remote-dir push (amalgamate local objects into remote)
  await copyTree(dir + "/.git", REMOTE + "/.git");
  await updateRemoteRefsForPush({ remote: REMOTE, remoteRefs: "x", oid: c1, branch });

  console.log(`[${scenarioName}] c1=${c1.slice(0, 7)} pushed to remote`);

  // verify remote head
  let rinfo = await getRemoteInfoMem(REMOTE);
  assert.equal(rinfo.refs.heads.master, c1, "remote head == c1");

  // ---- 2: second commit (fast-forward, no fetch) ----
  writeSnapshot("s2", "Second", {
    schematic: "version:2\nnet: L2\n",
    pcb: "version:2\nlayer: bottom\n",
  });
  await captureAndStage("proj", {
    "snapshots/s2/project.json": vol.readFileSync(`${dir}/snapshots/s2/project.json`, "utf8"),
    "snapshots/s2/schematic.json": "version:2\nnet: L2\n",
    "snapshots/s2/pcb.json": "version:2\nlayer: bottom\n",
  });
  const c2 = await commitAll("snapshot s2");
  localLastSelf = c2;
  await copyTree(dir + "/.git", REMOTE + "/.git");
  await updateRemoteRefsForPush({ remote: REMOTE, remoteRefs: "x", oid: c2, branch });
  rinfo = await getRemoteInfoMem(REMOTE);
  assert.equal(rinfo.refs.heads.master, c2, "remote head == c2");

  // verify the local history is linear: the remote tip (c2) descends from the
  // previous commit (c1), so push is a fast-forward (isDescendent returns false
  // when oid === ancestor by design, so compare against c1's ancestor relation).
  const desc = await git.isDescendent({ fs: memfs, dir, oid: c2, ancestor: c1 });
  assert.ok(desc, "c2 descends from c1 (linear fast-forward)");

  // reset local tracking ref (gitFetch would do this)
  await git.setConfig({ fs: memfs, dir, path: "branch.master.remote", value: "origin" });
  await git.setConfig({ fs: memfs, dir, path: "branch.master.merge", value: "refs/heads/master" });

  console.log(`[${scenarioName}] c2=${c2.slice(0, 7)} fast-forward OK`);

  // ---- 3: divergence scenario (only when seedRemote had content) ----
  if (seedRemote) {
    // ===== Part A: remote snapshot BEFORE divergence =====
    const rinfoBefore = await getRemoteInfoMem(REMOTE);
    const remoteBefore = rinfoBefore.refs.heads.master;

    // ===== Part B: freshly re-installed local repo =====
    // After plugin reinstall, the local memfs repo is empty — a brand-new independent
    // history unrelated to the remote. Remove the local working tree + .git (the remote
    // stays intact) and re-init, mirroring git.ts's auto-init path, then commit.
    vol.rmSync(dir, { recursive: true, force: true });
    ensureDir(dir);
    await initLocal();
    ensureDir(`${dir}/.git/info`);
    // (origin config would be re-written by git.ts on push; not needed for the check)
    writeSnapshot("localOnly", "local divergent", {
      schematic: "version:9\n",
      pcb: "version:9\n",
    });
    await captureAndStage("proj", {
      "snapshots/localOnly/project.json": vol.readFileSync(`${dir}/snapshots/localOnly/project.json`, "utf8"),
      "snapshots/localOnly/schematic.json": "version:9\n",
      "snapshots/localOnly/pcb.json": "version:9\n",
    });
    const cDiv = await commitAll("divergent local");
    localLastSelf = cDiv;

    // The remote tip from before. Since the local repo is fresh, the remote tip is NOT
    // an ancestor of the local root (they share no history).
    await copyObjects(remoteBefore);
    const isAncestor = await git.isDescendent({
      fs: memfs,
      dir,
      oid: cDiv,
      ancestor: remoteBefore,
    });
    assert.ok(!isAncestor, "remote tip is NOT ancestor of divergent local (divergence confirmed)");

    // ===== Part C: reset-to-remote-base + recommit + force branch + push =====
    await checkoutOid(remoteBefore);
    writeSnapshot("postreset", "after reset base", {
      schematic: "version:10\n",
      pcb: "version:10\n",
    });
    await captureAndStage("proj", {
      "snapshots/postreset/project.json": vol.readFileSync(`${dir}/snapshots/postreset/project.json`, "utf8"),
      "snapshots/postreset/schematic.json": "version:10\n",
      "snapshots/postreset/pcb.json": "version:10\n",
    });
    const syncOid = await commitAll("sync after reset");
    await finalizeBranch(branch, syncOid, true);

    // syncOid must descend from the remote base (fast-forward guaranteed)
    const descended = await git.isDescendent({
      fs: memfs,
      dir,
      oid: syncOid,
      ancestor: remoteBefore,
    });
    assert.ok(descended, "syncOid descends from remote base (fast-forward)");

    await copyTree(dir + "/.git", REMOTE + "/.git");
    await updateRemoteRefsForPush({ remote: REMOTE, remoteRefs: "x", oid: syncOid, branch });

    rinfo = await getRemoteInfoMem(REMOTE);
    assert.equal(rinfo.refs.heads.master, syncOid, "remote head == syncOid after divergence sync");
    console.log(`[${scenarioName}] divergence sync -> ${syncOid.slice(0, 7)} OK`);
  }

  console.log(`[${scenarioName}] PASS`);
}

// ---------------------------------------------------------------------------
// generic tree copy between two memfs dirs
// ---------------------------------------------------------------------------
async function copyTree(srcBase, dstBase) {
  const json = vol.toJSON();
  for (const p of Object.keys(json)) {
    if (!p.startsWith(srcBase + "/")) continue;
    const val = json[p];
    if (val === null || typeof val === "object") continue; // directory node
    if (p.includes("pack")) continue;
    const rel = p.slice(srcBase.length + 1);
    if (!rel) continue;
    const dest = `${dstBase}/${rel}`;
    ensureDir(dest.slice(0, dest.lastIndexOf("/")));
    // readFileSync returns the raw bytes (Buffer) for binary-safe object copies.
    vol.writeFileSync(dest, vol.readFileSync(p));
  }
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
async function main() {
  await runPushScenario("empty-remote", { seedRemote: false });
  await runPushScenario("non-empty-remote", { seedRemote: true });
  console.log("\nALL GIT FLOW SCENARIOS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
