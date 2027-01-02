import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Quill from "quill";
import { useOverlay } from "./useOverlay";

const SIZES = [
  ["25%", "Small"],
  ["50%", "Medium"],
  ["75%", "Large"],
  [null, "Original"],
];
const PANEL_WIDTH = 270;

/** Size, alternative text and removal for the picture that was clicked or selected. */
function ImagePanel({ quill }) {
  const host = useOverlay(quill);
  const [target, setTarget] = useState(null); // { img, left, top, width }
  const [alt, setAlt] = useState("");

  useEffect(() => {
    let timer = 0;
    let picked = null; // the <img> the panel is about
    const show = (img) => {
      picked = img;
      if (!img || !img.isConnected || !quill.isEnabled()) {
        picked = null;
        return setTarget(null);
      }
      const container = quill.container.getBoundingClientRect();
      const box = img.getBoundingClientRect();
      const left = Math.max(
        8,
        Math.min(box.left - container.left, quill.container.clientWidth - PANEL_WIDTH - 8),
      );
      const top = box.bottom - container.top + 8;
      return setTarget({ img, left, top, width: img.getAttribute("width") });
    };
    const select = (img) => {
      if (img && img !== picked) setAlt(img.getAttribute("alt") ?? "");
      return show(img);
    };
    const click = (event) => {
      if (event.target.tagName !== "IMG" || !quill.isEnabled()) return;
      const blot = Quill.find(event.target);
      if (blot) quill.setSelection(quill.getIndex(blot), 1, "user");
    };
    const update = () => {
      // No selection: focus is elsewhere, perhaps in the panel's own text box. Keep showing what was picked.
      const range = quill.hasFocus() ? quill.getSelection() : null;
      if (!range) return show(picked);
      const [leaf] = range.length === 1 ? quill.getLeaf(range.index + 1) : [null];
      return select(leaf?.domNode?.tagName === "IMG" ? leaf.domNode : null);
    };
    const later = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(update, 0);
    };
    const escape = (event) => {
      if (event.key === "Escape") show(null);
    };
    quill.on("editor-change", later);
    quill.root.addEventListener("click", click);
    quill.root.addEventListener("keydown", escape);
    // A picture arrives after its place in the text does; the panel sits under it, so follow it when it grows.
    quill.root.addEventListener("load", later, true);
    return () => {
      window.clearTimeout(timer);
      quill.off("editor-change", later);
      quill.root.removeEventListener("click", click);
      quill.root.removeEventListener("keydown", escape);
      quill.root.removeEventListener("load", later, true);
    };
  }, [quill]);

  if (!target) return null;

  /** Where the picture is now: other people's edits may have moved it since it was picked. */
  const index = () => {
    const blot = target.img.isConnected ? Quill.find(target.img) : null;
    return blot ? quill.getIndex(blot) : null;
  };
  const format = (name, value) => {
    const at = index();
    if (at !== null) quill.formatText(at, 1, name, value || false, "user");
  };
  const remove = () => {
    const at = index();
    if (at !== null) quill.deleteText(at, 1, "user");
    setTarget(null);
  };

  return createPortal(
    <div
      className="cv-imagepanel anim-fade"
      role="group"
      aria-label="Image settings"
      style={{ left: target.left, top: target.top }}
    >
      <div className="cv-imagepanel-sizes">
        {SIZES.map(([width, label]) => (
          <button
            key={label}
            type="button"
            aria-pressed={(target.width ?? null) === width}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => format("width", width)}
          >
            {label}
          </button>
        ))}
      </div>
      <form
        className="cv-imagepanel-row"
        onSubmit={(event) => {
          event.preventDefault();
          format("alt", alt.trim());
        }}
      >
        <input
          aria-label="Alternative text"
          placeholder="Describe the image"
          value={alt}
          maxLength={500}
          onChange={(event) => setAlt(event.target.value)}
        />
        <button type="submit">Save</button>
      </form>
      <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={remove}>
        Remove image
      </button>
    </div>,
    host,
  );
}

export default ImagePanel;
