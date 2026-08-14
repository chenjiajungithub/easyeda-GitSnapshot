/**
 * 面板自给自足 create-snapshot（全工程遍历，经真实文档 API）+ per-doc diff
 * ---------------------------------------------------------------------------
 * 验证当前 iframe/src/lib/snapshot.ts 的核心承诺：
 *   - 快照忽略当前活动页面：经 dmt_Schematic/dmt_Pcb 枚举全部原理图页+PCB，
 *     逐个 openDocument + getDocumentSource 捕获（实测真实 EDA 可用）。
 *   - buildDocFileKeys 生成唯一文件名（sch_01_名称.json / pcb_01_名称.json）。
 *   - buildDiff 逐文档判定 modified（编辑一个页面只影响该文档）。
 *   - 捕获完成后恢复原活动文档。
 *
 * 使用 Node 24 原生 TS 类型剥离直接 import 真实 snapshot.ts（无需打包产物）。
 *
 * Usage:  node --experimental-transform-types src/test/eda-create-snapshot-verify.mjs
 *        （npm test 已自动带该标志）
 */
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const snapLibUrl = pathToFileURL(
	join(root, 'iframe', 'src', 'lib', 'snapshot.ts'),
).href;

let passed = 0;
let failed = 0;
function check(name, condition, extra = '') {
	if (condition) {
		passed += 1;
		console.log(`   OK: ${name}${extra ? ` (${extra})` : ''}`);
	}
	else {
		failed += 1;
		console.error(`   FAIL: ${name}${extra ? ` (${extra})` : ''}`);
	}
}

// ---- window.eda stub（模拟真实文档 API 遍历）-------------------------------
const PROJECT_UUID = '85bec43db5a44ef0a2a3faf968c550bd';
const PAGE1_UUID = '11111111111111111111111111111111';
const PAGE2_UUID = '22222222222222222222222222222222';
const PCB_UUID = 'd99bb5ff1fea40239eb2e8dbb44c3de4';

// 可编辑的文档源，按 uuid 存储
const docSources = {
	[PAGE1_UUID]: '{"type":"DOCHEAD"}||{"docType":"SCH_PAGE","uuid":"' + PAGE1_UUID + '"}|',
	[PAGE2_UUID]: '{"type":"DOCHEAD"}||{"docType":"SCH_PAGE","uuid":"' + PAGE2_UUID + '"}|',
	[PCB_UUID]: '{"type":"DOCHEAD"}||{"docType":"PCB","uuid":"' + PCB_UUID + '"}|',
};
let activeDocUuid = PCB_UUID; // 当前停留在 PCB，与活动无关

// sys_Storage：内存 Map
const storageMap = new Map();
const sys_Storage = {
	async setExtensionUserConfig(key, value) {
		storageMap.set(key, value);
		return true;
	},
	async getExtensionUserConfig(key) {
		return storageMap.get(key);
	},
};

const sys_FileManager = {
	async getDocumentSource() {
		return docSources[activeDocUuid] || '';
	},
	async getProjectFileByProjectUuid(uuid) {
		// .epro2 仅用于 project.json 的文件存储（不再作为内容来源）
		const content = 'PK-fake-project-file-for-git-storage';
		return { name: '测试板.epro2', size: content.length, async text() { return content; } };
	},
};

function eda() {
	return {
		dmt_Project: {
			async getCurrentProjectInfo() {
				return { uuid: PROJECT_UUID, name: 'proj', friendlyName: '测试板' };
			},
		},
		dmt_SelectControl: {
			async getCurrentDocumentInfo() {
				return { uuid: activeDocUuid, documentType: activeDocUuid === PCB_UUID ? 3 : 1, name: 'x' };
			},
		},
		dmt_Schematic: {
			async getAllSchematicsInfo() {
				return [
					{ itemType: 'Schematic', uuid: 's1', name: '原理图', page: [{ uuid: PAGE1_UUID, name: '原理图', parentSchematicUuid: 's1' }] },
					{ itemType: 'Schematic', uuid: 's2', name: 'Schematic2', page: [{ uuid: PAGE2_UUID, name: 'p1', parentSchematicUuid: 's2' }] },
				];
			},
		},
		dmt_Pcb: {
			async getAllPcbsInfo() {
				return [{ itemType: 'PCB', uuid: PCB_UUID, name: 'PCB' }];
			},
		},
		dmt_EditorControl: {
			async openDocument(uuid) {
				activeDocUuid = uuid;
				return uuid;
			},
		},
		sys_Storage,
		sys_FileManager,
	};
}

