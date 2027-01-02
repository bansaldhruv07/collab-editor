import { describe, it, expect, afterEach } from "vitest";
import Quill from "quill";
import "./formats";
import "../test/layoutStubs";
import { EDITOR_SHORTCUTS, bindShortcuts, shortcutFor, shortcutHint } from "./shortcuts";

const press = (shortcut, extra = {}) => ({
  ctrlKey: true,
  metaKey: false,
  shiftKey: shortcut.keys.includes("Shift"),
  altKey: shortcut.keys.includes("Alt"),
  code: shortcut.code,
  ...extra,
});

describe("editor shortcuts", () => {
  let quill;
  afterEach(() => quill?.container.remove());

  it("finds each listed shortcut from its own key press, so no two clash", () => {
    for (const shortcut of EDITOR_SHORTCUTS.filter((s) => s.run)) {
      expect(shortcutFor(press(shortcut))).toBe(shortcut);
    }
  });

  it("leaves typing alone, including AltGr characters", () => {
    const heading = EDITOR_SHORTCUTS.find((s) => s.id === "heading2");
    expect(shortcutFor(press(heading, { ctrlKey: false }))).toBeNull();
    expect(
      shortcutFor(press(heading, { getModifierState: (key) => key === "AltGraph" })),
    ).toBeNull();
    expect(shortcutHint("heading2")).toBe("Ctrl+Alt+2");
  });

  it("formats the line and keeps the key from the rest of the page", () => {
    const host = document.body.appendChild(document.createElement("div"));
    quill = new Quill(host, { modules: { toolbar: false } });
    quill.setText("one\n");
    quill.setSelection(0, 0);
    bindShortcuts(quill);
    let reachedWindow = false;
    const listener = () => (reachedWindow = true);
    window.addEventListener("keydown", listener);
    const event = new KeyboardEvent("keydown", {
      key: "*",
      code: "Digit8",
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    quill.root.dispatchEvent(event);
    window.removeEventListener("keydown", listener);
    expect(quill.getFormat().list).toBe("bullet");
    expect(event.defaultPrevented).toBe(true);
    expect(reachedWindow).toBe(false);
  });
});
