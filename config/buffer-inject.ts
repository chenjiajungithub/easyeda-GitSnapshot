/**
 * Buffer 注入模块（esbuild inject）
 *
 * isomorphic-git 等库内部以自由变量方式引用 `Buffer`，浏览器沙盒无 Node
 * 全局 Buffer。通过 esbuild `inject` 将本模块导出替换为全局引用，
 * 使 bundle 中所有裸 `Buffer` 引用指向 node:buffer 的 polyfill。
 */
import { Buffer } from 'node:buffer';

export { Buffer };
