/**
 * EDA 沙盒回归验证 / EDA sandbox regression verification
 * ---------------------------------------------------------------------------
 * Simulates the EasyEDA Pro extension main-process sandbox:
 *   - NO `process`, NO `Buffer`, NO `navigator`, NO `indexedDB` globals
 *   - stubbed `eda` white-list API (sys_IFrame / sys_Storage / sys_Dialog /
 *     sys_I18n / dmt_Project)
 *
 * Loads the real build output (dist/index.js) inside a fresh vm context and
 * drives the exact panel-opening path (`openVersionManager` → openPanel →
 * getCurrentProjectInfo → storeProjectBrief → openIFrame). If the bundle
 * still contains unguarded bare `process.*` references, this throws
 * `ReferenceError: process is not defined` and the panel never opens.
 *
 * 架构说明（第三期）：主进程不再注册面板消息监听（真实 EDA 运行时
 * `eda.sys_IFrame` 不存在消息收发 API），面板完全自给自足，因此本脚本
 * 只验证主进程的面板打开路径。
 *
 * Usage:  node src/test/eda-sandbox-verify.mjs
 */
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const bundle = readFileSync(join(root, 'dist', 'index.js'), 'utf8');

// ---- eda stub (white-list API) -------------------------------------------
const calls = {
	openIFrame: [],
	closeIFrame: [],
	setConfig: [],
};

const eda = {
	sys_IFrame: {
		async openIFrame(...args) {
			calls.openIFrame.push(args);
			return true;
		},
		async closeIFrame(id) {
			calls.closeIFrame.push(id);
			return true;
		},
	},
	sys_Storage: {
		async setExtensionUserConfig(key, value) {
			calls.setConfig.push([key, value]);
			return true;
		},
		async getExtensionUserConfig() {
			return null;
		},
		async setExtensionAllUserConfigs() {
			return true;
		},
	},
	sys_Dialog: {
		async showInformationMessage(...args) {
			console.log('[stub] showInformationMessage', args);
		},
		async showWarningMessage(...args) {
			console.log('[stub] showWarningMessage', args);
		},
	},
	sys_I18n: {
		text: (key, ...args) => key,
	},
	dmt_Project: {
		async getCurrentProjectInfo() {
			return {
				uuid: 'sandbox-test-uuid-0001',
				friendlyName: 'Sandbox Test Project',
				name: 'sandbox-test',
				itemType: 'project',
			};
		},
	},
};

// ---- sandbox context: standard JS builtins ONLY, no Node globals ----------
const sandbox = {
	console,
	setTimeout,
	clearTimeout,
	setInterval,
	clearInterval,
	queueMicrotask,
	TextDecoder,
	TextEncoder,
	atob,
	btoa,
	eda,
};
// Guard: confirm the sandbox really has no Node process / Buffer
if ('process' in sandbox) throw new Error('sandbox must not contain process');
if ('Buffer' in sandbox) throw new Error('sandbox must not contain Buffer');
if ('navigator' in sandbox) throw new Error('sandbox must not contain navigator');

createContext(sandbox);

// ---- 1) top-level module evaluation must not throw ------------------------
console.log('== 1) evaluating dist/index.js in sandbox (no process) ...');
try {
	runInContext(bundle, sandbox, { filename: 'dist/index.js' });
	console.log('   OK: top-level evaluation succeeded');
}
catch (error) {
	console.error('   FAIL: top-level evaluation threw:', error);
	process.exitCode = 1;
	throw error;
}

// The process shim should now be installed by the banner
if (typeof sandbox.process !== 'object' || typeof sandbox.process.nextTick !== 'function') {
	console.error('   FAIL: process shim not installed (globalThis.process missing)');
	process.exitCode = 1;
	throw new Error('process shim missing');
}
console.log('   OK: process shim installed (nextTick/cwd/platform present):',
	typeof sandbox.process.nextTick, typeof sandbox.process.cwd, sandbox.process.platform);

// ---- 2) drive the panel-open path ----------------------------------------
console.log('== 2) openVersionManager() -> openPanel -> getCurrentProjectInfo -> openIFrame ...');
const exported = sandbox.edaEsbuildExportName;
if (!exported || typeof exported.openVersionManager !== 'function') {
	throw new Error('bundle exports missing openVersionManager: ' + Object.keys(exported ?? {}));
}

sandbox.__panelError = null;
sandbox.__origConsoleError = sandbox.console.error;
sandbox.console.error = (...args) => {
	sandbox.__panelError = args.map(String).join(' ');
	sandbox.__origConsoleError(...args);
};

exported.openVersionManager();

// openPanel is async and fire-and-forget: poll until it settles
const deadline = Date.now() + 15000;
while (Date.now() < deadline) {
	await new Promise(resolve => setTimeout(resolve, 150));
	if (calls.openIFrame.length > 0) break;
	if (sandbox.__panelError) break;
}

if (sandbox.__panelError) {
	console.error('   FAIL: panel path reported an error:', sandbox.__panelError);
	process.exitCode = 1;
}
else if (calls.openIFrame.length === 0) {
	console.error('   FAIL: openIFrame was never called (panel did not open)');
	process.exitCode = 1;
}
else {
	console.log('   OK: openIFrame called with', JSON.stringify(calls.openIFrame[0]));
	const briefStore = calls.setConfig.find(([k]) => k === 'easyeda-git.projectBrief');
	if (briefStore) {
		const brief = JSON.parse(briefStore[1]);
		console.log('   OK: projectBrief stored:', brief.name, `(uuid=${brief.uuid})`);
	}
	else {
		console.error('   FAIL: projectBrief was not stored before opening the panel');
		process.exitCode = 1;
	}
	// 第三期：快照列表由面板自给自足维护（不再由主进程预取）
	const snapshotStore = calls.setConfig.find(([k]) => k === 'easyeda-git.snapshots');
	console.log('   OK: no snapshot-list prefetch at open time (panel self-sufficient):',
		snapshotStore ? '(unexpected)' : '(expected, none)');
	if (snapshotStore) {
		console.error('   WARN: unexpected snapshots prefetch written by main process');
	}
}

if (process.exitCode) {
	console.error('\n=== SANDBOX VERIFICATION FAILED ===');
}
else {
	console.log('\n=== SANDBOX VERIFICATION PASSED: panel-open path runs without process ===');
}
