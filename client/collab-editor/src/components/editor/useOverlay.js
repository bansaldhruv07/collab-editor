import { useEffect, useState } from "react";

/** A node inside the editor's container to draw on, so that positions from quill.getBounds apply to it directly. */
export function useOverlay(quill) {
  const [host] = useState(() => {
    const node = document.createElement("div");
    node.className = "ql-snow cv-editor-layer";
    return node;
  });
  useEffect(() => {
    quill.container.appendChild(host);
    return () => host.remove();
  }, [quill, host]);
  return host;
}
