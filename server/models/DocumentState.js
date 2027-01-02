const mongoose = require("mongoose");

// What one person has done with one document: starred it, last opened it. Kept apart from the document so that it
// never changes the document (or its "last edited" time) and never grows with the number of readers.
const documentStateSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  documentId: { type: mongoose.Schema.Types.ObjectId, ref: "Document", required: true },
  starred: { type: Boolean, default: false },
  openedAt: { type: Date, default: null },
});
documentStateSchema.index({ userId: 1, documentId: 1 }, { unique: true });
documentStateSchema.index({ userId: 1, openedAt: -1 });
documentStateSchema.index({ documentId: 1 });
module.exports = mongoose.model("DocumentState", documentStateSchema);
