// Type declarations for the EasyEDA Pro extension bridge surface.
// The iframe runs in the browser sandbox and receives the full `eda` global
// (the same object the main process gets) plus `window.__JLCDA_EXTENSION_INFO__`.
declare global {
  interface Window {
    eda: EdaBridge;
    __JLCDA_EXTENSION_INFO__?: {
      extensionUuid: string;
      extensionName: string;
      projectUuid?: string;
      projectName?: string;
    };
    process?: NodeJS.Process;
  }
}

export interface DocumentInfo {
  uuid: string;
  documentType: number; // 1 = schematic page, 3 = PCB
  name?: string;
}

export interface StorageConfig {
  setExtensionUserConfig(key: string, value: string): Promise<void>;
  getExtensionUserConfig(key: string): Promise<string | null>;
}

export interface FileHandle {
  name?: string;
  size?: number;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface SysIFrame {
  openIFrame(
    url: string,
    options?: { width?: number; height?: number; title?: string; modal?: boolean }
  ): Promise<boolean>;
  closeIFrame(): Promise<boolean>;
}

export interface SysFileManager {
  getProjectFileByProjectUuid(projectUuid: string): Promise<FileHandle>;
  getDocumentSource(): Promise<string>;
  getDocumentFile(fileName?: string, prefix?: string): Promise<FileHandle>;
}

export interface DmtSelectControl {
  getCurrentDocumentInfo(): Promise<DocumentInfo>;
}

export interface DmtProject {
  getCurrentProjectInfo(): Promise<{
    uuid?: string;
    name?: string;
    friendlyName?: string;
    itemType?: string;
    [k: string]: unknown;
  }>;
}

export interface SchematicPageBrief {
  itemType?: string;
  uuid: string;
  name: string;
  parentSchematicUuid?: string;
}

export interface SchematicBrief {
  itemType?: string;
  uuid: string;
  name: string;
  parentBoardUuid?: string;
  page?: SchematicPageBrief[];
  [k: string]: unknown;
}

export interface PcbBrief {
  itemType?: string;
  uuid: string;
  name: string;
  parentBoardUuid?: string;
  parentBoardName?: string;
  [k: string]: unknown;
}

export interface DmtSchematic {
  getAllSchematicsInfo(): Promise<SchematicBrief[]>;
  getAllSchematicPagesInfo?(): Promise<SchematicPageBrief[]>;
}

export interface DmtPcb {
  getAllPcbsInfo(): Promise<PcbBrief[]>;
}

export interface DmtEditorControl {
  openDocument(uuid: string): Promise<string>;
}

export interface SysDialog {
  showWarningMessage(title: string, message: string): void;
  showSuccessMessage(title: string, message: string): void;
  showErrorMessage(title: string, message: string): void;
}

export interface EdaBridge {
  sys_IFrame: SysIFrame;
  sys_Storage: StorageConfig;
  sys_FileManager: SysFileManager;
  dmt_SelectControl: DmtSelectControl;
  dmt_Project?: DmtProject;
  dmt_Schematic?: DmtSchematic;
  dmt_Pcb?: DmtPcb;
  dmt_EditorControl?: DmtEditorControl;
  sys_Dialog: SysDialog;
}

export {};
