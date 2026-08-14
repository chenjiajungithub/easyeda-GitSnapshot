// git.ts — git-in-iframe for easyeda-git.
//
// Uses isomorphic-git + memfs to maintain a git repo that mirrors the EDA project
// snapshots, and supports push/fetch against a remote over the official
// `isomorphic-git/http/web` client.
//
// KEY DESIGN (reset-to-remote-base):
//   * The local repo is rebuilt/reset to the remote's current HEAD before committing,
//     so the push is ALWAYS a fast-forward. This avoids an unavoidable limitation of
//     isomorphic-git: it cannot create a two-parent merge commit (no MERGE_HEAD), so a
//     divergent local history cannot be reconciled via merge. Instead we force-checkout
//     the remote tip, re-stage the current project files, and recommit — preserving the
//     latest file content on top of the remote history.
//   * Works for BOTH empty remotes (no refs -> push a fresh root commit) and non-empty
//     remotes (reset-to-base + recommit -> fast-forward).
//
// This file also implements the NoRefspecError fix: before any fetch/push we
// write `remote.origin.url` AND `remote.origin.fetch` via git.setConfig, because
// isomorphic-git's post-fetch `updateRemoteRefs` reads the fetch refspec.

import git from "isomorphic-git";
import { fs as memfsFs, vol as memfsVol } from "memfs";
import http from "isomorphic-git/http/web";
import type { Snapshot } from "./snapshot";

export interface RemoteSettings {
  url: string;
  branch: string;
  username?: string;
  password?: string;
}

export class GitError extends Error {
  constructor(
    message: string,
    public readonly code?: string
  ) {
    super(message);
    this.name = "GitError";
  }
}

export interface GitReporter {
  (type: "info" | "error" | "progress", message: string): void;
}

export const DEFAULT_BRANCH = "master";
const REPO_DIR = "/repo";
const ORIGIN = "origin";

export class GitManager {
  // memfs singleton volume shared across panel instances (in-memory).
  private get fsWrap() {
    return memfsFs;
  }

  constructor(private reporter: GitReporter = () => {}) {}

  /** Returns true if a repo already exists under working dir. */
  repoExists(): boolean {
    return memfsFs.existsSync(`${REPO_DIR}/.git`);
  }

  /** Initialize a bare working repo. */
  async initRepo(branch = DEFAULT_BRANCH): Promise<void> {
    if (!memfsFs.existsSync(REPO_DIR)) memfsFs.mkdirSync(REPO_DIR, { recursive: true });
    await git.init({ fs: this.fsWrap, dir: REPO_DIR, defaultBranch: branch });
  }

  /**
   * Load the snapshot list as git files.
   *
   * Git layout (matching the requested push format):
   *   <projectName>/snapshots/<id>/
   *       project.json        — snapshot meta (info only)
   *       schematic.json      — active schematic page source
   *       pcb.json            — active PCB source (when documentType === 3)
   *       <project>.epro2     — the current project file captured alongside
   *
   * The outermost folder is named after the current project.
   */
  async writeSnapshots(snapshots: Snapshot[]): Promise<void> {
    const byProject = new Map<string, Snapshot[]>();
    for (const s of snapshots) {
      const p = sanitizePath(s.projectName || "snapshots") || "snapshots";
      const arr = byProject.get(p) ?? [];
      arr.push(s);
      byProject.set(p, arr);
    }
    for (const [proj, list] of byProject) {
      for (const s of list) {
        const dir = `${REPO_DIR}/${proj}/snapshots/${s.id}`;
        if (!memfsFs.existsSync(dir)) memfsFs.mkdirSync(dir, { recursive: true });
        memfsFs.writeFileSync(
          `${dir}/project.json`,
          JSON.stringify(
            { id: s.id, title: s.title, description: s.description, createdAt: s.createdAt, projectName: proj },
            null,
            2
          )
        );
        for (const d of s.documents) {
          // each document uses its own unique file name (e.g. sch_01_电源.json / pcb_01_主控板.json)
          const key = d.fileKey || (d.documentType === 3 ? "pcb.json" : "schematic.json");
          memfsFs.writeFileSync(`${dir}/${key}`, d.content);
        }
        // current project file (.epro2/.epro) alongside each snapshot
        if (s.projectFile && s.projectFile.content) {
          memfsFs.writeFileSync(
            `${dir}/${sanitizePath(s.projectFile.name) || "project.epro2"}`,
            s.projectFile.content
          );
        }
      }
    }
  }

