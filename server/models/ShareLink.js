const mongoose = require("mongoose");

// A link that grants a role on one document to whoever redeems it. Only a hash of the token is stored, so a database
// leak does not hand out working links. See docs/adr/0009-roles-share-links-audit.md.
const shareLinkSchema = new mongoose.Schema({
  documentId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Document",
    required: true,
    index: true,
  },
  tokenHash: { type: String, required: true, unique: true },
  role: { type: String, enum: ["viewer", "editor"], required: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  createdAt: { type: Date, default: Date.now },
  expiresAt: { type: Date, required: true },
  maxUses: { type: Number, default: null },
  uses: { type: Number, default: 0 },
  revokedAt: { type: Date, default: null },
});
// Housekeeping only: rows disappear a week after they expire. Redeeming checks `expiresAt` itself, because the database's
// cleanup runs about once a minute and must never be what makes a link stop working.
shareLinkSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 7 * 24 * 60 * 60 });

module.exports = mongoose.model("ShareLink", shareLinkSchema);
