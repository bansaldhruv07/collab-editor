import { IconAlert, IconCheck, IconRefresh, IconWifiOff } from "../Icons";
import Spinner from "../ui/Spinner";

const STATES = {
  saved: { text: "Saved", tone: "success", Icon: IconCheck },
  saving: { text: "Saving...", tone: "muted", busy: true },
  connecting: { text: "Connecting...", tone: "muted", Icon: IconRefresh },
  offline: { text: "Offline, edits kept", tone: "warning", Icon: IconWifiOff },
  signedOut: { text: "Signed out", tone: "danger", Icon: IconAlert },
};

/** Where the person's work stands. Announced politely to screen readers when it changes. */
function SaveStatus({ status }) {
  const { text, tone, Icon, busy } = STATES[status] ?? STATES.connecting;
  return (
    <span className={`cv-chip cv-chip-${tone}`} role="status">
      {busy ? <Spinner size={11} label="" /> : <Icon width={12} height={12} />}
      <span>{text}</span>
    </span>
  );
}

export default SaveStatus;