// ---- 1) 导入真实 snapshot.ts ----------------------------------------------
console.log('== 1) importing iframe/src/lib/snapshot.ts (Node TS strip) ...');
const lib = await import(snapLibUrl);
for (const fn of [
	'SnapshotStore', 'createSnapshot', 'captureProjectDocuments',
	'buildDocFileKeys', 'buildDiff', 'buildSnapshotDiff', 'contentHash', 'snapshotId',
]) {
	check(`snapshot.ts exports ${fn}`, typeof lib[fn] === 'function' || fn === 'SnapshotStore');
}

// ---- 2) captureProjectDocuments：忽略活动页面，抓到全部文档 -----------------
console.log('== 2) captureProjectDocuments: capture all docs regardless of active page ...');
const { docs, hashOf } = await lib.captureProjectDocuments(eda(), PROJECT_UUID);
check('捕获全部文档（2 原理图页 + 1 PCB = 3）', docs.length === 3);
check('含原理图页1', docs.some(d => d.uuid === PAGE1_UUID && d.documentType === 1));
check('含原理图页2', docs.some(d => d.uuid === PAGE2_UUID && d.documentType === 1));
check('含 PCB（活动时停在 PCB，但仍抓到原理图）',
	docs.some(d => d.uuid === PAGE1_UUID) && docs.some(d => d.uuid === PCB_UUID && d.documentType === 3));
check('每个文档内容非空', docs.every(d => d.content.length > 0));
check('内容为对应 DOCHEAD 源', docs.find(d => d.uuid === PAGE1_UUID).content.includes('SCH_PAGE'));
// 捕获完成后应恢复原活动文档（PCB）
check('捕获后恢复原活动文档', activeDocUuid === PCB_UUID);
// 文件名唯一
check('文件名唯一', new Set(docs.map(d => d.fileKey)).size === docs.length);
check('原理图页1 → sch_01_原理图.json', docs.find(d => d.uuid === PAGE1_UUID).fileKey === 'sch_01_原理图.json');
check('PCB → pcb_01_PCB.json', docs.find(d => d.uuid === PCB_UUID).fileKey === 'pcb_01_PCB.json');

// ---- 3) createSnapshot：驱动全工程捕获 -------------------------------------
console.log('== 3) createSnapshot: capture whole project (active=PCB) ...');
const store = new lib.SnapshotStore(sys_Storage);
const eda1 = eda();
const snap1 = await lib.createSnapshot(eda1, store, '初始布局', '首版');
check('快照捕获全部文档（3）', snap1.documents.length === 3);
check('工程名已捕获', snap1.projectName === '测试板');
check('工程文件已捕获（epro2）', !!snap1.projectFile && snap1.projectFile.name === '测试板.epro2');
check('hash 覆盖全部文档', typeof snap1.hash === 'string' && snap1.hash.length > 0);
check('快照已持久化', JSON.stringify(Object.fromEntries(storageMap)).includes('snapshots'));
check('创建后恢复原活动文档', activeDocUuid === PCB_UUID);
const list1 = await store.list();
check('SnapshotStore.list 返回 1 条', list1.length === 1 && list1[0].id === snap1.id);

// ---- 4) buildDiff：编辑一个页面只影响该文档 ---------------------------------
console.log('== 4) buildDiff: editing one page affects only that document ...');
docSources[PAGE1_UUID] += '\nadded-wire';
const { docs: currentDocs } = await lib.captureProjectDocuments(eda(), PROJECT_UUID);
const diff1 = lib.buildDiff(snap1, currentDocs);
check('仅 1 个文档 modified', diff1.entries.filter(d => d.modified).length === 1);
check('modified 即被编辑的原理图页1',
	(() => { const e = diff1.entries.find(d => d.uuid === PAGE1_UUID); return !!e && e.modified; })());
check('未编辑 PCB 无变化', (() => { const e = diff1.entries.find(d => d.uuid === PCB_UUID); return !e.modified; })());

// ---- 5) buildSnapshotDiff：两个快照逐文档对比 --------------------------------
console.log('== 5) buildSnapshotDiff: compare two snapshots ...');
const snapOld = await lib.createSnapshot(eda(), store, '旧', '');
// 编辑一下再建新
docSources[PCB_UUID] += '\nnew-track';
const snapNew = await lib.createSnapshot(eda(), store, '新', '');
const sdiff = lib.buildSnapshotDiff(snapOld, snapNew);
check('对比报告含 base/compare', !!sdiff.base && !!sdiff.compare);
check('逐文档对比条目数正确', sdiff.entries.length === 3);

console.log(`\n=== CREATE-SNAPSHOT (WHOLE-PROJECT VIA API) + DIFF: ${passed} passed, ${failed} failed ===`);
process.exit(failed > 0 ? 1 : 0);
