import { useState } from "react";
import templates from "../data/templates";
import Button from "./ui/Button";
import Dialog from "./ui/Dialog";
import Tabs from "./ui/Tabs";
import { IconBulb, IconChart, IconClipboard, IconCode, IconDocs, IconRocket } from "./Icons";

const ICONS = {
  blank: IconDocs,
  clipboard: IconClipboard,
  rocket: IconRocket,
  chart: IconChart,
  code: IconCode,
  bulb: IconBulb,
};
const CATEGORIES = ["All", ...new Set(templates.map((t) => t.category))].map((id) => ({
  id,
  label: id,
}));

function TemplatePicker({ onSelect, onClose }) {
  const [selectedId, setSelectedId] = useState("blank");
  const [category, setCategory] = useState("All");
  const [creating, setCreating] = useState(false);
  const shown = category === "All" ? templates : templates.filter((t) => t.category === category);
  const selected = templates.find((t) => t.id === selectedId);

  const use = async () => {
    setCreating(true);
    try {
      await onSelect(selected);
    } finally {
      setCreating(false);
    }
  };

  return (
    <Dialog
      size="lg"
      title="Choose a template"
      description="Start with a structured outline or begin from scratch"
      closeLabel="Close templates"
      onClose={onClose}
      footer={
        <>
          <span className="cv-note cv-foot-note">{selected?.name} selected</span>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={use} loading={creating}>
            Use template
          </Button>
        </>
      }
    >
      <Tabs
        label="Template category"
        idPrefix="cv-template"
        tabs={CATEGORIES}
        value={category}
        onChange={setCategory}
      />
      <fieldset className="cv-choices cv-section" id="cv-template-panel" aria-label="Templates">
        {shown.map((template) => {
          const Icon = ICONS[template.icon] ?? IconDocs;
          return (
            <label key={template.id} className="cv-choice">
              <input
                type="radio"
                name="template"
                checked={selectedId === template.id}
                onChange={() => setSelectedId(template.id)}
                data-autofocus={selectedId === template.id ? true : undefined}
              />
              <Icon width={24} height={24} />
              <strong>{template.name}</strong>
              <span>{template.description}</span>
            </label>
          );
        })}
      </fieldset>
    </Dialog>
  );
}

export default TemplatePicker;
