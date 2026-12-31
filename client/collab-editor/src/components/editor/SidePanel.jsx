import IconButton from "../ui/IconButton";
import Tabs from "../ui/Tabs";
import { IconClose } from "../Icons";
import { PANELS } from "./panels";

/** The one panel beside the document: a tab per view, so there is never more than one thing open there. */
function SidePanel({ panel, onChange, onClose, children }) {
  return (
    <aside
      className="cv-panel"
      aria-label="Document panel"
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <div className="cv-panel-head">
        <Tabs
          label="Panel"
          idPrefix="cv-panel"
          value={panel}
          onChange={onChange}
          tabs={PANELS.map(({ id, label }) => ({ id, label }))}
        />
        <IconButton label="Close panel" variant="ghost" tipAlign="end" onClick={onClose}>
          <IconClose width={18} height={18} />
        </IconButton>
      </div>
      <div
        className="cv-panel-body"
        role="tabpanel"
        id="cv-panel-panel"
        aria-labelledby={`cv-panel-${panel}`}
      >
        {children}
      </div>
    </aside>
  );
}

export default SidePanel;
