import { useEffect, useId, useRef, useState } from "react";

/**
 * A button that opens a short list of actions, usable with the keyboard: arrows move, Enter chooses, Escape closes and
 * returns to the button. `trigger` receives the props the button needs. Items: { label, icon, onSelect, danger }.
 */
function Menu({ trigger, items, align = "end", side = "bottom", label, className = "" }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const listRef = useRef(null);
  const buttonRef = useRef(null);
  const listId = useId();
  const shown = items.filter(Boolean);

  const entries = () => [...(listRef.current?.querySelectorAll("[role=menuitem]") ?? [])];
  const close = (refocus) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return undefined;
    entries()[0]?.focus();
    const onDown = (e) => {
      if (!rootRef.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const onKeyDown = (e) => {
    if (!open) {
      if (e.key === "ArrowDown" && e.target === buttonRef.current) {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    const list = entries();
    const index = list.indexOf(document.activeElement);
    const moves = {
      ArrowDown: (index + 1) % list.length,
      ArrowUp: (index - 1 + list.length) % list.length,
      Home: 0,
      End: list.length - 1,
    };
    if (e.key in moves) {
      e.preventDefault();
      list[moves[e.key]]?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  };

  return (
    <div
      ref={rootRef}
      className={`cv-menu-root ${className}`.trim()}
      onKeyDown={onKeyDown}
      // Menus sit inside clickable things (a document card): using one must not also open the thing.
      onClick={(e) => e.stopPropagation()}
    >
      {trigger({
        ref: buttonRef,
        type: "button",
        "aria-haspopup": "menu",
        "aria-expanded": open,
        "aria-controls": open ? listId : undefined,
        onClick: () => setOpen((v) => !v),
      })}
      {open && (
        <div
          ref={listRef}
          id={listId}
          role="menu"
          aria-label={label}
          className={`cv-menu cv-menu-${align} cv-menu-${side}`}
        >
          {shown.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              tabIndex={-1}
              className={item.danger ? "cv-danger" : undefined}
              onClick={() => {
                close(true);
                item.onSelect();
              }}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default Menu;
