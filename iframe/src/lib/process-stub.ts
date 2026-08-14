// Minimal `process` shim for the EasyEDA Pro browser sandbox.
// Some bundled libraries (jsonjoy/schema-typed, isomorphic-git) reference the
// `process` free-var expecting Node's env/nextTick. We provide a harmless stand-in.
const processStub: NodeJS.Process = {
  env: {},
  nextTick(cb: () => void, ..._args: unknown[]) {
    queueMicrotask(() => cb());
  },
  version: "",
  versions: {},
  platform: "browser",
  cwd: () => "/",
  browser: true,
  stderr: { write() {} },
  stdout: { write() {} },
} as unknown as NodeJS.Process;

export default processStub;
export { processStub };
