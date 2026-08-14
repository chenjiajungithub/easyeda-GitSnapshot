import { useCallback, useEffect, useRef, useState } from "react";
import "./App.css";
import {
  Snapshot,
  SnapshotStore,
  createSnapshot,
  buildSnapshotDiff,
  SnapshotDiffReport,
  SETTINGS_KEY,
} from "./lib/snapshot";
import { GitManager, GitError, DEFAULT_BRANCH } from "./lib/git";

interface Toast {
  msg: string;
  error?: boolean;
  sticky?: boolean;
}

interface Settings {
  url: string;
  branch: string;
  username: string;
  password: string;
  apiKey: string;
}

interface ProjectBrief {
  uuid: string;
  name: string;
}

const PROJECT_BRIEF_KEY = "easyeda-git.projectBrief";

function useAutoFocus<T extends HTMLInputElement | HTMLTextAreaElement>(active: boolean) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (active && ref.current) {
      window.focus();
      const t = setTimeout(() => {
        ref.current?.focus();
      }, 30);
      return () => clearTimeout(t);
    }
  }, [active]);
  return ref;
}

export default function App() {
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<Toast | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<Settings>({
    url: "",
    branch: DEFAULT_BRANCH,
    username: "",
    password: "",
    apiKey: "",
  });
  // create-form state (independent from inline row-edit state)
  const [createTitle, setCreateTitle] = useState("");
  const [createDesc, setCreateDesc] = useState("");
  // inline row-edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingDesc, setEditingDesc] = useState("");
  // compare picker state
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareBaseId, setCompareBaseId] = useState<string>("");
  const [compareOtherId, setCompareOtherId] = useState<string>("");
  const [diff, setDiff] = useState<SnapshotDiffReport | null>(null);
  const [pushing, setPushing] = useState(false);
  const [project, setProject] = useState<ProjectBrief>({ uuid: "", name: "" });
  const [rev, setRev] = useState(0);

  const storeRef = useRef<SnapshotStore | null>(null);
  if (!storeRef.current && window.eda) {
    storeRef.current = new SnapshotStore(window.eda.sys_Storage);
  }

  const refresh = useCallback(async () => {
    if (!storeRef.current) return;
    setSnapshots(await storeRef.current.list());
  }, []);

  const toastSticky = useCallback((msg: string, error = false) => {
    setToast({ msg, error, sticky: true });
  }, []);
  const toastInfo = useCallback((msg: string) => {
    setToast({ msg });
  }, []);

  useEffect(() => {
    (async () => {
      setLoading(true);
      await refresh();
      // read stored settings
      try {
        const raw = await window.eda.sys_Storage.getExtensionUserConfig(SETTINGS_KEY);
        if (raw) {
          const p = JSON.parse(raw);
          setSettings({
            url: p.url || "",
            branch: p.branch || DEFAULT_BRANCH,
            username: p.username || "",
            password: p.password || "",
            apiKey: p.apiKey || "",
          });
        }
      } catch {
        /* ignore */
      }
      // read project brief written by the main process before opening the panel
      try {
        const briefRaw = await window.eda.sys_Storage.getExtensionUserConfig(PROJECT_BRIEF_KEY);
        if (briefRaw) {
          const b = JSON.parse(briefRaw);
          if (b && (b.uuid || b.name)) setProject({ uuid: b.uuid || "", name: b.name || "" });
        }
      } catch {
        /* ignore */
      }
      setLoading(false);
    })();
  }, [refresh, rev]);

  // Auto-hide non-sticky toasts.
  useEffect(() => {
    if (!toast || toast.sticky) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  const handleCreateSnapshot = async () => {
    if (!storeRef.current || !window.eda) {
      toastInfo("尚未初始化");
      return;
    }
    try {
      const snap = await createSnapshot(
        window.eda,
        storeRef.current,
        createTitle.trim() || `快照 ${new Date().toLocaleString("zh-CN")}`,
        createDesc.trim()
      );
      // always clear the create-form fields after a successful create
      setCreateTitle("");
      setCreateDesc("");
      await refresh();
      toastSticky(`已创建快照 ${snap.title}`);
    } catch (e) {
      toastSticky(e instanceof Error ? e.message : "创建快照失败", true);
    }
  };

  const startEditDesc = (s: Snapshot) => {
    setEditingId(s.id);
    setEditingDesc(s.description);
  };

  const saveDesc = async (s: Snapshot) => {
    if (editingId !== s.id) return;
    const updated: Snapshot = { ...s, description: editingDesc };
    await storeRef.current?.save(updated);
    setEditingId(null);
    await refresh();
    toastInfo("已保存描述");
  };

  const handleDelete = async (s: Snapshot) => {
    if (!confirm(`确定删除快照「${s.title}」？`)) return;
    await storeRef.current?.remove(s.id);
    await refresh();
    toastSticky("已删除快照");
  };

  // Compare: pick two snapshots to diff
  const openComparePicker = () => {
    if (snapshots.length < 2) {
      toastInfo("至少需要两个快照才能对比");
      return;
    }
    // default: latest two snapshots (list is newest-first)
    setCompareBaseId(snapshots[0].id);
    setCompareOtherId(snapshots[1].id);
    setCompareOpen(true);
  };

  const runCompare = () => {
    if (compareBaseId === compareOtherId) {
      toastInfo("请选择两个不同的快照");
      return;
    }
    const base = snapshots.find((s) => s.id === compareBaseId);
    const other = snapshots.find((s) => s.id === compareOtherId);
    if (!base || !other) {
      toastInfo("快照不存在");
      return;
    }
    setCompareOpen(false);
    setDiff(buildSnapshotDiff(base, other));
  };

  const handleSaveSettings = async () => {
    const url = settings.url.trim();
    if (!url) {
      toastSticky("请填写远程仓库地址", true);
      return;
    }
    if (!/^(https?|git|ssh):\/\//i.test(url)) {
      toastSticky("仓库地址应以 http(s): 或 git: 开头", true);
      return;
    }
    await window.eda.sys_Storage.setExtensionUserConfig(SETTINGS_KEY, JSON.stringify(settings));
    setSettingsOpen(false);
    toastSticky("设置已保存");
  };

  const handleGitAdd = async () => {
    if (!storeRef.current) return;
    try {
      const m = new GitManager(toastInfo);
      if (!m.repoExists()) await m.initRepo(settings.branch || DEFAULT_BRANCH);
      await m.writeSnapshots(snapshots);
      const count = (await m.stageAll()).length;
      toastSticky(count > 0 ? `已暂存 ${count} 个文件` : "没有需要暂存的文件");
    } catch (e) {
      toastSticky(e instanceof Error ? e.message : "git add 失败", true);
    }
  };

  const handleGitCommit = async () => {
    if (!storeRef.current) return;
    try {
      const m = new GitManager(toastInfo);
      if (!m.repoExists()) await m.initRepo(settings.branch || DEFAULT_BRANCH);
      await m.captureAndCommit(
        snapshots,
        `update ${new Date().toLocaleString("zh-CN")}`
      );
      toastSticky("已提交到本地仓库");
    } catch (e) {
      toastSticky(e instanceof Error ? e.message : "git commit 失败", true);
    }
  };

  const handleGitPush = async () => {
    if (!storeRef.current) return;
    if (!settings.url.trim()) {
      toastSticky("未配置远程仓库地址，请先在「设置」中填写", true);
      return;
    }
    setPushing(true);
    try {
      const m = new GitManager(toastInfo);
      const result = await m.gitPush(
        {
          url: settings.url.trim(),
          branch: settings.branch.trim() || DEFAULT_BRANCH,
          username: settings.username,
          password: settings.password,
        },
        snapshots,
        `update ${new Date().toLocaleString("zh-CN")}`
      );
      toastSticky(
        result.synced
          ? "已推送（检测到分叉，已以远程为基础重新提交）"
          : `推送成功 → ${result.branch}`
      );
    } catch (e) {
      const ge = e as GitError;
      toastSticky(ge.message, true);
    } finally {
      setPushing(false);
    }
  };

  const descRef = useAutoFocus<HTMLInputElement>(editingId !== null);

  return (
    <div className="app">
      <header className="app-header">
        <h1>Git 快照</h1>
        <div className="header-actions">
          <button className="icon-btn" title="设置" onClick={() => setSettingsOpen(true)}>
            ⚙
          </button>
        </div>
      </header>

      {/* 项目状态栏 */}
      <div className="project-bar">
        <span className="project-dot" />
        <span className="project-name">{project.name || "未打开工程"}</span>
        <span className="muted" style={{ marginLeft: 8 }}>
          {snapshots.length} 个快照
        </span>
      </div>

      <div className="toolbar">
        <button className="btn btn-primary" onClick={handleCreateSnapshot}>
          创建快照
        </button>
        <button className="btn" onClick={handleGitAdd}>
          git add
        </button>
        <button className="btn" onClick={handleGitCommit}>
          git commit
        </button>
        <button className="btn" onClick={handleGitPush} disabled={pushing}>
          {pushing ? <span className="spinner" /> : "git push"}
        </button>
        <button className="btn" onClick={openComparePicker}>
          对比
        </button>
      </div>

      {toast && (
        <div className={`toast-bar${toast.error ? " error" : ""}`}>{toast.msg}</div>
      )}

      <div className="content">
        <div className="snapshot-list">
          <div className="snapshot-row" style={{ padding: 12 }}>
            <div style={{ flex: 1, display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input
                placeholder="快照标题"
                value={createTitle}
                onChange={(e) => setCreateTitle(e.target.value)}
                style={{ width: 180, border: "1px solid #d2d3d9", borderRadius: 6, padding: "6px 10px" }}
              />
              <input
                placeholder="描述（可选）"
                value={createDesc}
                onChange={(e) => setCreateDesc(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleCreateSnapshot();
                }}
                style={{ flex: 1, minWidth: 120, border: "1px solid #d2d3d9", borderRadius: 6, padding: "6px 10px" }}
              />
            </div>
          </div>

          {loading ? (
            <div className="empty-state">加载中…</div>
          ) : snapshots.length === 0 ? (
            <div className="empty-state">
              暂无快照。点「创建快照」记录当前原理图/PCB 状态。
            </div>
          ) : (
            snapshots.map((s) => (
              <div key={s.id} className="snapshot-row">
                <div className="snapshot-main">
                  <div className="snapshot-title">{s.title}</div>
                  <div className="snapshot-sub">
                    {new Date(s.createdAt).toLocaleString("zh-CN")} · hash {s.hash}
                  </div>
                </div>
                {editingId === s.id ? (
                  <input
                    ref={descRef}
                    className="snapshot-desc-inline"
                    value={editingDesc}
                    onChange={(e) => setEditingDesc(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") saveDesc(s);
                      if (e.key === "Escape") setEditingId(null);
                    }}
                    onBlur={() => saveDesc(s)}
                  />
                ) : (
                  <span className="muted" style={{ maxWidth: 260 }}>
                    {s.description || "（无描述）"}
                  </span>
                )}
                <div className="row-actions">
                  <button className="plain-row-btn" onClick={() => startEditDesc(s)}>
                    编辑描述
                  </button>
                  <button className="plain-row-btn" onClick={() => handleDelete(s)} style={{ color: "#f53f3f" }}>
                    删除
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* 对比结果弹窗 */}
      {diff && (
        <DiffModal
          report={diff}
          onClose={() => setDiff(null)}
        />
      )}

      {/* 选择两个快照对比 */}
      {compareOpen && (
        <ComparePickerModal
          snapshots={snapshots}
          baseId={compareBaseId}
          otherId={compareOtherId}
          setBaseId={setCompareBaseId}
          setOtherId={setCompareOtherId}
          onCompare={runCompare}
          onClose={() => setCompareOpen(false)}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          settings={settings}
          setSettings={setSettings}
          onSave={handleSaveSettings}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
}

function ComparePickerModal({
  snapshots,
  baseId,
  otherId,
  setBaseId,
  setOtherId,
  onCompare,
  onClose,
}: {
  snapshots: Snapshot[];
  baseId: string;
  otherId: string;
  setBaseId: (id: string) => void;
  setOtherId: (id: string) => void;
  onCompare: () => void;
  onClose: () => void;
}) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>对比两个快照</h2>
          <button className="modal-close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="modal-body">
          <div className="compare-picker">
            <div className="form-field">
              <label>基准快照（旧）</label>
              <select
                value={baseId}
                onChange={(e) => setBaseId(e.target.value)}
              >
                {snapshots.map((s) => (
                  <option key={s.id} value={s.id} disabled={s.id === otherId}>
                    {s.title}（{new Date(s.createdAt).toLocaleString("zh-CN")}）
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label>对比快照（新）</label>
              <select
                value={otherId}
                onChange={(e) => setOtherId(e.target.value)}
              >
                {snapshots.map((s) => (
                  <option key={s.id} value={s.id} disabled={s.id === baseId}>
                    {s.title}（{new Date(s.createdAt).toLocaleString("zh-CN")}）
                  </option>
                ))}
              </select>
            </div>
            <div className="muted">
              选择两个不同的快照，逐文档对比内容差异。
            </div>
          </div>
        </div>
        <div className="modal-footer">
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button
            className="btn btn-primary"
            onClick={onCompare}
            disabled={baseId === otherId}
          >
            对比
          </button>
        </div>
      </div>
    </div>
  );
}

function DiffModal({ report, onClose }: { report: SnapshotDiffReport; onClose: () => void }) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>
            对比「{report.base.title}」→「{report.compare.title}」
          </h2>
          <button className="modal-close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="modal-body">
          <div className="muted" style={{ marginBottom: 8 }}>
            {new Date(report.base.createdAt).toLocaleString("zh-CN")} → {new Date(report.compare.createdAt).toLocaleString("zh-CN")}
          </div>
          {report.entries.length === 0 ? (
            <div className="empty-state">两个快照都没有文档。</div>
          ) : (
            report.entries.map((en) => (
              <div className="diff-file" key={en.uuid}>
                <div className="diff-file-header">
                  <span>{en.name}{en.modified ? "" : "（无变化）"}</span>
                  {en.modified ? (
                    <span className="modified">已修改</span>
                  ) : (
                    <span className="unchanged">无变化</span>
                  )}
                </div>
                {en.modified && (
                  <div className="diff-line" style={{ background: "#fff7f0", color: "#cb272d" }}>
                    内容由 {en.oldContent ? en.oldContent.length : 0} → {en.newContent ? en.newContent.length : 0} 字符。
                  </div>
                )}
              </div>
            ))
          )}
        </div>
        <div className="modal-footer">
          <button className="btn" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}

function SettingsModal({
  settings,
  setSettings,
  onSave,
  onClose,
}: {
  settings: Settings;
  setSettings: (s: Settings) => void;
  onSave: () => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<"remote" | "ai">("remote");
  const urlRef = useAutoFocus<HTMLInputElement>(true);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal settings-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>设置</h2>
          <button className="modal-close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="settings-layout">
          <div className="settings-sidebar">
            <div
              className={`settings-nav${tab === "remote" ? " active" : ""}`}
              onClick={() => setTab("remote")}
            >
              远程仓库设置
            </div>
            <div
              className={`settings-nav${tab === "ai" ? " active" : ""}`}
              onClick={() => setTab("ai")}
            >
              AI API 密钥
            </div>
          </div>
          <div className="settings-pane">
            {tab === "remote" ? (
              <>
                <div className="form-field">
                  <label>远程仓库地址（URL）</label>
                  <input
                    ref={urlRef}
                    value={settings.url}
                    onChange={(e) => setSettings({ ...settings, url: e.target.value })}
                    placeholder="https://github.com/user/repo.git 或 git@host:path"
                  />
                </div>
                <div className="form-field">
                  <label>分支</label>
                  <input
                    value={settings.branch}
                    onChange={(e) => setSettings({ ...settings, branch: e.target.value })}
                    placeholder={DEFAULT_BRANCH}
                  />
                </div>
                <div className="form-field">
                  <label>用户名（可选）</label>
                  <input
                    value={settings.username}
                    onChange={(e) => setSettings({ ...settings, username: e.target.value })}
                  />
                </div>
                <div className="form-field">
                  <label>访问令牌 / 密码（可选）</label>
                  <input
                    type="password"
                    value={settings.password}
                    onChange={(e) => setSettings({ ...settings, password: e.target.value })}
                    placeholder="用于 HTTP 认证，二选一填写"
                  />
                </div>
                <div className="muted">
                  支持空远程仓库与已含历史的远程仓库。若本地与远程历史分叉，将以远程为基础重新提交，保证推送成功。
                </div>
              </>
            ) : (
              <>
                <div className="form-field">
                  <label>AI API 密钥</label>
                  <input
                    type="password"
                    value={settings.apiKey}
                    onChange={(e) => setSettings({ ...settings, apiKey: e.target.value })}
                    placeholder="（占位）在此填写 AI 服务 API Key"
                  />
                </div>
                <div className="empty-state">
                  敬请期待：AI 将辅助生成提交说明、分析版本差异等。本页为占位配置，尚未接入服务。
                </div>
              </>
            )}
          </div>
        </div>
        <div className="modal-footer">
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn btn-primary" onClick={onSave}>
            保存
          </button>
        </div>
      </div>
    </div>
  );
}
