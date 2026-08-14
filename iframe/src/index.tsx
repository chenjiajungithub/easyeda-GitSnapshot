import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Buffer } from "buffer";
import App from "./App";
import "./index.css";

// Ensure the runtime globals bundled deps expect exist BEFORE any module executes
// its top-level body that might reference them (isomorphic-git / jsonjoy).
window.Buffer = Buffer || (window as unknown as { Buffer?: typeof Buffer }).Buffer;
window.process = (window.process ||
  {
    env: {},
    nextTick(cb: unknown, ..._args: unknown[]) {
      queueMicrotask(() => (cb as () => void)());
    },
    version: "",
    versions: {},
    platform: "browser",
    cwd: () => "/",
    browser: true,
    stdout: { write() {} },
    stderr: { write() {} },
  }) as unknown as NodeJS.Process;

const rootEl = document.getElementById("root") as HTMLElement;
createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>
);
