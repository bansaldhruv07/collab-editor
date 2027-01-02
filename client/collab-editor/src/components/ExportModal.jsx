import { useState } from "react";
import exportService from "../services/exportService";
import Button from "./ui/Button";
import Dialog from "./ui/Dialog";
import { useToast } from "./ui/Toast";
import { IconBraces, IconGlobe, IconPencil, IconTextLines } from "./Icons";
const EXPORT_OPTIONS = [
  {
    id: "text",
    label: "Plain text",
    extension: ".txt",
    Icon: IconTextLines,
    description: "Simple text without formatting",
  },
  {
    id: "markdown",
    label: "Markdown",
    extension: ".md",
    Icon: IconPencil,
    description: "Formatted text for developers",
  },
  {
    id: "html",
    label: "HTML",
    extension: ".html",
    Icon: IconGlobe,
    description: "Full webpage with styles",
  },
  {
    id: "json",
    label: "JSON (Delta)",
    extension: ".json",
    Icon: IconBraces,
    description: "Raw editor format for re-import",
  },
];
function ExportModal({ title, quill, onClose }) {
  const [selected, setSelected] = useState("markdown");
  const [exporting, setExporting] = useState(false);
  const { addToast } = useToast();
  const handleExport = async () => {
    if (!quill) {
      addToast("Editor not ready", "error");
      return;
    }
    try {
      setExporting(true);
      switch (selected) {
        case "text":
          await exportService.exportAsText(title, quill);
          break;
        case "markdown":
          await exportService.exportAsMarkdown(title, quill);
          break;
        case "html":
          await exportService.exportAsHTML(title, quill);
          break;
        case "json":
          await exportService.exportAsJSON(title, quill);
          break;
        default:
          break;
      }
      addToast("Download started", "success");
      onClose();
    } catch {
      addToast("Export failed", "error");
    } finally {
      setExporting(false);
    }
  };
  const selectedOption = EXPORT_OPTIONS.find((o) => o.id === selected);
  const fileName = title
    .replace(/[^a-zA-Z0-9\s-_]/g, "")
    .replace(/\s+/g, "-")
    .toLowerCase()
    .slice(0, 30);
  return (
    <Dialog
      title="Export document"
      description={`Download "${title}" in the format you need`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleExport} loading={exporting}>
            Download {selectedOption?.extension}
          </Button>
        </>
      }
    >
      <fieldset className="cv-choices">
        <legend className="cv-sr-only">Format</legend>
        {EXPORT_OPTIONS.map(({ id, label, description, Icon }) => (
          <label key={id} className="cv-choice">
            <input
              type="radio"
              name="export-format"
              checked={selected === id}
              onChange={() => setSelected(id)}
              data-autofocus={selected === id ? true : undefined}
            />
            <Icon />
            <strong>{label}</strong>
            <span>{description}</span>
          </label>
        ))}
      </fieldset>
      <p className="cv-note cv-section">
        File: {fileName}
        {selectedOption?.extension}
      </p>
    </Dialog>
  );
}
export default ExportModal;
