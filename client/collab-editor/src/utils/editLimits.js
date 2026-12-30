import { jsonBytes } from "@converge/sync-engine";

/**
 * Long text is cut into messages small enough to send, but a picture cannot be cut: it travels in one message, and the
 * server closes the connection on a message of 1 MB. So it has to be refused before it enters the document.
 */
export const MAX_EMBED_BYTES = 400_000;

export const TOO_LARGE_MESSAGE =
  "That image is too large to add. Please use one smaller than about 300 KB.";

/** True when an edit holds a picture, or formatting, too big to ever reach the server. */
export function isTooLargeToSync(delta) {
  return delta.ops.some((op) => {
    const unsplittable = typeof op.insert === "object" ? op : (op.attributes ?? null);
    return jsonBytes(unsplittable) > MAX_EMBED_BYTES;
  });
}
