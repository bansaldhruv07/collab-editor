import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useFolders } from "../../context/FoldersContext";
import {
  MAX_FOLDER_DEPTH,
  folderHeight,
  folderPath,
  withDescendants,
} from "../../utils/folderTree";
import Button from "../ui/Button";
import Menu from "../ui/Menu";
import { useConfirm } from "../ui/Confirm";
import { useToast } from "../ui/Toast";
import FolderNameDialog from "../folders/FolderNameDialog";
import MoveDialog from "../folders/MoveDialog";
import { IconDots, IconFolder, IconPencil, IconPlus, IconTrash } from "../Icons";

/** The top of a folder's page: where it is, what can be done with it, and the folders inside it. */
function FolderHeader({ folderId, onNewDocument }) {
  const { folders, create, update, remove } = useFolders();
  const [dialog, setDialog] = useState(null);
  const confirm = useConfirm();
  const { addToast } = useToast();
  const navigate = useNavigate();

  const path = folderPath(folders, folderId);
  const folder = path[path.length - 1];
  if (!folder) return null;
  const parent = path[path.length - 2];
  const inside = folders.filter((f) => f.parent === folderId);
  // A folder cannot go into itself, nor anywhere that would put its contents too deep.
  const height = folderHeight(folders, folderId);
  const excluded = new Set([
    ...withDescendants(folders, folderId),
    ...folders
      .filter((f) => folderPath(folders, f._id).length + height > MAX_FOLDER_DEPTH)
      .map((f) => f._id),
  ]);

  const deleteFolder = async () => {
    const sure = await confirm({
      title: `Delete the folder "${folder.name}"?`,
      message: `No document is deleted: what is inside moves to ${parent ? `"${parent.name}"` : "the top level"}.`,
      confirmLabel: "Delete folder",
      danger: true,
    });
    if (!sure) return;
    try {
      // The parent's page is opened only now, so that it is loaded with what has just moved into it.
      await remove(folderId, () =>
        navigate(parent ? `/dashboard?folder=${parent._id}` : "/dashboard", { replace: true }),
      );
      addToast("Folder deleted", "success");
    } catch {
      addToast("Could not delete the folder", "error");
    }
  };

  return (
    <header className="cv-folderhead">
      <nav aria-label="Folder path">
        <ol className="cv-path">
          <li>
            <Link to="/dashboard">Documents</Link>
          </li>
          {path.slice(0, -1).map((f) => (
            <li key={f._id}>
              <Link to={`/dashboard?folder=${f._id}`}>{f.name}</Link>
            </li>
          ))}
        </ol>
      </nav>
      <div className="cv-folderhead-row">
        <h1>{folder.name}</h1>
        <div className="cv-actions">
          <Button onClick={onNewDocument}>
            <IconPlus width={16} height={16} /> New document here
          </Button>
          {path.length < MAX_FOLDER_DEPTH && (
            <Button variant="secondary" onClick={() => setDialog("new")}>
              <IconFolder width={16} height={16} /> New folder
            </Button>
          )}
          <Menu
            label="Folder options"
            items={[
              {
                label: "Rename folder",
                icon: <IconPencil width={16} height={16} />,
                onSelect: () => setDialog("rename"),
              },
              {
                label: "Move folder",
                icon: <IconFolder width={16} height={16} />,
                onSelect: () => setDialog("move"),
              },
              {
                label: "Delete folder",
                icon: <IconTrash width={16} height={16} />,
                onSelect: deleteFolder,
                danger: true,
              },
            ]}
            trigger={(props) => (
              <button
                {...props}
                className="cv-btn cv-btn-secondary cv-foldermenu"
                aria-label="Folder options"
              >
                <IconDots width={16} height={16} />
              </button>
            )}
          />
        </div>
      </div>
      {inside.length > 0 && (
        <ul className="cv-subfolders" aria-label="Folders inside">
          {inside.map((f) => (
            <li key={f._id}>
              <Link to={`/dashboard?folder=${f._id}`}>
                <IconFolder />
                <span>{f.name}</span>
                <small>
                  {f.documents} {f.documents === 1 ? "document" : "documents"}
                </small>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {dialog === "new" && (
        <FolderNameDialog
          title={`New folder in "${folder.name}"`}
          confirmLabel="Create folder"
          onClose={() => setDialog(null)}
          onSubmit={(name) => create(name, folderId)}
        />
      )}
      {dialog === "rename" && (
        <FolderNameDialog
          title="Rename folder"
          initial={folder.name}
          confirmLabel="Rename"
          onClose={() => setDialog(null)}
          onSubmit={(name) => update(folderId, { name })}
        />
      )}
      {dialog === "move" && (
        <MoveDialog
          name={folder.name}
          current={folder.parent}
          excluded={excluded}
          onClose={() => setDialog(null)}
          onMove={(target) => update(folderId, { parent: target })}
        />
      )}
    </header>
  );
}

export default FolderHeader;
