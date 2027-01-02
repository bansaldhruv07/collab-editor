const mongoose = require("mongoose");

// A folder belongs to one person and organises the documents they own. It grants nobody access to anything.
const folderSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    // null means the folder is at the top level.
    parent: { type: mongoose.Schema.Types.ObjectId, ref: "Folder", default: null },
  },
  { timestamps: true },
);
folderSchema.index({ owner: 1, parent: 1 });
module.exports = mongoose.model("Folder", folderSchema);
