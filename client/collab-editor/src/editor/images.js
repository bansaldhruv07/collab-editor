// Adding pictures to an editor: from the toolbar, the "/" menu, a paste or a drop.
import Quill from "quill";
import { assetRef } from "./assetRefs";
import { IMAGE_TYPES } from "../services/assetService";

const connections = new WeakMap(); // quill -> { upload(file) -> id, onError(message) }

export function connectImages(quill, connection) {
  connections.set(quill, connection);
}

/**
 * Uploads the files and puts them where `range` was. The document goes on changing while a file uploads, so the place
 * is moved along with every change.
 */
export async function addImages(quill, files, range = quill.getSelection(true)) {
  const connection = connections.get(quill);
  if (!connection) return;
  const Delta = Quill.import("delta");
  let at = range.index;
  if (range.length) quill.deleteText(range.index, range.length, "user");
  const follow = (delta) => {
    at = new Delta(delta.ops).transformPosition(at);
  };
  quill.on("text-change", follow);
  try {
    for (const file of files) {
      try {
        const id = await connection.upload(file);
        quill.insertEmbed(at, "image", assetRef(id), "user"); // which moves `at` past the picture
        if (quill.hasFocus()) quill.setSelection(at, 0, "silent");
      } catch (error) {
        connection.onError(error.message);
      }
    }
  } finally {
    quill.off("text-change", follow);
  }
}

/** Asks the person for pictures and adds them at the caret. */
export function chooseImages(quill) {
  if (!connections.has(quill)) return;
  const range = quill.getSelection(true);
  const input = document.createElement("input");
  input.type = "file";
  input.accept = IMAGE_TYPES.join(",");
  input.multiple = true;
  input.addEventListener("change", () => addImages(quill, [...input.files], range));
  input.click();
}
