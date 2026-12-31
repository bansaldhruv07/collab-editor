// Quill names its toolbar buttons but not its drop-down pickers, which a screen reader then reads as empty buttons.

const PICKERS = {
  "ql-header": {
    name: "Paragraph style",
    option: (value) => (value ? `Heading ${value}` : "Normal text"),
  },
  "ql-color": {
    name: "Text color",
    option: (value) => (value ? `Text color ${value}` : "Default text color"),
  },
  "ql-background": {
    name: "Highlight color",
    option: (value) => (value ? `Highlight color ${value}` : "No highlight"),
  },
};

export function labelToolbar(toolbar) {
  for (const [className, { name, option }] of Object.entries(PICKERS)) {
    const picker = toolbar.querySelector(`.ql-picker.${className}`);
    if (!picker) continue;
    picker.querySelector(".ql-picker-label")?.setAttribute("aria-label", name);
    for (const item of picker.querySelectorAll(".ql-picker-item")) {
      item.setAttribute("aria-label", option(item.getAttribute("data-value")));
    }
  }
}
