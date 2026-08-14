// Snapshot capture & comparison logic for the version-management panel.
// Runs entirely inside the iframe (panel-autonomous) and talks to the live EDA
// document through the `window.eda` bridge.
import type { EdaBridge, FileHandle } from "../eda";

export interface SnapshotDocument {
  uuid: string;
  name: string;
  documentType: number; // 1 schematic page, 3 PCB
  fileKey: string; // file name written to the git tree (e.g. sch_01_电源.json)
  content: string; // full raw source (log) captured at snapshot time
}

export interface SnapshotProjectFile {
  name: string; // e.g. "蝴蝶扑翼机飞控主控板.epro2" — used as the file name in the tree
  content: string; // the project file (epro2/epro) content captured at snapshot time
}

export interface Snapshot {
  id: string;
  title: string;
  description: string;
  createdAt: string; // ISO timestamp
  hash: string; // content hash covering all documents
  documents: SnapshotDocument[];
  projectName: string; // outermost folder name in the git layout
  projectUuid?: string;
  projectFile?: SnapshotProjectFile; // optional .epro2/.epro captured alongside
}

export interface DiffEntry {
  uuid: string;
  name: string;
  documentType: number;
  modified: boolean;
  oldContent: string | null;
  newContent: string | null;
  diffLines?: string[];
}

export interface DiffReport {
  snapshotId: string;
  snapshotTitle: string;
  createdAt: string;
  entries: DiffEntry[];
}

// project.json = info only (NOT per-doc content). Snapshots hold the actual
// per-document content so diff becomes meaningful instead of always "1 modified".
export interface ProjectMeta {
  projectUuid: string;
  projectName: string;
  snapshots: number;
  lastSnapshotAt: string;
}

export const KEY_PROJECT_META = "project.meta.v1";
export const KEY_SNAPSHOT_PREFIX = "snapshot.";
export const SETTINGS_KEY = "settings.v1";

export function snapshotId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function projectMetaFrom(
  projectUuid: string,
  projectName: string
): ProjectMeta {
  return {
    projectUuid,
    projectName,
    snapshots: 0,
    lastSnapshotAt: "",
  };
}

export class SnapshotStore {
  constructor(private readonly storage: EdaBridge["sys_Storage"]) {}

  private async readProto(): Promise<Record<string, unknown>> {
    const raw = await this.storage.getExtensionUserConfig("vr.snapshots");
    if (!raw) return {};
    try {
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }

  async list(): Promise<Snapshot[]> {
    const proto = await this.readProto();
    return Object.values(proto)
      .filter((v) => v && typeof v === "object" && (v as Snapshot).id)
      .map((v) => v as Snapshot)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  async save(snapshot: Snapshot): Promise<void> {
    const proto = await this.readProto();
    proto[snapshot.id] = snapshot;
    await this.storage.setExtensionUserConfig(
      "vr.snapshots",
      JSON.stringify(proto)
    );
  }

  async remove(id: string): Promise<void> {
    const proto = await this.readProto();
    delete proto[id];
    await this.storage.setExtensionUserConfig("vr.snapshots", JSON.stringify(proto));
  }

  async get(id: string): Promise<Snapshot | null> {
    const proto = await this.readProto();
    const s = proto[id];
    return s && typeof s === "object" ? (s as Snapshot) : null;
  }
}

// ---- capture helpers ----

async function readText(file: FileHandle): Promise<string> {
  if (typeof file.text === "function") return file.text();
  const buf = await file.arrayBuffer();
  return new TextDecoder().decode(buf);
}

// ---- project-file (epro2) parser ----
//
// The .epro2 project file is a single log document line-by-line. Each line is
// `<outer>||<inner>|`. A `DOCHEAD` line switches the active document; all
// subsequent lines belong to it until the next `DOCHEAD`. A document's capture
// content = the reconstructed log lines (raw source) for that DOCHEAD section.
//
// We extract every `SCH_PAGE` (schematic page) and `PCB` document in the file, so
// snapshot capture no longer depends on which page is currently open.

export interface ParsedProjectDocument {
  uuid: string;
  name: string;
  documentType: number; // 1 schematic page, 3 PCB
  content: string; // raw grouped log source for this doc
}

/** Parse the .epro2/.epro log content into its schematic pages and PCBs. */
export function parseProjectDocuments(content: string): ParsedProjectDocument[] {
  const docs: ParsedProjectDocument[] = [];
  let cur: ParsedProjectDocument | null = null;
  const lines = content.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const sep = line.indexOf("||");
    if (sep < 0) {
      if (cur) cur.content += "\n" + rawLine;
      continue;
    }
    const outerTxt = line.slice(0, sep).trim();
    const innerTxt = line.slice(sep + 2).replace(/\|$/, "").trim();
    let outer: { type?: string; id?: string };
    try {
      outer = JSON.parse(outerTxt);
    } catch {
      if (cur) cur.content += "\n" + rawLine;
      continue;
    }
    if (outer.type === "DOCHEAD") {
      // flush previous doc, start a new one if it's an extractable type
      if (cur) docs.push(cur);
      cur = null;
      let inner: { docType?: string; uuid?: string; name?: string } | null = null;
      try {
        inner = innerTxt ? JSON.parse(innerTxt) : null;
      } catch {
        inner = null;
      }
      const docType = inner?.docType;
      if (docType === "SCH_PAGE" || docType === "PCB") {
        cur = {
          uuid: inner?.uuid || "",
          name: inner?.name || "",
          documentType: docType === "PCB" ? 3 : 1,
          content: rawLine,
        };
      }
    } else if (cur) {
      cur.content += "\n" + rawLine;
    }
  }
  if (cur) docs.push(cur);

  // Validate + fall back to a sensible name from uuid.
  for (const d of docs) {
    if (!d.name) d.name = d.documentType === 3 ? "PCB" : "原理图";
  }
  return docs;
}

/** Build a unique, ordered file name per document using: type + index + safe name. */
export function buildDocFileKeys(docs: ParsedProjectDocument[]): string[] {
  let schIdx = 0;
  let pcbIdx = 0;
  return docs.map((d) => {
    if (d.documentType === 3) {
      pcbIdx += 1;
      return `pcb_${String(pcbIdx).padStart(2, "0")}_${sanitizeName(d.name || "PCB")}.json`;
    }
    schIdx += 1;
    return `sch_${String(schIdx).padStart(2, "0")}_${sanitizeName(d.name || "原理图")}.json`;
  });
}

function sanitizeName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, "_").trim() || "doc";
}

