import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import IconButton from "./IconButton";
import { IconClose } from "../Icons";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Open dialogs, newest last: only the top one answers Escape and holds the focus.
const stack = [];

/**
 * A modal dialog: rendered on <body>, keeps keyboard focus inside, closes on Escape or a click outside, and gives the
 * focus back to whatever opened it. On a narrow screen it becomes a sheet at the bottom.
 */
function Dialog({
  title,
  description,
  onClose,
  children,
  footer,
  size = "md",
  closeLabel = "Close",
  className = "",
  alert = false,
  bare = false,
}) {
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  const pressedOutside = useRef(false);

  useEffect(() => {
    const panel = panelRef.current;
    const opener = document.activeElement;
    stack.push(panel);
    // On <html>, not <body>: locking <body> turns it into its own scroll box and the sticky sidebar jumps away.
    document.documentElement.classList.add("cv-scroll-lock");
    // An element marked data-autofocus wins; otherwise the first thing in the body, not the close button.
    const target =
      panel.querySelector("[data-autofocus]") ||
      panel.querySelector(`:is(.cv-dialog-body, .cv-dialog-bare) :is(${FOCUSABLE})`) ||
      panel.querySelector(`.cv-dialog-foot :is(${FOCUSABLE})`) ||
      panel;
    target.focus();

    const onKey = (e) => {
      if (stack[stack.length - 1] !== panel) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const items = [...panel.querySelectorAll(FOCUSABLE)];
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const outside = !panel.contains(document.activeElement);
      if (
        e.shiftKey &&
        (document.activeElement === first || outside || document.activeElement === panel)
      ) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || outside)) {
        e.preventDefault();
        first.focus();
      }
    };
    // Capture phase, so page-level shortcuts (Escape leaves focus mode, and so on) do not also fire.
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      stack.splice(stack.indexOf(panel), 1);
      if (stack.length === 0) document.documentElement.classList.remove("cv-scroll-lock");
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  return createPortal(
    <div
      className={`cv-overlay${bare ? " cv-overlay-top" : ""}`}
      // Close only when the press both started and ended outside, so selecting text by dragging does not close it.
      onMouseDown={(e) => {
        pressedOutside.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (pressedOutside.current && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className={`cv-dialog cv-dialog-${size} ${className}`.trim()}
        role={alert ? "alertdialog" : "dialog"}
        aria-modal="true"
        aria-labelledby={bare ? undefined : titleId}
        aria-label={bare ? title : undefined}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
      >
        {!bare && (
          <header className="cv-dialog-head">
            <div>
              <h2 id={titleId}>{title}</h2>
              {description && <p id={descriptionId}>{description}</p>}
            </div>
            <IconButton label={closeLabel} variant="ghost" tipAlign="end" onClick={onClose}>
              <IconClose width={18} height={18} />
            </IconButton>
          </header>
        )}
        {children && <div className={bare ? "cv-dialog-bare" : "cv-dialog-body"}>{children}</div>}
        {footer && <footer className="cv-dialog-foot">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

export default Dialog;
