// Minimal url shim for the browser sandbox. isomorphic-git may import node:url
// for file-path handling that we never exercise in the iframe; provide a safe
// URL object-backed implementation.
export function fileURLToPath(url: string | URL): string {
  const u = new URL(String(url));
  return u.pathname;
}

export const pathToFileURL = (path: string): URL => new URL(`file://${path}`);

export default { fileURLToPath, pathToFileURL };
