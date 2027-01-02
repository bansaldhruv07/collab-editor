import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { blocksFor, chooseBlock, matchBlocks, slashQuery, typedSlashAt } from "../../editor/slash";
import { useOverlay } from "./useOverlay";

const MENU_WIDTH = 230;
const MENU_HEIGHT = 340;

/** The list of blocks that opens when "/" is typed. The caret stays in the text; arrows and Enter drive the list. */
function SlashMenu({ quill }) {
  const host = useOverlay(quill);
  const listId = useId();
  const [menu, setMenu] = useState(null); // { start, query, left, top, above }
  const [active, setActive] = useState(0);
  const items = menu?.list ?? [];
  const current = Math.min(active, Math.max(0, items.length - 1));
  // The key listener is added once; it reads which option the arrows are on from here.
  const shown = useRef({ active: 0 });
  useLayoutEffect(() => {
    shown.current = { active: current };
  });
  const start = useRef(null);

  const close = useCallback(() => {
    start.current = null;
    setMenu(null);
  }, []);

  const choose = useCallback(
    (block, at) => {
      close();
      chooseBlock(quill, block, at.start, at.query);
    },
    [quill, close],
  );

  useEffect(() => {
    let timer = 0;
    /** What is typed after the slash, as the editor has it now; null (and closed) if it is no longer a command. */
    const read = () => {
      if (start.current === null) return null;
      const range = quill.getSelection();
      const from = start.current;
      if (!range || range.length || range.index <= from || quill.getFormat(range)["code-block"]) {
        return close();
      }
      const [line] = quill.getLine(from);
      const lineStart = line ? quill.getIndex(line) : from;
      const query = slashQuery(quill.getText(lineStart, range.index - lineStart));
      // It must still be the same slash that was typed, and something must still match.
      if (query === null || range.index - query.length - 1 !== from) return close();
      const list = matchBlocks(query, blocksFor(quill.getFormat(from)));
      return list.length ? { start: from, query, list } : close();
    };
    const update = () => {
      const found = read();
      if (!found) return;
      const bounds = quill.getBounds(found.start);
      const screenY = quill.container.getBoundingClientRect().top + (bounds?.bottom ?? 0);
      const above = screenY + MENU_HEIGHT > window.innerHeight;
      setMenu({
        start: found.start,
        query: found.query,
        list: found.list,
        left: Math.max(
          8,
          Math.min(bounds?.left ?? 0, quill.container.clientWidth - MENU_WIDTH - 8),
        ),
        top: above ? (bounds?.top ?? 0) - 6 : (bounds?.bottom ?? 0) + 6,
        above,
      });
    };
    const onText = (delta, old, source) => {
      if (source !== "user") return;
      const at = typedSlashAt(delta);
      if (at !== null) {
        start.current = at;
        setActive(0);
      }
    };
    const later = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(update, 0);
    };
    const onKey = (event) => {
      if (!["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(event.key)) return;
      // Read afresh: a quick Enter can arrive before the menu has been drawn for the last letter.
      const found = read();
      if (!found) return;
      const index = Math.min(shown.current.active, found.list.length - 1);
      const size = found.list.length;
      if (event.key === "ArrowDown") setActive((index + 1) % size);
      else if (event.key === "ArrowUp") setActive((index - 1 + size) % size);
      else if (event.key === "Escape") close();
      else choose(found.list[index], found);
      // Captured on the way down, so the editor never sees the key.
      event.preventDefault();
      event.stopPropagation();
    };
    const blur = () => close();
    quill.on("text-change", onText);
    quill.on("editor-change", later);
    quill.container.addEventListener("keydown", onKey, true);
    quill.root.addEventListener("blur", blur);
    return () => {
      window.clearTimeout(timer);
      quill.off("text-change", onText);
      quill.off("editor-change", later);
      quill.container.removeEventListener("keydown", onKey, true);
      quill.root.removeEventListener("blur", blur);
    };
  }, [quill, close, choose]);

  // Tell a screen reader which option the arrows are on, without moving the caret.
  useEffect(() => {
    const root = quill.root;
    if (!menu) return undefined;
    // The list scrolls when it is long; keep the chosen one in sight.
    document.getElementById(`${listId}-${String(current)}`)?.scrollIntoView?.({ block: "nearest" });
    root.setAttribute("aria-controls", listId);
    root.setAttribute("aria-activedescendant", `${listId}-${String(current)}`);
    return () => {
      root.removeAttribute("aria-controls");
      root.removeAttribute("aria-activedescendant");
    };
  }, [quill, menu, current, listId]);

  if (!menu) return null;
  return createPortal(
    <ul
      id={listId}
      className="cv-slash anim-fade"
      role="listbox"
      aria-label="Insert a block"
      // Focus stays in the text; this only lets the list count as reachable when it has to scroll.
      tabIndex={0}
      style={{
        left: menu.left,
        top: menu.top,
        transform: menu.above ? "translateY(-100%)" : undefined,
      }}
    >
      {items.map((block, i) => (
        <li
          key={block.id}
          id={`${listId}-${String(i)}`}
          role="option"
          aria-selected={i === current}
          onMouseDown={(event) => {
            event.preventDefault();
            choose(block, menu);
          }}
          onMouseMove={() => setActive(i)}
        >
          {block.label}
        </li>
      ))}
    </ul>,
    host,
  );
}

export default SlashMenu;
