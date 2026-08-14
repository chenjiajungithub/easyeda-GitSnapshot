/**
 * 入口文件 / Entry File
 *
 * 本文件为默认扩展入口文件，如果你想要配置其它文件作为入口文件，
 * 请修改 `extension.json` 中的 `entry` 字段。
 * This is the default extension entry file. If you want to use another file as the entry,
 * please modify the `entry` field in `extension.json`.
 *
 * 请在此处使用 `export`  导出所有你希望在 `headerMenus` 中引用的方法，
 * 方法通过方法名与 `headerMenus` 关联。
 * Please use `export` here to export all methods you want to reference in `headerMenus`.
 * Methods are associated with `headerMenus` by their method names.
 *
 * 如需了解更多开发细节，请阅读：
 * https://prodocs.lceda.cn/cn/api/guide/
 * For more development details, please visit:
 * https://prodocs.easyeda.com/en/api/guide/
 */
import extensionConfig from '../extension.json' with { type: 'json' };
import { iframeBridge, VERSION_MANAGER_PANEL_ID } from './bridge/IFrameBridge';
import { showWarningMessage } from './types/index';

/**
 * 扩展激活入口
 *
 * 说明（第三期）：真实 EDA 运行时的 `eda.sys_IFrame` 不存在
 * `onMessageFromChild` / `sendMessageToParent` 等消息收发 API（已在运行时
 * 实测验证），因此不再注册面板消息监听。版本管理面板完全自给自足：
 * 面板内直接调用 `eda.dmt_*` API 捕获工程数据，并通过共享的
 * `eda.sys_Storage` 完成快照持久化（见 iframe/src/lib/snapshot.ts）。
 */
// eslint-disable-next-line unused-imports/no-unused-vars
export function activate(status?: 'onStartupFinished', arg?: string): void {
	console.log('easyeda-git: extension activated');
}

export function about(): void {
	eda.sys_Dialog.showInformationMessage(
		eda.sys_I18n.text('EasyEDA extension SDK v', undefined, undefined, extensionConfig.version),
		eda.sys_I18n.text('About'),
	);
}

/**
 * 打开 Git 快照面板（由 extension.json 中 headerMenus 注册调用）
 * 打开前预取当前工程信息写入扩展存储供面板展示。
 */
export function openVersionManager(): void {
	try {
		void iframeBridge.openPanel();
	}
	catch (error) {
		console.error('openVersionManager failed:', error);
		showWarningMessage(
			(String((error as Error)?.message) || '打开 Git 快照面板失败'),
			eda.sys_I18n.text('easyeda-git.warning', undefined, undefined, '警告'),
		);
	}
}

/** 面板 ID（供其它模块引用） */
export { VERSION_MANAGER_PANEL_ID };