/**
 * Capture EVERY schematic page + PCB in the project, regardless of which page is
 * currently active in the editor.
 *
 * Approach (verified live): enumerate documents via
 *   dmt_Schematic.getAllSchematicsInfo() -> page[]  (schematic pages)
 *   dmt_Pcb.getAllPcbsInfo() -> []                 (PCBs)
 * then, for each, temporarily openDocument(uuid), read getDocumentSource(), and
 * finally restore the originally-active document. (The .epro2 file returned by
 * getProjectFileByProjectUuid is a ZIP-wrapped nested archive, not parseable
 * as a plain log — so we traverse through the document APIs instead.)
 */
export async function captureProjectDocuments(
  eda: EdaBridge,
  projectUuid: string
): Promise<{ docs: SnapshotDocument[]; hashOf(docs: SnapshotDocument[]): string }> {
  const docs: SnapshotDocument[] = [];

  // 1) remember the active document so we can restore it afterwards
  let originalUuid = "";
  try {
    const cur = await eda.dmt_SelectControl.getCurrentDocumentInfo();
    originalUuid = cur?.uuid || "";
  } catch {
    originalUuid = "";
  }

  // 2) enumerate documents
  const list: { uuid: string; name: string; documentType: number }[] = [];
  try {
    const schematics = await eda.dmt_Schematic?.getAllSchematicsInfo();
    for (const sch of schematics || []) {
      for (const page of sch.page || []) {
        list.push({ uuid: page.uuid, name: page.name || sch.name, documentType: 1 });
      }
    }
  } catch {
    /* ignore */
  }
  try {
    const pcbs = await eda.dmt_Pcb?.getAllPcbsInfo();
    for (const p of pcbs || []) {
      list.push({ uuid: p.uuid, name: p.name || "PCB", documentType: 3 });
    }
  } catch {
    /* ignore */
  }

  // dedupe by uuid (keeps first occurrence order)
  const seen = new Set<string>();
  const unique: typeof list = [];
  for (const d of list) {
    if (!seen.has(d.uuid)) {
      seen.add(d.uuid);
      unique.push(d);
    }
  }

  // 3) capture each document's source by opening it in turn
  const keys = buildDocFileKeys(unique.map((d) => ({ ...d, content: "" })));
  for (let i = 0; i < unique.length; i++) {
    const d = unique[i];
    let content = "";
    try {
      await eda.dmt_EditorControl?.openDocument(d.uuid);
      content = await eda.sys_FileManager.getDocumentSource();
    } catch {
      content = "";
    }
    docs.push({
      uuid: d.uuid,
      name: d.name || (d.documentType === 3 ? "PCB" : "原理图"),
      documentType: d.documentType,
      fileKey: keys[i] || snapshotId(),
      content,
    });
  }

  // 4) restore the original active document (loop above left the LAST captured doc active)
  if (originalUuid && originalUuid !== unique[unique.length - 1]?.uuid) {
    try {
      await eda.dmt_EditorControl?.openDocument(originalUuid);
    } catch {
      /* ignore */
    }
  }

  return {
    docs,
    hashOf: (d) => contentHash(d.map((x) => x.content).join("|")),
  };
}

