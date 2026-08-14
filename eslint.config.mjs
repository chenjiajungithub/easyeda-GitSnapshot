import antfu from '@antfu/eslint-config';

export default antfu({
	stylistic: {
		indent: 'tab',
		quotes: 'single',
		semi: true,
	},

	typescript: true,

	ignores: [
		'build/dist/',
		'coverage/',
		'dist/',
		'dist-test/',
		'iframe/',
		'node_modules/',
		'.eslintcache',
		'debug.log',
		'**/package-lock.json',
		'**/pro_api_docs.json',
		// 注入到构建产物的 ES5 风格 process shim（刻意不使用现代语法以兼容沙盒）
		'config/process-shim.js',
		// 独立 Node 沙盒回归脚本
		'src/test/eda-sandbox-verify.mjs',
		'src/test/eda-create-snapshot-verify.mjs',
		'src/test/git-flow-verify.mjs',
		'src/test/verify-iframe-bundle.mjs',
	],

	rules: {
		'no-console': ['warn', { allow: ['log', 'warn', 'error'] }],
	},
});
