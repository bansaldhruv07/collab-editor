/**
 * The activity feed of a document: things a person would want to know happened. Not every autosave. One person's editing
 * is a single entry that moves forward in time while they keep at it.
 */
const mongoose = require("mongoose");

const KEEP = 100;
/** Edits by one person closer together than this are one entry. */
const EDIT_WINDOW_MS = 30 * 60 * 1000;
/** "document_saved" is what earlier releases wrote on every save. */
const EDIT_TYPES = ["document_edited", "document_saved"];

const entryFor = (type, user, metadata) => ({
  type,
  user: user._id,
  userName: user.name,
  metadata,
  timestamp: new Date(),
});

/** Adds to a document the caller is about to save. */
const logActivity = async (document, type, user, metadata = {}) => {
  try {
    document.activity.push(entryFor(type, user, metadata));
    if (document.activity.length > KEEP) {
      document.activity = document.activity.slice(-KEEP);
    }
  } catch (err) {
    console.error("Activity log error:", err.message);
  }
};

/** Notes that `user` changed the text, on a document the caller is about to save. True if this is news to the feed. */
const noteEditing = (document, user) => {
  const since = Date.now() - EDIT_WINDOW_MS;
  const recent = document.activity.find(
    (a) =>
      EDIT_TYPES.includes(a.type) &&
      String(a.user) === String(user._id) &&
      a.timestamp.getTime() > since,
  );
  if (recent) {
    recent.timestamp = new Date();
    return false;
  }
  logActivity(document, "document_edited", user);
  return true;
};

/** Tells whoever has the document open that its feed has something new. */
const announceActivity = (io, documentId) => {
  io?.to(String(documentId)).emit("activity-update", { documentId: String(documentId) });
};

/** Adds an entry straight to the database, for a change that does not otherwise save the document. */
const recordActivity = async (io, documentId, type, user, metadata = {}) => {
  try {
    // Looked up by name: requiring the model here would register it twice under the test runner.
    await mongoose
      .model("Document")
      .updateOne(
        { _id: documentId },
        { $push: { activity: { $each: [entryFor(type, user, metadata)], $slice: -KEEP } } },
        { timestamps: false },
      );
    announceActivity(io, documentId);
  } catch (err) {
    console.error("Activity log error:", err.message);
  }
};

/** The feed as shown, newest first, with the runs of saves that earlier releases recorded folded together. */
const quietFeed = (entries) => {
  const lastShown = new Map();
  return [...entries]
    .sort((a, b) => b.timestamp - a.timestamp)
    .filter((entry) => {
      if (!EDIT_TYPES.includes(entry.type)) return true;
      const who = String(entry.user?._id ?? entry.user);
      const newer = lastShown.get(who);
      lastShown.set(who, entry.timestamp.getTime());
      return newer === undefined || newer - entry.timestamp.getTime() > EDIT_WINDOW_MS;
    });
};

module.exports = { logActivity, noteEditing, announceActivity, recordActivity, quietFeed };
