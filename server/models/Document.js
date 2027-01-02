const mongoose = require("mongoose");
const activitySchema = new mongoose.Schema({
  type: {
    type: String,
    enum: [
      "document_created",
      "document_edited",
      "document_saved",
      "title_changed",
      "collaborator_added",
      "collaborator_removed",
      "version_restored",
      "version_named",
      "collaborator_role_changed",
      "joined_by_link",
      "document_viewed",
    ],
    required: true,
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
  },
  userName: {
    type: String,
    required: true,
  },
  metadata: {
    type: mongoose.Schema.Types.Mixed,
    default: {},
  },
  timestamp: {
    type: Date,
    default: Date.now,
  },
});
const documentSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      default: "Untitled Document",
      trim: true,
    },
    content: {
      type: String,
      default: "",
    },
    htmlContent: {
      type: String,
      default: "",
    },
    // The words without markup, for search. Not loaded unless asked for.
    plainText: {
      type: String,
      default: "",
      select: false,
    },
    // Where the owner keeps it (see models/Folder.js). null is the top level.
    folderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Folder",
      default: null,
    },
    // Set when the owner has archived it: out of their lists, otherwise unchanged.
    archivedAt: {
      type: Date,
      default: null,
    },
    // `content` already includes every logged edit up to and including this one (see models/OpLog.js).
    snapshotSeq: {
      type: Number,
      default: 0,
    },
    // The last edit of each recent editing tab that `content` includes, so a tab returning with unsent work can tell
    // which of it already arrived. Never sent to anyone: it is only read when asked for with "+appliedSeqs".
    appliedSeqs: {
      type: [{ _id: false, clientId: String, userId: String, seq: Number }],
      select: false,
      default: undefined,
    },
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    collaborators: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],
    // People who can read but not change the document. A person is in at most one of owner, collaborators (editors) and viewers.
    viewers: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],
    lastEditedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    activity: {
      type: [activitySchema],
      default: [],
    },
    deleted: {
      type: Boolean,
      default: false,
      index: true,
    },
    deletedAt: {
      type: Date,
      default: null,
    },
    deletedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_document, json) => {
        delete json.plainText;
        return json;
      },
    },
  },
);
documentSchema.index({ owner: 1 });
documentSchema.index({ collaborators: 1 });
documentSchema.index({ viewers: 1 });
documentSchema.index({ owner: 1, updatedAt: -1 });
documentSchema.index({ folderId: 1 });
module.exports = mongoose.model("Document", documentSchema);
