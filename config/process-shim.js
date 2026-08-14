// EasyEDA 扩展沙盒无 Node 全局 process，此处注入最小 process shim。
// 注意：本文件刻意使用 ES5 语法 + 单引号（Windows 下 esbuild CLI 的
// --banner:js 参数不能包含双引号，否则会被拆分成多个输入文件）。
// 首语句必须是 'use strict';（保持 bundle 严格模式，避免 esbuild 自带的
// "use strict" 被降级为普通表达式）。
(function (global) {
  'use strict';
  var p = {
    platform: 'browser',
    env: {},
    versions: {},
    arch: 'x64',
    nextTick: function (cb) {
      var args = Array.prototype.slice.call(arguments, 1);
      if (typeof queueMicrotask === 'function') {
        queueMicrotask(function () {
          cb.apply(null, args);
        });
      } else {
        setTimeout(function () {
          cb.apply(null, args);
        }, 0);
      }
    },
    cwd: function () {
      return '/';
    },
    chdir: function () {},
    getuid: function () {
      return 0;
    },
    getgid: function () {
      return 0;
    },
    umask: function () {
      return 0o22;
    },
    hrtime: function (previous) {
      var now = Date.now() * 1000;
      var seconds = Math.floor(now / 1e9);
      var nanos = now % 1e9;
      if (previous) {
        seconds -= previous[0];
        nanos -= previous[1];
        if (nanos < 0) {
          seconds -= 1;
          nanos += 1e9;
        }
      }
      return [seconds, nanos];
    },
    exit: function (code) {
      // 沙盒中无法真正退出进程，仅记录
      if (typeof console !== 'undefined') {
        console.warn('[process-shim] process.exit(' + code + ') called');
      }
    },
    stdout: {
      write: function () {},
      isTTY: false,
    },
    stderr: {
      write: function () {},
      isTTY: false,
    },
    stdin: {
      isTTY: false,
      on: function () {},
    },
    on: function () {},
    once: function () {},
    off: function () {},
    removeListener: function () {},
    removeAllListeners: function () {},
    listeners: function () {
      return [];
    },
    emit: function () {
      return false;
    },
    prependListener: function () {},
    prependOnceListener: function () {},
    setMaxListeners: function () {},
    getMaxListeners: function () {
      return 10;
    },
    hasListener: function () {
      return false;
    },
    domain: undefined,
  };
  if (typeof global !== 'undefined') {
    global.process = p;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this));
