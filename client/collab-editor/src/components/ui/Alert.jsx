import { IconAlert, IconCheck, IconInfo } from "../Icons";

const ICONS = { error: IconAlert, warning: IconAlert, success: IconCheck, info: IconInfo };

/** An inline message. Errors and warnings interrupt a screen reader; the others wait their turn. */
function Alert({ message, type = "error", children }) {
  if (!message && !children) return null;
  const Icon = ICONS[type] ?? IconInfo;
  const urgent = type === "error" || type === "warning";
  return (
    <div className={`cv-alert cv-alert-${type}`} role={urgent ? "alert" : "status"}>
      <Icon width={16} height={16} />
      <div>
        {message}
        {children}
      </div>
    </div>
  );
}

export default Alert;
