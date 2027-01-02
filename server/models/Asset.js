const mongoose = require("mongoose");

// A picture in a document. Kept in the database (not on the server's disk, which a redeploy throws away) and apart from
// the document, whose text only refers to it as "asset:<id>".
const assetSchema = new mongoose.Schema({
  // The documents it may be seen through: the one it was added to, copies of that one, and documents it was pasted
  // into by someone who could already see it. When the last of them is gone for good, so is the picture.
  documentIds: [{ type: mongoose.Schema.Types.ObjectId, ref: "Document" }],
  uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  contentType: { type: String, required: true },
  size: { type: Number, required: true },
  data: { type: Buffer, required: true },
  createdAt: { type: Date, default: Date.now },
});
assetSchema.index({ documentIds: 1 });
assetSchema.index({ uploadedBy: 1 });
module.exports = mongoose.model("Asset", assetSchema);
