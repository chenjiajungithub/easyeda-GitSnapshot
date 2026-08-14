import { Buffer } from "buffer";

// Re-export the Buffer implementation from the `buffer` npm package so that
// node:buffer imports inside dependencies resolve to a real Buffer.
export { Buffer };
