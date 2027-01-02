import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { useTheme } from "../../context/ThemeContext";
import PresenceAvatars from "../PresenceAvatars";
import Avatar from "../ui/Avatar";
import Button from "../ui/Button";
import IconButton from "../ui/IconButton";
import Menu from "../ui/Menu";
import DocumentTitle from "./DocumentTitle";
import SaveStatus from "./SaveStatus";
import { PANELS } from "./panels";
import {
  IconArrowLeft,
  IconDots,
  IconDownload,
  IconFocus,
  IconMoon,
  IconOutline,
  IconShare,
  IconSun,
  IconWidth,
} from "../Icons";

/** The editor's top bar. On a narrow screen the panel and export buttons move into the "More" menu. */
function EditorHeader({
  headerRef,
  title,
  canRename,
  onRename,
  status,
  onRetry,
  canEdit,
  words,
  people,
  panel,
  onTogglePanel,
  showOutline,
  onToggleOutline,
  pageWidth,
  onCyclePageWidth,
  onFocusMode,
  onExport,
  onShare,
}) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { resolvedTheme, toggleTheme } = useTheme();
  const themeLabel = `Switch to ${resolvedTheme === "dark" ? "light" : "dark"} mode`;

  return (
    <nav ref={headerRef} className="cv-edheader cv-focus-hide" aria-label="Document">
      <div className="cv-edheader-left">
        <IconButton
          label="Back to dashboard"
          variant="ghost"
          tipAlign="start"
          onClick={() => navigate("/dashboard")}
        >
          <IconArrowLeft />
        </IconButton>
        <span className="cv-crumb cv-wide-only">
          <Link to="/dashboard">Documents</Link>
          <span aria-hidden="true">/</span>
        </span>
        <DocumentTitle title={title} canRename={canRename} onRename={onRename} />
        <SaveStatus status={status} onRetry={onRetry} />
        {!canEdit && (
          <span className="cv-chip cv-chip-muted" title="Shared with you to read only">
            View only
          </span>
        )}
        <span className="cv-words cv-wide-only">{words} words</span>
      </div>

      <div className="cv-edheader-tools">
        <PresenceAvatars users={people} currentUserId={user?._id} />
        <IconButton label="Outline" pressed={showOutline} onClick={onToggleOutline}>
          <IconOutline width={16} height={16} />
        </IconButton>
        <IconButton
          className="cv-wide-only"
          label={`Page width: ${pageWidth}`}
          onClick={onCyclePageWidth}
        >
          <IconWidth width={16} height={16} />
        </IconButton>
        <IconButton className="cv-wide-only" label="Focus mode" onClick={onFocusMode}>
          <IconFocus width={16} height={16} />
        </IconButton>
        <IconButton label={themeLabel} tipAlign="end" onClick={toggleTheme}>
          <span key={resolvedTheme} className="cv-theme-icon">
            {resolvedTheme === "dark" ? (
              <IconSun width={16} height={16} />
            ) : (
              <IconMoon width={16} height={16} />
            )}
          </span>
        </IconButton>

        <div className="cv-wide-only cv-toolgroup">
          {PANELS.map(({ id, label, Icon }) => (
            <Button
              key={id}
              variant="ghost"
              size="sm"
              aria-pressed={panel === id}
              onClick={() => onTogglePanel(id)}
            >
              <Icon width={15} height={15} />
              <span className="cv-toollabel">{label}</span>
            </Button>
          ))}
          <Button variant="ghost" size="sm" onClick={onExport}>
            <IconDownload width={15} height={15} />
            <span className="cv-toollabel">Export</span>
          </Button>
        </div>

        <Menu
          className="cv-narrow-only"
          label="More"
          items={[
            ...PANELS.map(({ id, label, Icon }) => ({
              label,
              icon: <Icon width={16} height={16} />,
              onSelect: () => onTogglePanel(id),
            })),
            {
              label: "Export",
              icon: <IconDownload width={16} height={16} />,
              onSelect: onExport,
            },
          ]}
          trigger={(props) => (
            <button {...props} className="cv-iconbtn" aria-label="More">
              <IconDots width={16} height={16} />
            </button>
          )}
        />

        <Button size="sm" onClick={onShare}>
          <IconShare width={15} height={15} />
          Share
        </Button>
        <Avatar className="cv-wide-only" name={user?.name} />
      </div>
    </nav>
  );
}

export default EditorHeader;
