const mongoose = require("mongoose");

// One row per accepted edit, in the order the server accepted it. `seq` counts edits for the whole document,
// across server restarts (unlike a session's revision, which restarts at 0 every time the document is loaded).
// The document's own `content` is a snapshot that already includes every edit up to `Document.snapshotSeq`.
const opLogSchema = new mongoose.Schema(
  {
    documentId: { type: mongoose.Schema.Types.ObjectId, ref: "Document", required: true },
    seq: { type: Number, required: true },
    clientId: { type: String, required: true },
    // The sender's own number for this edit. Absent on rows written by earlier releases.
    clientSeq: { type: Number },
    userId: { type: String, required: true },
    // Stored as a JSON string: attribute keys and embeds may contain characters MongoDB field names cannot.
    delta: { type: String, required: true },
    at: { type: Date, default: Date.now },
  },
  { versionKey: false },
);
opLogSchema.index({ documentId: 1, seq: 1 }, { unique: true });
module.exports = mongoose.model("OpLog", opLogSchema);
