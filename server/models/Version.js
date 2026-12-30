const mongoose = require("mongoose");

// A saved copy of a document. These were once an array inside the document itself, where fifty copies of a large text
// passed MongoDB's 16 MB limit for one record and every later save failed (see utils/migrateVersions.js).
const versionSchema = new mongoose.Schema({
  documentId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Document",
    required: true,
  },
  content: {
    type: String,
    required: true,
  },
  htmlContent: {
    type: String,
    default: "",
  },
  savedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
  },
  savedAt: {
    type: Date,
    default: Date.now,
  },
  label: {
    type: String,
    default: "",
  },
});

versionSchema.index({ documentId: 1, savedAt: 1 });

module.exports = mongoose.model("Version", versionSchema);