export function contentHash(s: string): string {
  // FNV-1a 32-bit, deterministic and fast enough for hundreds of KB.
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = (h * 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export async function createSnapshot(
  eda: EdaBridge,
  store: SnapshotStore,
  title: string,
  description: string
): Promise<Snapshot> {
  const now = new Date().toISOString();

  // current project name + uuid + optional project file (.epro2/.epro)
  let projectName = "";
  let projectUuid = "";
  let projectFile: SnapshotProjectFile | undefined;
  try {
    const proj = await eda.dmt_Project?.getCurrentProjectInfo();
    if (proj) {
      projectUuid = String(proj.uuid || "");
      projectName = String(proj.friendlyName || proj.name || "") || projectName;
    }
  } catch {
    /* ignore */
  }
  if (projectUuid) {
    try {
      const f = await eda.sys_FileManager.getProjectFileByProjectUuid(projectUuid);
      if (f) {
        projectFile = {
          name: String(f.name || `${projectName || "project"}.epro2`),
          content: await readText(f),
        };
      }
    } catch {
      projectFile = undefined;
    }
  }

  // Traverse the whole project: all schematic pages + all PCBs, independent of the
  // currently-active page.
  const docs: SnapshotDocument[] = [];
  try {
    const { docs: parsedDocs } = await captureProjectDocuments(eda, projectUuid);
    docs.push(...parsedDocs);
  } catch {
    /* ignore */
  }

  const snapshot: Snapshot = {
    id: snapshotId(),
    title,
    description: description || "",
    createdAt: now,
    hash: contentHash(docs.map((d) => d.content).join("|")),
    documents: docs,
    projectName: projectName || "snapshots",
    projectUuid,
    projectFile,
  };
  await store.save(snapshot);
  return snapshot;
}

export function buildDiff(
  snapshot: Snapshot,
  current: SnapshotDocument[]
): DiffReport {
  const entries: DiffEntry[] = current.map((cur) => {
    const old = snapshot.documents.find((s) => s.uuid === cur.uuid);
    const modified = !old || old.content !== cur.content;
    return {
      uuid: cur.uuid,
      name: cur.name,
      documentType: cur.documentType,
      modified,
      oldContent: old ? old.content : null,
      newContent: cur.content,
    };
  });
  return {
    snapshotId: snapshot.id,
    snapshotTitle: snapshot.title,
    createdAt: snapshot.createdAt,
    entries,
  };
}

/**
 * Compare two SNAPSHOTS document-by-document, unified over the union of their
 * documents (matched by uuid). Documents present in only one side are marked
 * modified. Used by the "对比两个快照" picker in the panel.
 */
export function buildSnapshotDiff(base: Snapshot, compare: Snapshot): SnapshotDiffReport {
  const uuids = new Set<string>();
  for (const d of base.documents) uuids.add(d.uuid);
  for (const d of compare.documents) uuids.add(d.uuid);

  const entries: SnapshotDiffEntry[] = [];
  // keep a stable ordering: base docs first, then any compare-only docs
  const seen = new Set<string>();
  const ordered = [
    ...base.documents,
    ...compare.documents.filter((d) => !base.documents.some((b) => b.uuid === d.uuid)),
  ];
  for (const cur of ordered) {
    if (seen.has(cur.uuid)) continue;
    seen.add(cur.uuid);
    const b = base.documents.find((d) => d.uuid === cur.uuid) || null;
    const c = compare.documents.find((d) => d.uuid === cur.uuid) || null;
    const modified = !b || !c || b.content !== c.content;
    entries.push({
      uuid: cur.uuid,
      name: (c || b)?.name || cur.name,
      documentType: cur.documentType,
      modified,
      oldContent: b?.content ?? null,
      newContent: c?.content ?? null,
    });
  }

  return {
    base: { id: base.id, title: base.title, createdAt: base.createdAt },
    compare: { id: compare.id, title: compare.title, createdAt: compare.createdAt },
    entries,
  };
}

export interface SnapshotDiffReport {
  base: { id: string; title: string; createdAt: string };
  compare: { id: string; title: string; createdAt: string };
  entries: SnapshotDiffEntry[];
}

export interface SnapshotDiffEntry {
  uuid: string;
  name: string;
  documentType: number;
  modified: boolean;
  oldContent: string | null;
  newContent: string | null;
}
