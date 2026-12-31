import { useEffect } from "react";
import Avatar from "./ui/Avatar";

function Alert({ alert, onDismiss }) {
  useEffect(() => {
    const timer = setTimeout(() => onDismiss(alert.id), 3500);
    return () => clearTimeout(timer);
  }, [alert.id, onDismiss]);
  return (
    <button type="button" className="cv-joinalert" onClick={() => onDismiss(alert.id)}>
      <Avatar name={alert.name} color={alert.color} size={28} />
      <span>
        <strong>{alert.name}</strong>
        <small>{alert.type === "join" ? "joined the document" : "left the document"}</small>
      </span>
    </button>
  );
}

/** A short note when someone arrives or leaves. */
function CollaboratorAlert({ alerts, onDismiss }) {
  return (
    <div className="cv-joinalerts" role="status">
      {alerts.map((alert) => (
        <Alert key={alert.id} alert={alert} onDismiss={onDismiss} />
      ))}
    </div>
  );
}
export default CollaboratorAlert;
