/**
 * esbuild 公共配置（主进程 bundle）
 *
 * 关键：
 * - platform: 'browser'：EDA 扩展主进程运行在浏览器沙盒（无 Node API）
 * - banner: process shim（无 Node 全局 process，先注入最小 shim）
 * - inject: Buffer 注入（isomorphic-git 等依赖全局 Buffer）
 * - alias: Node 内建 → 浏览器 polyfill
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import type { BuildOptions } from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

/** process shim 文本（注入到 bundle 顶部） */
const processShim = readFileSync(join(here, 'process-shim.js'), 'utf8');

/** 公共构建配置 */
const common: BuildOptions = {
	entryPoints: { index: './src/index.ts' },
	bundle: true,
	outdir: join(root, 'dist'),
	platform: 'browser',
	format: 'iife',
	globalName: 'edaEsbuildExportName',
	treeShaking: true,
	ignoreAnnotations: true,
	banner: { js: processShim },
	inject: [join(here, 'buffer-inject.ts')],
	alias: {
		path: 'path-browserify',
		'node:path': 'path-browserify',
		'node:buffer': 'buffer',
		buffer: 'buffer',
		'node:events': 'events',
		events: 'events',
		'node:stream': 'stream-browserify',
		stream: 'stream-browserify',
	},
	logLevel: 'info',
};

export default common;
