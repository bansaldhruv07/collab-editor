import { useState } from "react";
import Dialog from "../ui/Dialog";
import Button from "../ui/Button";
import { IconDocs, IconFolder } from "../Icons";
import { useFolders } from "../../context/FoldersContext";
import { flattenFolders } from "../../utils/folderTree";

/**
 * Picks where something goes: one of the folders, or the top level. `current` is where it is now; `excluded` are folders
 * it cannot go into. `onMove(folderId)` may throw: the server's words are shown.
 */
function MoveDialog({ name, current = null, excluded = new Set(), onMove, onClose }) {
  const { folders, status } = useFolders();
  const [chosen, setChosen] = useState(current);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const places = [
    { id: null, name: "Top level (no folder)", depth: 0 },
    ...flattenFolders(folders)
      .filter(({ folder }) => !excluded.has(folder._id))
      .map(({ folder, depth }) => ({ id: folder._id, name: folder.name, depth })),
  ];

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onMove(chosen);
      onClose();
    } catch (err) {
      setError(err.response?.data?.message ?? "Could not move it. Try again.");
      setSaving(false);
    }
  };

  return (
    <Dialog title={`Move "${name}"`} onClose={onClose} size="sm">
      <form onSubmit={submit}>
        <fieldset className="cv-places">
          <legend className="cv-sr-only">Destination</legend>
          {places.map((place) => (
            <label key={place.id ?? "top"} style={{ "--depth": place.depth }}>
              <input
                type="radio"
                name="place"
                checked={chosen === place.id}
                onChange={() => {
                  setChosen(place.id);
                  setError("");
                }}
              />
              {place.id ? <IconFolder /> : <IconDocs />}
              <span>{place.name}</span>
            </label>
          ))}
        </fieldset>
        {status === "ready" && folders.length === 0 && (
          <p className="cv-note">You have no folders yet. Make one from the sidebar.</p>
        )}
        {status === "error" && <p className="cv-field-error">Your folders could not be loaded.</p>}
        {error && (
          <p className="cv-field-error" role="alert">
            {error}
          </p>
        )}
        <div className="cv-actions cv-actions-end">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={saving} disabled={chosen === current}>
            Move
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export default MoveDialog;
