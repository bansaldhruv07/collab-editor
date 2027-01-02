import { IconAlert, IconCheck, IconRefresh, IconWifiOff } from "../Icons";
import Button from "../ui/Button";
import Spinner from "../ui/Spinner";

const STATES = {
  saved: { text: "Saved", tone: "success", Icon: IconCheck },
  saving: { text: "Saving...", tone: "muted", busy: true },
  connecting: { text: "Connecting...", tone: "muted", Icon: IconRefresh },
  offline: { text: "Offline, edits kept", tone: "warning", Icon: IconWifiOff },
  reconnecting: { text: "Reconnecting, edits kept", tone: "warning", busy: true },
  recovering: { text: "Adding your earlier changes...", tone: "muted", busy: true },
  failed: { text: "Not saved yet", tone: "danger", Icon: IconAlert },
  signedOut: { text: "Signed out", tone: "danger", Icon: IconAlert },
};

/** Where the person's work stands. Announced politely to screen readers when it changes. */
function SaveStatus({ status, onRetry }) {
  const { text, tone, Icon, busy } = STATES[status] ?? STATES.connecting;
  return (
    <>
      <span className={`cv-chip cv-chip-${tone}`} role="status">
        {busy ? <Spinner size={11} label="" /> : <Icon width={12} height={12} />}
        <span>{text}</span>
      </span>
      {status === "failed" && onRetry && (
        <Button variant="ghost" size="sm" onClick={onRetry}>
          Retry
        </Button>
      )}
    </>
  );
}

export default SaveStatus;
