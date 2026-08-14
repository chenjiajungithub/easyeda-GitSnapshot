/**
 * IFrame 桥接 / IFrame Bridge
 *
 * 负责主扩展进程与版本管理面板（sys_IFrame）之间的交互：
 * - 打开 / 关闭面板（打开前预取工程信息写入扩展存储供面板展示）
 * - 封装 white-list API：getCurrentProjectInfo / setExtensionUserConfig
 *
 * 架构说明（第三期）：真实 EDA 运行时的 `eda.sys_IFrame` 仅存在
 * openIFrame / closeIFrame / hideIFrame / showIFrame 四个方法（已在运行时
 * 实测验证），不存在 onMessageFromChild / sendMessageToParent 等消息通道。
 * 因此面板与主进程之间不进行消息通信：面板直接调用 `eda.dmt_*` API 捕获
 * 工程数据，并通过共享的 `eda.sys_Storage` 完成快照持久化（面板自给自足，
 * 见 iframe/src/lib/snapshot.ts）。
 *
 * 白名单 API（仅使用以下接口）：
 * - eda.dmt_Project.getCurrentProjectInfo
 * - eda.sys_IFrame.openIFrame(html, width, height, id)
 * - eda.sys_IFrame.closeIFrame(id)
 * - eda.sys_Storage.setExtensionUserConfig / getExtensionUserConfig
 * - eda.sys_Dialog.showInformationMessage / showWarningMessage
 */
import type { ProjectBrief } from '../types/index';
import { showWarningMessage } from '../types/index';

/** 面板唯一 ID，关闭面板时使用 */
const PANEL_ID = 'easyeda-git-version-manager-panel';

/** 工程摘要存储键（面板侧通过 getExtensionUserConfig 读取） */
export const PROJECT_BRIEF_KEY = 'easyeda-git.projectBrief';

/**
 * 面板内 HTML 文件在扩展包内的路径（从扩展根目录起始）。
 * Vite 构建产物输出到扩展包根目录的 dist/iframe/ 下。
 */
const PANEL_HTML_PATH = '/dist/iframe/index.html';

/** 面板尺寸 */
const PANEL_WIDTH = 860;
const PANEL_HEIGHT = 620;

/** 面板是否已打开（防止重复打开） */
let panelOpened = false;

/**
 * IFrame 桥接器
 */
export class IFrameBridge {
	/**
	 * 打开版本管理面板
	 * 打开前预取当前工程信息写入扩展存储供面板展示。
	 */
	async openPanel(): Promise<boolean> {
		if (panelOpened) {
			return true;
		}

		try {
			// 预取当前工程信息；无当前工程时清空摘要，避免面板展示过期工程
			const project = await this.getCurrentProject();
			if (project?.uuid) {
				await this.storeProjectBrief({
					uuid: project.uuid,
					name: project.friendlyName,
				});
			}
			else {
				await this.storeProjectBrief({ uuid: '', name: '' });
			}

			const opened = await eda.sys_IFrame.openIFrame(
				PANEL_HTML_PATH,
				PANEL_WIDTH,
				PANEL_HEIGHT,
				PANEL_ID,
			);
			panelOpened = opened;
			return opened;
		}
		catch (error) {
			console.error('打开 Git 快照面板失败:', error);
			showWarningMessage(
				String((error as Error)?.message || '打开面板失败，请查看控制台日志'),
				'Git 快照',
			);
			return false;
		}
	}

	/**
	 * 关闭版本管理面板
	 */
	async closePanel(): Promise<boolean> {
		try {
			const closed = await eda.sys_IFrame.closeIFrame(PANEL_ID);
			if (closed) {
				panelOpened = false;
			}
			return closed;
		}
		catch (error) {
			console.error('关闭版本管理面板失败:', error);
			return false;
		}
	}

	/**
	 * 获取当前打开的工程信息（白名单 API：dmt_Project.getCurrentProjectInfo）
	 */
	async getCurrentProject(): Promise<{
		uuid: string;
		friendlyName: string;
		name?: string;
		itemType?: string;
	} | undefined> {
		try {
			const project = await eda.dmt_Project.getCurrentProjectInfo();
			if (!project) {
				return undefined;
			}
			return {
				uuid: project.uuid,
				friendlyName: project.friendlyName,
				name: project.name,
				itemType: project.itemType,
			};
		}
		catch (error) {
			console.error('获取当前工程信息失败:', error);
			return undefined;
		}
	}

	/**
	 * 通过 sys_Storage 将工程摘要写入扩展配置（面板内可读取）
	 */
	async storeProjectBrief(brief: ProjectBrief): Promise<void> {
		try {
			await eda.sys_Storage.setExtensionUserConfig(
				PROJECT_BRIEF_KEY,
				JSON.stringify(brief),
			);
		}
		catch (error) {
			console.error('保存工程摘要失败:', error);
			// 自愈：配置存储异常时重置后重试一次
			try {
				await eda.sys_Storage.setExtensionAllUserConfigs({});
				await eda.sys_Storage.setExtensionUserConfig(
					PROJECT_BRIEF_KEY,
					JSON.stringify(brief),
				);
			}
			catch (retryError) {
				console.error('保存工程摘要重试仍失败:', retryError);
			}
		}
	}
}

/** 导出单例实例 */
export const iframeBridge: IFrameBridge = new IFrameBridge();

/** 面板 ID（供外部引用） */
export const VERSION_MANAGER_PANEL_ID = PANEL_ID;
