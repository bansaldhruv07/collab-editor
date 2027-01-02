import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useFolders } from "../../context/FoldersContext";
import { flattenFolders } from "../../utils/folderTree";
import IconButton from "../ui/IconButton";
import FolderNameDialog from "./FolderNameDialog";
import { IconFolder, IconPlus } from "../Icons";

/** The folder tree in the sidebar, with a button to make a folder. */
function SidebarFolders({ activeId }) {
  const { folders, status, create, reload } = useFolders();
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();

  return (
    <div className="cv-folders">
      <div className="cv-folders-head">
        <span className="cv-nav-label" id="cv-folders-label">
          Folders
        </span>
        <IconButton label="New folder" variant="ghost" onClick={() => setCreating(true)}>
          <IconPlus width={15} height={15} />
        </IconButton>
      </div>
      <ul aria-labelledby="cv-folders-label">
        {flattenFolders(folders).map(({ folder, depth }) => (
          <li key={folder._id}>
            <button
              type="button"
              className="cv-navlink"
              style={{ "--depth": depth }}
              aria-current={folder._id === activeId ? "page" : undefined}
              onClick={() => navigate(`/dashboard?folder=${folder._id}`)}
            >
              <IconFolder />
              <span className="cv-folder-name">{folder.name}</span>
              {folder.documents > 0 && <span className="cv-count">{folder.documents}</span>}
            </button>
          </li>
        ))}
      </ul>
      {status === "ready" && folders.length === 0 && (
        <p className="cv-folders-note">None yet. Folders keep your own documents in order.</p>
      )}
      {status === "error" && (
        <p className="cv-folders-note">
          Folders did not load.{" "}
          <button type="button" className="cv-link" onClick={reload}>
            Try again
          </button>
        </p>
      )}
      {creating && (
        <FolderNameDialog
          title="New folder"
          confirmLabel="Create folder"
          onClose={() => setCreating(false)}
          onSubmit={async (name) => {
            const folder = await create(name, null);
            navigate(`/dashboard?folder=${folder._id}`);
          }}
        />
      )}
    </div>
  );
}

export default SidebarFolders;
