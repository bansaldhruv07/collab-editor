const mongoose = require("mongoose");

// Who changed who can do what on a document, and other destructive actions. Separate from `Document.activity`, which is a
// capped, display-oriented feed anybody with access can read; this one is for the owner only.
const auditLogSchema = new mongoose.Schema({
  documentId: { type: mongoose.Schema.Types.ObjectId, required: true },
  at: { type: Date, default: Date.now },
  actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  actorName: { type: String, default: "" },
  action: {
    type: String,
    required: true,
    enum: [
      "collaborator.added",
      "collaborator.removed",
      "collaborator.role-changed",
      "share-link.created",
      "share-link.revoked",
      "share-link.redeemed",
      "version.restored",
      "document.trashed",
      "document.restored",
    ],
  },
  target: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  targetName: { type: String, default: "" },
  detail: { type: mongoose.Schema.Types.Mixed, default: {} },
});
auditLogSchema.index({ documentId: 1, at: -1 });

module.exports = mongoose.model("AuditLog", auditLogSchema);