  /** Stage a single snapshot path (or all). Returns list of staged paths. */
  async stageAll(): Promise<string[]> {
    const changed: string[] = [];
    // memfsVol === memfsFs's underlying volume (shared singleton): fs writes are
    // visible here and vice versa. Only `vol` exposes toJSON() for tree enumeration;
    // the `fs` wrapper does not.
    const volJson = memfsVol.toJSON() as Record<string, unknown>;
    const walk = (base: string) => {
      for (const p of Object.keys(volJson)) {
        if (!p.startsWith(base)) continue;
        const node = volJson[p];
        if (node === null) continue; // directory marker in memfs toJSON
        if (p.startsWith(`${REPO_DIR}/.git`)) continue;
        changed.push(p.slice(REPO_DIR.length + 1));
      }
    };
    walk(REPO_DIR);
    for (const rel of changed) {
      try {
        await git.add({ fs: this.fsWrap, dir: REPO_DIR, filepath: rel });
      } catch {
        // ignore files that failed to stage (e.g. transient)
      }
    }
    return changed;
  }

  private async commitAll(message: string): Promise<string> {
    const author = { name: "easyeda-git", email: "git@easyeda.local" };
    return git.commit({
      fs: this.fsWrap,
      dir: REPO_DIR,
      message,
      author,
      committer: author,
    });
  }

  /** Capture the current snapshots and commit them with a message. */
  async captureAndCommit(snapshots: Snapshot[], message: string): Promise<string> {
    await this.writeSnapshots(snapshots);
    await this.stageAll();
    return this.commitAll(message);
  }

  /** Push with a given remote + auth. Reset-to-base + recommit for divergence. */
  async gitPush(
    settings: RemoteSettings,
    snapshots: Snapshot[],
    message: string
  ): Promise<{ pushed: string[]; synced: boolean; branch: string }> {
    const branch = settings.branch || DEFAULT_BRANCH;

    // Ensure repo exists.
    if (!this.repoExists()) {
      await this.initRepo(branch);
    }

    // ---- NoRefspecError fix part 1: configure origin ----
    await git.setConfig({ fs: this.fsWrap, dir: REPO_DIR, path: "remote.origin.url", value: settings.url });
    await git.setConfig({
      fs: this.fsWrap,
      dir: REPO_DIR,
      path: "remote.origin.fetch",
      value: `+refs/heads/*:refs/remotes/${ORIGIN}/*`,
    });
    ensureTrackingDirs(branch);

    const onAuth = () =>
      settings.username || settings.password
        ? { username: settings.username || "", password: settings.password || "" }
        : {};

    const onAuthFailure = () => {
      throw new GitError("远程仓库认证失败，请检查用户名和密码", "AUTH");
    };

    // 1) Read remote info.
    let remoteInfo;
    try {
      remoteInfo = await git.getRemoteInfo({
        http,
        url: settings.url,
        onAuth,
        onAuthFailure,
      });
    } catch (e) {
      throw wrapError(e, "无法连接远程仓库");
    }

    // Remote may be empty (no heads) — `refs` can be undefined for some servers.
    const remoteHeads: Record<string, string> | undefined =
      (remoteInfo && remoteInfo.refs && remoteInfo.refs.heads) || undefined;
    const remoteOid: string | null =
      (remoteHeads && remoteHeads[branch]) || null;

    // 2) If remote has no branch yet and local has no commits, push a fresh root.
    let localHead: string | null = null;
    try {
      localHead = await git.resolveRef({ fs: this.fsWrap, dir: REPO_DIR, ref: "HEAD" });
    } catch {
      localHead = null;
    }

    const hasCommits = !!localHead;

    if (!remoteOid) {
      // Empty remote (or branch doesn't exist remotely). Ensure we have at least one commit.
      if (!hasCommits) {
        if (snapshots.length === 0) {
          throw new GitError("没有可提交的版本快照", "EMPTY");
        }
        await this.captureAndCommit(snapshots, message);
      }
      await this.pushBranch(branch, settings, onAuth, onAuthFailure);
      return { pushed: [branch], synced: false, branch };
    }

    // 3) Non-empty remote. Ensure remote tip objects are local before checkout.
    if (!this.objectExists(remoteOid)) {
      // Fetch (needs the refspec config written above — NoRefspecError fix part 2).
      try {
        await git.fetch({
          fs: this.fsWrap,
          dir: REPO_DIR,
          remote: ORIGIN,
          ref: `refs/heads/${branch}`,
          singleBranch: true,
          depth: 1,
          http,
          url: settings.url,
          onAuth,
          onAuthFailure,
        });
      } catch (e) {
        // Fetch may fail if objects are genuinely absent; fall through to force checkout below
        // which re-derives base from remoteInfo anyway.
        this.reporter("info", `fetch skipped (${(e as Error).message})`);
      }
    }

    // 4) Determine whether the local head already descends from the remote tip.
    //    (isDescendent returns FALSE when oid === ancestor by design, so handle the
    //    in-sync case explicitly: equal is a fast-forward with nothing to do.)
    let isDesc = false;
    if (localHead && localHead === remoteOid) {
      // Already in sync: push (no-op on server) without a redundant recommit.
      isDesc = true;
    } else if (localHead) {
      try {
        isDesc = await git.isDescendent({
          fs: this.fsWrap,
          dir: REPO_DIR,
          oid: localHead,
          ancestor: remoteOid,
        });
      } catch {
        isDesc = false;
      }
    }

    if (isDesc) {
      // Fast-forward only: just push.
      await this.pushBranch(branch, settings, onAuth, onAuthFailure);
      return { pushed: [branch], synced: false, branch };
    }

    // 5) Divergence: reset to remote base + recommit (fast-forward guaranteed).
    this.reporter("info", "检测到本地与远程历史分叉，将以远程为基础重新提交");
    await git.checkout({ fs: this.fsWrap, dir: REPO_DIR, ref: remoteOid, force: true });
    const syncOid = await this.captureAndCommit(snapshots, message);
    await git.branch({
      fs: this.fsWrap,
      dir: REPO_DIR,
      ref: branch,
      object: syncOid,
      force: true,
    });
    await git.checkout({ fs: this.fsWrap, dir: REPO_DIR, ref: branch });
    await this.pushBranch(branch, settings, onAuth, onAuthFailure);
    return { pushed: [branch], synced: true, branch };
  }

