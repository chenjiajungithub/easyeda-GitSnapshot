/**
 * 类型定义 / Type Definitions
 *
 * 版本快照相关的类型定义。
 */

/**
 * 版本快照
 */
export interface Snapshot {
	/** 快照唯一 ID */
	id: string;
	/** 快照名称 */
	name: string;
	/** 创建时间（ISO 字符串） */
	createdAt: string;
	/** 创建者 */
	author: string;
	/** 快照描述（可选） */
	description?: string;
	/** 快照标签（可选） */
	tags?: string[];
	/** 快照所属工程 UUID */
	projectUuid?: string;
	/** 快照内容 */
	data?: SnapshotData;
	/** 工程文件在虚拟仓库中的路径（.epro，IndexedDB 内） */
	projectFilePath?: string;
	/** 文档文件在虚拟仓库中的路径列表（.epro，IndexedDB 内） */
	documentFilePaths?: string[];
}

/**
 * 快照内单个文档摘要（来自工程文档树 data[]）
 */
export interface SnapshotDocument {
	/** 文档 UUID */
	uuid: string;
	/** 文档名称（如原理图/PCB 名称） */
	name?: string;
	/** 文档类型（EDMT_ItemType 字符串值） */
	itemType?: string;
	/** 编辑器文档类型（EDMT_EditorDocumentType 数值） */
	documentType?: number;
}

/**
 * 文档内容（从文档对象提取的图元数据）
 */
export interface DocumentContent {
	/** 文档 UUID */
	uuid: string;
	/** 文档名称 */
	name: string;
	/** 文档类型（EDMT_ItemType 字符串值） */
	itemType: string;
	/** 文档内所有图元数据（已序列化为纯 JSON） */
	primitives: unknown[];
	/** 图元数量统计 */
	primitiveCount: number;
}

/**
 * 快照内容
 */
export interface SnapshotData {
	/** 捕获时间（ISO 字符串） */
	capturedAt: string;
	/** 工程摘要 */
	project: {
		/** 工程 UUID */
		uuid: string;
		/** 工程友好名称 */
		friendlyName: string;
		/** 工程链接名称 */
		name?: string;
	};
	/** 工程内文档列表 */
	documents: SnapshotDocument[];
	/** 各文档的详细内容 */
	documentsContent: DocumentContent[];
}

/**
 * 差异明细
 */
export interface DiffDetail {
	/** 变更类型：新增 / 删除 / 修改 */
	type: 'added' | 'removed' | 'modified';
	/** 元素 ID */
	elementId: string;
	/** 元素类型 */
	elementType: string;
	/** 变更描述 */
	description: string;
	/** 所属文档 UUID */
	documentUuid?: string;
	/** 变更前数据（删除/修改时） */
	before?: unknown;
	/** 变更后数据（新增/修改时） */
	after?: unknown;
}

/**
 * 差异报告
 */
export interface DiffReport {
	/** 基准快照 ID */
	baseId: string;
	/** 对比快照 ID */
	compareId: string;
	/** 变更统计摘要 */
	summary: {
		added: number;
		removed: number;
		modified: number;
		total: number;
	};
	/** 变更明细列表 */
	details: DiffDetail[];
	/** 对比统计信息 */
	statistics: {
		/** 对比耗时（毫秒） */
		compareTime: number;
		/** 基准快照图元总数 */
		baseElementCount: number;
		/** 对比快照图元总数 */
		compareElementCount: number;
	};
}

/**
 * 变更摘要
 */
export interface SnapshotStats {
	/** 新增文档数量 */
	added: number;
	/** 删除文档数量 */
	removed: number;
	/** 修改文档数量 */
	modified: number;
}

/**
 * 工程摘要信息
 *
 * 说明：云端工程无本地文件路径，`path` 字段恒为空字符串；
 * UI 上工程标识以 `uuid` 展示。
 */
export interface ProjectBrief {
	/** 工程 UUID */
	uuid: string;
	/** 工程友好名称（getCurrentProjectInfo 的 friendlyName） */
	name: string;
	/** 工程路径（可选，云端工程无本地路径） */
	path?: string;
}

/**
 * 兼容封装：警告提示对话框
 *
 * 说明：`eda.sys_Dialog.showWarningMessage` 属于任务白名单 API，
 * 但官方 `SYS_Dialog` 类型声明未收录该方法，因此通过本地兼容
 * 接口以可选链方式调用，运行时不存在时静默降级。
 * @param message 提示内容
 * @param title 标题
 */
export function showWarningMessage(message: string, title?: string): void {
	const dialog = eda.sys_Dialog as unknown as {
		showWarningMessage?: (message: string, title?: string) => void;
	};
	try {
		dialog.showWarningMessage?.(message, title);
	}
	catch (error) {
		console.error('showWarningMessage failed:', error);
	}
}

/**
 * 面板与扩展主进程之间的消息
 */
export type PanelMessage
	= { type: 'panelReady'; payload?: unknown }
		| { type: 'closePanel'; payload?: unknown }
		| { type: 'createSnapshot'; payload?: unknown }
		| { type: 'refresh'; payload?: unknown }
		| { type: 'openSettings'; payload?: unknown }
		| { type: 'openPreview'; payload: { fromId: string; toId: string } }
		| { type: 'deleteSnapshots'; payload: { ids: string[] } }
		| { type: 'compareVersions'; payload: { baseId: string; compareId: string } }
		| { type: 'editSnapshotDescription'; payload: { id: string; description: string } };
