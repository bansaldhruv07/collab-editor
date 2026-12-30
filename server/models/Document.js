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
    // `content` already includes every logged edit up to and including this one (see models/OpLog.js).
    snapshotSeq: {
      type: Number,
      default: 0,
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
  },
);
documentSchema.index({ owner: 1 });
documentSchema.index({ collaborators: 1 });
documentSchema.index({ viewers: 1 });
documentSchema.index({ owner: 1, updatedAt: -1 });
documentSchema.index(
  { title: "text", content: "text" },
  {
    weights: { title: 10, content: 1 },
    name: "document_text_index",
  },
);
module.exports = mongoose.model("Document", documentSchema);
