/**
 * esbuild 测试构建配置（生成 src/test/memfs-test.ts 的浏览器 bundle 供沙盒验证）
 */
import esbuild from 'esbuild';

import common from './esbuild.common.ts';

(async () => {
	await esbuild.build({
		...common,
		entryPoints: { 'memfs-test': './src/test/memfs-test.ts' },
		minify: true,
	});
})();