  private async pushBranch(
    branch: string,
    settings: RemoteSettings,
    onAuth: () => { username: string; password: string } | {},
    onAuthFailure: () => never
  ): Promise<void> {
    try {
      await git.push({
        fs: this.fsWrap,
        dir: REPO_DIR,
        remote: ORIGIN,
        remoteRef: `refs/heads/${branch}`,
        ref: branch,
        force: false,
        http,
        url: settings.url,
        onAuth,
        onAuthFailure,
      });
      this.reporter("info", `已推送分支 ${branch} 到远程`);
    } catch (e) {
      throw wrapError(e, "推送失败");
    }
  }

  private objectExists(oid: string): boolean {
    const path = `${REPO_DIR}/.git/objects/${oid.slice(0, 2)}/${oid.slice(2)}`;
    return memfsFs.existsSync(path);
  }

  /** Read the saved remote settings from extension storage if stored there. */
  async readRemoteSettings(raw: string | null): Promise<RemoteSettings | null> {
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return null;
      const url = String(parsed.url || "").trim();
      if (!url) return null;
      return {
        url,
        branch: String(parsed.branch || DEFAULT_BRANCH),
        username: parsed.username ? String(parsed.username) : undefined,
        password: parsed.password ? String(parsed.password) : undefined,
      };
    } catch {
      return null;
    }
  }
}

function ensureTrackingDirs(branch: string) {
  // no-op in memfs (refs are created by isomorphic-git as needed).
  void branch;
}

/** Strip path separators / illegal filename chars so a name can be a folder/file. */
function sanitizePath(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, "_").trim();
}

function wrapError(e: unknown, fallback: string): GitError {
  if (e instanceof GitError) return e;
  const msg = e instanceof Error ? e.message : String(e);
  const code = (e as { code?: string })?.code;
  return new GitError(msg ? `${fallback}：${msg}` : fallback, code);
}
