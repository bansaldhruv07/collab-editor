import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initials } from "../../utils/initials";
import Button from "./Button";
import { ConfirmProvider, useConfirm } from "./Confirm";
import Dialog from "./Dialog";
import Input from "./Input";
import Menu from "./Menu";
import Tabs from "./Tabs";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let mounted = [];
function mount(element) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(element));
  mounted.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  return container;
}
afterEach(() => {
  mounted.forEach((unmount) => unmount());
  mounted = [];
});

const click = (el) => act(async () => el.dispatchEvent(new MouseEvent("click", { bubbles: true })));
const press = (key, options = {}) =>
  act(async () => {
    document.activeElement.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options }),
    );
  });
const button = (text) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === text);

function DialogHarness({ onClosed }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      {open && (
        <Dialog
          title="Name it"
          onClose={() => {
            onClosed?.();
            setOpen(false);
          }}
          footer={<button type="button">Save</button>}
        >
          <input aria-label="Name" />
        </Dialog>
      )}
    </>
  );
}

describe("Dialog", () => {
  it("renders on the body, is labelled by its title and focuses the first field", async () => {
    mount(<DialogHarness />);
    button("Open").focus();
    await click(button("Open"));
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog.closest("body > .cv-overlay")).not.toBeNull();
    expect(document.getElementById(dialog.getAttribute("aria-labelledby")).textContent).toBe(
      "Name it",
    );
    expect(document.activeElement.getAttribute("aria-label")).toBe("Name");
  });

  it("keeps Tab inside, closes on Escape and gives the focus back", async () => {
    const onClosed = vi.fn();
    mount(<DialogHarness onClosed={onClosed} />);
    button("Open").focus();
    await click(button("Open"));
    button("Save").focus(); // the last control
    await press("Tab");
    expect(document.activeElement.getAttribute("aria-label")).toBe("Close"); // wrapped to the first
    await press("Tab", { shiftKey: true });
    expect(document.activeElement).toBe(button("Save"));
    await press("Escape");
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(button("Open"));
    expect(document.documentElement.classList.contains("cv-scroll-lock")).toBe(false);
  });

  it("closes on a click outside, but not on a drag that ends outside", async () => {
    const onClosed = vi.fn();
    mount(<DialogHarness onClosed={onClosed} />);
    await click(button("Open"));
    const overlay = document.querySelector(".cv-overlay");
    await act(async () => {
      document.querySelector("input").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    await click(overlay);
    expect(onClosed).not.toHaveBeenCalled();
    await act(async () => {
      overlay.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    await click(overlay);
    expect(onClosed).toHaveBeenCalledTimes(1);
  });
});

describe("useConfirm", () => {
  function Ask({ onAnswer }) {
    const confirm = useConfirm();
    return (
      <button
        type="button"
        onClick={async () =>
          onAnswer(await confirm({ title: "Delete it?", confirmLabel: "Delete", danger: true }))
        }
      >
        Ask
      </button>
    );
  }
  const setup = async () => {
    const onAnswer = vi.fn();
    mount(
      <ConfirmProvider>
        <Ask onAnswer={onAnswer} />
      </ConfirmProvider>,
    );
    await click(button("Ask"));
    return onAnswer;
  };

  it("starts on Cancel, so a stray Enter destroys nothing", async () => {
    await setup();
    expect(document.activeElement).toBe(button("Cancel"));
  });

  it("answers yes only for the confirm button", async () => {
    const onAnswer = await setup();
    await click(button("Delete"));
    expect(onAnswer).toHaveBeenCalledWith(true);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it("answers no on Escape", async () => {
    const onAnswer = await setup();
    await press("Escape");
    expect(onAnswer).toHaveBeenCalledWith(false);
  });
});

describe("Menu", () => {
  const setup = () => {
    const rename = vi.fn();
    const remove = vi.fn();
    const parent = vi.fn();
    mount(
      <div onClick={parent}>
        <Menu
          label="Options"
          items={[
            { label: "Rename", onSelect: rename },
            false,
            { label: "Delete", onSelect: remove, danger: true },
          ]}
          trigger={(props) => <button {...props}>More</button>}
        />
      </div>,
    );
    return { rename, remove, parent };
  };

  it("moves with the arrows, chooses an item and returns to its button", async () => {
    const { rename, remove, parent } = setup();
    button("More").focus();
    await press("ArrowDown");
    expect(document.activeElement.textContent).toBe("Rename");
    await press("ArrowDown");
    expect(document.activeElement.textContent).toBe("Delete");
    await press("ArrowDown"); // wraps
    expect(document.activeElement.textContent).toBe("Rename");
    await click(document.activeElement);
    expect(rename).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();
    expect(parent).not.toHaveBeenCalled(); // does not also open whatever holds the menu
    expect(document.activeElement).toBe(button("More"));
  });

  it("closes on Escape and on a press elsewhere", async () => {
    setup();
    await click(button("More"));
    await press("Escape");
    expect(document.querySelector('[role="menu"]')).toBeNull();
    await click(button("More"));
    await act(async () => {
      document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });
});

describe("Tabs", () => {
  function Harness() {
    const [value, setValue] = useState("a");
    return (
      <Tabs
        label="Views"
        value={value}
        onChange={setValue}
        tabs={[
          { id: "a", label: "All" },
          { id: "b", label: "Mine" },
        ]}
      />
    );
  }
  it("moves with the arrow keys, with only the selected tab in the Tab order", async () => {
    mount(<Harness />);
    button("All").focus();
    await press("ArrowRight");
    expect(button("Mine").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(button("Mine"));
    expect(button("All").tabIndex).toBe(-1);
    await press("ArrowRight"); // wraps
    expect(button("All").getAttribute("aria-selected")).toBe("true");
  });
});

describe("Button and Input", () => {
  it("cannot be pressed twice while loading, and keeps its label", () => {
    const onClick = vi.fn();
    mount(
      <Button loading onClick={onClick}>
        Save
      </Button>,
    );
    expect(button("Save").disabled).toBe(true);
    expect(button("Save").getAttribute("aria-busy")).toBe("true");
  });

  it("ties the label and the error to the field", () => {
    const view = mount(
      <Input label="Email" name="email" error="Invalid email" onChange={() => {}} />,
    );
    const input = view.querySelector("input");
    expect(view.querySelector("label").htmlFor).toBe(input.id);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(input.getAttribute("aria-describedby")).textContent).toBe(
      "Invalid email",
    );
  });
});

describe("initials", () => {
  it("takes up to two letters and survives odd input", () => {
    expect(initials("Maya Rao Iyer")).toBe("MR");
    expect(initials("  sam ")).toBe("S");
    expect(initials("")).toBe("?");
    expect(initials(undefined)).toBe("?");
  });
});
