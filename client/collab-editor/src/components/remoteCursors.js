/**
 * Where a remote person's caret or selection lands after `delta` is applied to the document.
 * `delta` is a quill-delta Delta. Positions are moved the same way the sync engine moves text.
 */
export function transformRange(range, delta) {
  const start = delta.transformPosition(range.index);
  const end = delta.transformPosition(range.index + range.length);
  return { index: start, length: Math.max(0, end - start) };
}

const LABEL_STYLE = `
  position: absolute;
  background: COLOR;
  color: white;
  white-space: nowrap;
  pointer-events: none;
  font-family: sans-serif;
`;

function makeLabel(text, color, { top, fontSize, padding, radius }) {
  const label = document.createElement("div");
  label.textContent = text; // textContent, never innerHTML: names come from other users
  label.style.cssText = `${LABEL_STYLE.replace("COLOR", color)}
    top: ${top}px; left: 0; font-size: ${fontSize}px; padding: ${padding}; border-radius: ${radius}px;`;
  return label;
}

/**
 * Draws other people's carets and selections in a layer that sits NEXT TO Quill's editable area, not inside it.
 * (Elements inside the editable area can be mistaken by Quill for document content.)
 * It remembers each person's range and moves it whenever the document changes, so carets follow the text.
 */
export class RemoteCursorLayer {
  #quill;
  #layer;
  #cursors = new Map();
  #selections = new Map();
  #onScroll = () => {
    this.render();
  };

  constructor(quill) {
    this.#quill = quill;
    this.#layer = document.createElement("div");
    this.#layer.className = "remote-cursor-layer";
    this.#layer.setAttribute("aria-hidden", "true");
    this.#layer.style.cssText =
      "position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:5;";
    quill.container.appendChild(this.#layer);
    quill.root.addEventListener("scroll", this.#onScroll);
  }

  setCursor(userId, range, color, name) {
    if (range) this.#cursors.set(userId, { range, color, name });
    else this.#cursors.delete(userId);
    this.render();
  }

  setSelection(userId, range, color, name) {
    if (range && range.length > 0) this.#selections.set(userId, { range, color, name });
    else this.#selections.delete(userId);
    this.render();
  }

  /** Call after every change to the document, from any source, so ranges follow the text. */
  follow(delta) {
    for (const entry of [...this.#cursors.values(), ...this.#selections.values()]) {
      entry.range = transformRange(entry.range, delta);
    }
    this.render();
  }

  render() {
    this.#layer.replaceChildren();
    for (const [userId, { range, color, name }] of this.#selections) {
      this.#drawSelection(userId, range, color, name);
    }
    for (const [userId, { range, color, name }] of this.#cursors) {
      this.#drawCursor(userId, range, color, name);
    }
  }

  destroy() {
    this.#quill.root.removeEventListener("scroll", this.#onScroll);
    this.#layer.remove();
  }

  #bounds(index) {
    try {
      return this.#quill.getBounds(index);
    } catch {
      return null; // a stale index mid-update: skip this frame
    }
  }

  #drawCursor(userId, range, color, name) {
    const bounds = this.#bounds(range.index);
    if (!bounds) return;
    const cursor = document.createElement("div");
    cursor.setAttribute("data-cursor-id", userId);
    cursor.style.cssText = `position:absolute;left:${bounds.left}px;top:${bounds.top}px;height:${bounds.height}px;width:2px;background:${color};pointer-events:none;`;
    cursor.appendChild(
      makeLabel(name, color, { top: -20, fontSize: 11, padding: "2px 6px", radius: 4 }),
    );
    this.#layer.appendChild(cursor);
  }

  #drawSelection(userId, range, color, name) {
    const start = this.#bounds(range.index);
    const end = this.#bounds(range.index + range.length);
    if (!start || !end) return;
    const sameLine = start.top === end.top;
    const width = sameLine ? end.left - start.left : this.#quill.root.offsetWidth;
    const height = end.top - start.top + end.height;
    const box = document.createElement("div");
    box.setAttribute("data-selection-id", userId);
    box.style.cssText = `position:absolute;top:${Math.min(start.top, end.top)}px;left:${sameLine ? start.left : 0}px;width:${Math.max(width, 20)}px;height:${Math.max(height, start.height)}px;background:${color}26;border:1px solid ${color}60;border-radius:2px;pointer-events:none;`;
    box.appendChild(
      makeLabel(name, color, { top: -18, fontSize: 10, padding: "1px 5px", radius: 3 }),
    );
    this.#layer.appendChild(box);
  }
}
