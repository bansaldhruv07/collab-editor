import { useState } from "react";
import Dialog from "../ui/Dialog";
import Button from "../ui/Button";
import Input from "../ui/Input";

/** Asks for a folder's name, to make one or to rename it. `onSubmit` may throw: the server's words are shown. */
function FolderNameDialog({ title, initial = "", confirmLabel, onSubmit, onClose }) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Give the folder a name.");
      return;
    }
    setSaving(true);
    try {
      await onSubmit(name.trim());
      onClose();
    } catch (err) {
      setError(err.response?.data?.message ?? "That did not work. Try again.");
      setSaving(false);
    }
  };

  return (
    <Dialog title={title} onClose={onClose} size="sm">
      <form onSubmit={submit} noValidate>
        <Input
          label="Folder name"
          name="folderName"
          value={name}
          maxLength={80}
          autoFocus
          autoComplete="off"
          error={error}
          onChange={(e) => {
            setName(e.target.value);
            setError("");
          }}
        />
        <div className="cv-actions cv-actions-end">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={saving}>
            {confirmLabel}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export default FolderNameDialog;
