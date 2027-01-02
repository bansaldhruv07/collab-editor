import { useState } from "react";
import { useNavigate } from "react-router-dom";
import documentService from "../../services/documentService";
import exportService from "../../services/exportService";
import { linkImage } from "../../services/assetService";
import { assetIds } from "../../editor/assetRefs";
import Button from "../ui/Button";
import { useConfirm } from "../ui/Confirm";
import { useToast } from "../ui/Toast";

const REASONS = {
  changed:
    "This document changed a lot while you were away, so your earlier changes were not merged in.",
  refused: "Some of your changes were not accepted, so they are not in this document.",
  "read-only": "You can no longer edit this document, so your last changes are not in it.",
  closed: "You have changes that never reached this document.",
};

/** One piece of work that could not be added to its document, with the ways to keep it. */
function UnsentItem({ item, title, onDiscard }) {
  const navigate = useNavigate();
  const confirm = useConfirm();
  const { addToast } = useToast();
  const [saving, setSaving] = useState(false);
  const name = title || "Untitled";

  const saveCopy = async () => {
    setSaving(true);
    try {
      const copy = await documentService.createDocument(`${name} (your changes)`);
      // A picture can only be carried over while this person can still open where it came from.
      await Promise.all(
        assetIds(item.content.ops).map((id) => linkImage(copy._id, id).catch(() => {})),
      );
      await documentService.saveContent(copy._id, JSON.stringify(item.content), "");
      onDiscard(item.key);
      navigate(`/document/${copy._id}`);
    } catch {
      setSaving(false);
      addToast("The copy could not be saved. Your changes are still here.", "error");
    }
  };
  const discard = async () => {
    const sure = await confirm({
      title: "Discard these changes?",
      message: "This copy of your changes will be deleted from this device. This cannot be undone.",
      confirmLabel: "Discard",
      danger: true,
    });
    if (sure) onDiscard(item.key);
  };

  return (
    <div className="cv-unsent" role="alert">
      <span>{REASONS[item.reason] ?? REASONS.closed}</span>
      <span className="cv-unsent-actions">
        <Button size="sm" onClick={saveCopy} loading={saving}>
          Save as a new document
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => exportService.downloadMarkdown(`${name} (your changes)`, item.content.ops)}
        >
          Download
        </Button>
        <Button size="sm" variant="ghost" onClick={discard}>
          Discard
        </Button>
      </span>
    </div>
  );
}

export default function UnsentNotice({ items, title, onDiscard }) {
  return items.map((item) => (
    <UnsentItem key={item.key} item={item} title={title} onDiscard={onDiscard} />
  ));
}
