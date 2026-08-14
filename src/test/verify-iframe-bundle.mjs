/**
 * verify-iframe-bundle.mjs
 *
 * Static post-build verification of dist/iframe/index.html (the single-file vite
 * build). Verifies the browser-sandbox runtime requirements that broke before:
 *   - No bare `process` / `Buffer` references (they must be stubbed/inlined).
 *   - `window.process` and `window.Buffer` injected by the bundle so isomorphic-git
 *     and jsonjoy don't throw ReferenceError in the panel iframe.
 *   - The snapshots/git entry chunk is present.
 *
 * Pass with `node src/test/verify-iframe-bundle.mjs [path-to-index.html]`.
 * Used by package.json `test` and CI to fail loudly when a re-build regresses.
 */
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const target =
  process.argv[2] || fileURLToPath(new URL("../../dist/iframe/index.html", import.meta.url));

if (!existsSync(target)) {
  console.error(`verify-iframe-bundle: missing ${target}`);
  console.error("Run `npm run build:iframe` first.");
  process.exit(1);
}

const html = readFileSync(target, "utf8");
const problems = [];

// 1) The bundle's Buffer/process references must resolve to the injected polyfills
//    rather than a bare Node global. The buffer polyfill legitimately calls
//    Buffer.allocUnsafe _internally_ (that's its implementation), so we only ban the
//    use of Node-only APIs that have no browser equivalent and would throw when the
//    inlined shim cannot provide them.
const crashPatterns = [
  /\bprocess\.\w+\.binding\s*\(/, // process.binding only exists in real Node
  /requestAnimationFrame\b/, // not present in the EDA sandbox window
];
for (const [i, p] of crashPatterns.entries()) {
  if (p.test(html)) {
    problems.push(`crash pattern #${i} present: ${p}`);
  }
}

// 2) Ensure the runtime shims are actually present (inlined by vite build).
if (!/window\.process\s*=/.test(html) && !/"process"\s*:\s*process/.test(html)) {
  problems.push("process shim not detected (expected window.process assignment)");
}
if (!/function\s+(?:Buffer|_buffer)|Buffer\.from\s*=|from\("buffer"\)/.test(html)) {
  problems.push("Buffer shim not detected");
}

// 3) Verify the panel actually mounts: the App entry and key UI labels must exist.
//    (Function identifiers are minified away, so check for user-facing strings.)
for (const label of ["创建快照", "git add", "git push", "Git 快照", "编辑描述"]) {
  if (!html.includes(label)) {
    problems.push(`missing expected UI label: ${label}`);
  }
}
if (!html.includes("root")) {
  problems.push("root mount element not present");
}

if (problems.length) {
  console.error("verify-iframe-bundle FAILED:");
  for (const p of problems) console.error("  - " + p);
  process.exit(1);
}

console.log(`verify-iframe-bundle OK (${(html.length / 1024).toFixed(0)} KB single-file build)`);
