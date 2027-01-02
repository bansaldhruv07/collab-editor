const express = require("express");
const mongoose = require("mongoose");
const Document = require("../models/Document");
const Version = require("../models/Version");
const { protect } = require("../middleware/auth");
const User = require("../models/User");
const {
  logActivity,
  recordActivity,
  announceActivity,
  quietFeed,
} = require("../utils/activityLogger");
const { createNotification } = require("../utils/notificationHelper");
const { evictUser, evictEveryone, updateLiveRole } = require("../src/socket");
const { applyServerEdit, readLiveContent } = require("../src/sync/events");
const { addVersion } = require("../src/versions");
const { roleFor } = require("../src/access");
const { openDocument } = require("../utils/openDocument");
const { plainTextOf } = require("../src/plainText");
const { ownFolderId } = require("../src/folders");
const {
  VIEWS,
  SORTS,
  listDocuments,
  libraryHome,
  setStar,
  importStars,
} = require("../src/library");
const DocumentState = require("../models/DocumentState");
const { recordAudit } = require("../utils/audit");
const { purgeDocumentData } = require("../utils/purgeDocumentData");
const { shareImagesWithCopy } = require("../src/assets");
const AuditLog = require("../models/AuditLog");
const { sharingLimiter } = require("../middleware/rateLimiter");

/** One version of one document. Both ids must match, so access to a document gives no access to another's history. */
const findVersion = (documentId, versionId) =>
  mongoose.isValidObjectId(versionId) ? Version.findOne({ _id: versionId, documentId }) : null;

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
const MAX_TITLE = 100;

/** The title to store, or null when what was sent is not an acceptable title. */
function cleanTitle(value) {
  if (typeof value !== "string") return null;
  const title = value.trim();
  return title.length >= 1 && title.length <= MAX_TITLE ? title : null;
}

const BAD_TITLE = `A title must be 1 to ${MAX_TITLE} characters`;

/** A whole number from the query string, kept between 1 and `max`. Anything else gets the default. */
function positive(value, fallback, max) {
  const number = Number.parseInt(value, 10);
  return Number.isNaN(number) ? fallback : Math.min(Math.max(number, 1), max);
}

module.exports = (io) => {
  const router = express.Router();

  router.get("/", protect, async (req, res, next) => {
    try {
      const { search, sort = "updatedAt", view = "all", folder } = req.query;
      if (search !== undefined && typeof search !== "string") {
        return res.status(400).json({ message: "search must be a single piece of text" });
      }
      if (!SORTS.includes(sort)) {
        return res.status(400).json({ message: `sort must be one of ${SORTS.join(", ")}` });
      }
      if (!VIEWS.includes(view)) {
        return res.status(400).json({ message: `view must be one of ${VIEWS.join(", ")}` });
      }
      if (folder !== undefined && typeof folder !== "string") {
        return res.status(400).json({ message: "folder must be a single id" });
      }
      res.json(
        await listDocuments(req.user._id.toString(), {
          search,
          sort,
          view,
          folder,
          page: positive(req.query.page, 1, Number.MAX_SAFE_INTEGER),
          limit: positive(req.query.limit, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE),
        }),
      );
    } catch (error) {
      next(error);
    }
  });

  router.get("/home", protect, async (req, res, next) => {
    try {
      res.json(await libraryHome(req.user._id.toString()));
    } catch (error) {
      next(error);
    }
  });

  router.post("/stars/import", protect, async (req, res, next) => {
    try {
      res.json({ imported: await importStars(req.user._id.toString(), req.body?.ids) });
    } catch (error) {
      next(error);
    }
  });

  router.post("/", protect, async (req, res, next) => {
    try {
      // No title, or an empty one, means the default.
      const title = req.body.title ? cleanTitle(req.body.title) : "Untitled Document";
      if (title === null) return res.status(400).json({ message: BAD_TITLE });
      const document = await Document.create({
        title,
        content: "",
        owner: req.user._id,
        folderId: await ownFolderId(req.user._id.toString(), req.body.folderId),
      });
      await logActivity(document, "document_created", req.user);
      await document.save();
      res.status(201).json(document);
    } catch (error) {
      next(error);
    }
  });

  router.post("/:id/duplicate", protect, async (req, res, next) => {
    try {
      // Anyone who may read it may take a private copy (the copy is theirs; the original is untouched).
      const opened = await openDocument(req, res, "read");
      if (!opened) return;
      const original = opened.document;

      // Copy the text as it is right now, including edits that have not been saved yet.
      const live = await readLiveContent(req.params.id);
      const duplicate = await Document.create({
        title: `${original.title.slice(0, MAX_TITLE - " (Copy)".length)} (Copy)`,
        content: live.content,
        htmlContent: live.html,
        plainText: plainTextOf(live.content),
        owner: req.user._id,
        // A copy of your own document sits beside it. A copy of someone else's starts at the top level.
        folderId: original.owner.toString() === req.user._id.toString() ? original.folderId : null,
      });

      await logActivity(duplicate, "document_created", req.user, {
        duplicatedFrom: original._id,
        originalTitle: original.title,
      });
      await duplicate.save();
      await shareImagesWithCopy(original._id, duplicate._id, live.content);

      res.status(201).json(duplicate);
    } catch (error) {
      next(error);
    }
  });

  router.get("/trash", protect, async (req, res, next) => {
    try {
      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

      const documents = await Document.find({
        owner: req.user._id,
        deleted: true,
        deletedAt: { $gte: thirtyDaysAgo },
      })
        .select("title deletedAt deletedBy updatedAt")
        .sort({ deletedAt: -1 });

      const docsWithExpiry = documents.map((doc) => {
        const deletedDate = new Date(doc.deletedAt);
        const expiresAt = new Date(deletedDate.getTime() + 30 * 24 * 60 * 60 * 1000);
        const daysRemaining = Math.ceil((expiresAt - Date.now()) / (1000 * 60 * 60 * 24));
        return {
          ...doc.toObject(),
          daysRemaining: Math.max(0, daysRemaining),
        };
      });

      res.json({ documents: docsWithExpiry });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:id", protect, async (req, res, next) => {
    try {
      const opened = await openDocument(req, res, "read");
      if (!opened) return;
      const { document, role } = opened;
      await document.populate([
        { path: "owner", select: "name email" },
        { path: "collaborators", select: "name email" },
        { path: "viewers", select: "name email" },
        { path: "lastEditedBy", select: "name email" },
      ]);
      const { activity: _activity, folderId, archivedAt, ...shown } = document.toObject();
      const state = await DocumentState.findOne({ userId: req.user._id, documentId: document._id });
      // `role` tells the page whether to open the editor read-only; the server enforces it regardless.
      res.json({
        ...shown,
        role,
        starred: Boolean(state?.starred),
        // Where it is kept and whether it is archived are the owner's business.
        ...(role === "owner" ? { folderId, archivedAt } : {}),
      });
    } catch (error) {
      next(error);
    }
  });

  router.put("/:id/star", protect, async (req, res, next) => {
    try {
      const opened = await openDocument(req, res, "read", { accessOnly: true });
      if (!opened) return;
      await setStar(req.user._id.toString(), req.params.id, true);
      res.json({ starred: true });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/:id/star", protect, async (req, res, next) => {
    try {
      const opened = await openDocument(req, res, "read", { accessOnly: true });
      if (!opened) return;
      await setStar(req.user._id.toString(), req.params.id, false);
      res.json({ starred: false });
    } catch (error) {
      next(error);
    }
  });

  // Moves the document to a folder, archives it or brings it back. None of this counts as editing it.
  router.patch("/:id/organize", protect, async (req, res, next) => {
    try {
      const opened = await openDocument(req, res, "organize", { accessOnly: true });
      if (!opened) return;
      const { folderId, archived } = req.body ?? {};
      const changes = {};
      if (folderId !== undefined) {
        changes.folderId = await ownFolderId(req.user._id.toString(), folderId);
      }
      if (archived !== undefined) {
        if (typeof archived !== "boolean") {
          return res.status(400).json({ message: "archived must be true or false" });
        }
        changes.archivedAt = archived ? new Date() : null;
      }
      if (Object.keys(changes).length === 0) {
        return res.status(400).json({ message: "Send folderId or archived" });
      }
      await Document.updateOne({ _id: opened.document._id }, changes, { timestamps: false });
      res.json({ message: "Saved" });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/:id/title", protect, async (req, res, next) => {
    try {
      const opened = await openDocument(req, res, "rename");
      if (!opened) return;
      const { document } = opened;
      const title = cleanTitle(req.body.title);
      if (title === null) return res.status(400).json({ message: BAD_TITLE });
      document.title = title;
      await logActivity(document, "title_changed", req.user, { newTitle: title });
      await document.save();
      announceActivity(io, document._id);
      res.json(document);
    } catch (error) {
      next(error);
    }
  });

  router.put("/:id/content", protect, async (req, res, next) => {
    try {
      const opened = await openDocument(req, res, "edit");
      if (!opened) return;
      const { content, htmlContent, label } = req.body;
      if (typeof content !== "string") {
        return res.status(400).json({ message: "content must be a string" });
      }
      // Goes through the live session like every other change to the text (see applyServerEdit).
      const result = await applyServerEdit(
        io,
        req.params.id,
        content,
        { userId: req.user._id.toString(), name: req.user.name },
        { label: label || "", html: htmlContent || "", forceVersion: true },
      );
      if (result.status === "failed") {
        const tooBig = result.reason === "too-large";
        return res.status(tooBig ? 413 : 400).json({
          message: tooBig ? "The document is too large" : "The content is not a valid document",
        });
      }
      const saved = await Document.findById(req.params.id);
      res.json({
        message: "Saved",
        updatedAt: saved.updatedAt,
        versionCount: await Version.countDocuments({ documentId: saved._id }),
      });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:id/versions", protect, async (req, res, next) => {
    try {
      const opened = await openDocument(req, res, "read", { accessOnly: true });
      if (!opened) return;
      const { document } = opened;
      // Newest first, without the texts.
      const stored = await Version.find({ documentId: document._id })
        .select("savedBy savedAt label")
        .populate("savedBy", "name email")
        .sort({ savedAt: -1, _id: -1 });
      const versions = stored.map((v, index) => ({
        _id: v._id,
        savedBy: v.savedBy,
        savedAt: v.savedAt,
        label: v.label,
        versionIndex: stored.length - 1 - index,
      }));
      res.json({ versions, total: versions.length });
    } catch (error) {
      next(error);
    }
  });

  const MAX_VERSION_NAME = 100;
  // Names the document as it is right now. Named versions are kept in preference to automatic ones.
  router.post("/:id/versions", protect, async (req, res, next) => {
    try {
      const opened = await openDocument(req, res, "edit");
      if (!opened) return;
      const label = typeof req.body.label === "string" ? req.body.label.trim() : "";
      if (label === "" || label.length > MAX_VERSION_NAME) {
        return res
          .status(400)
          .json({ message: `A version name must be 1 to ${MAX_VERSION_NAME} characters` });
      }
      const live = await readLiveContent(req.params.id);
      const version = await addVersion(req.params.id, {
        content: live.content,
        htmlContent: live.html,
        savedBy: req.user._id.toString(),
        savedAt: new Date(),
        label,
      });
      await recordActivity(io, req.params.id, "version_named", req.user, { label });
      res.status(201).json({ _id: version._id, label: version.label, savedAt: version.savedAt });
    } catch (error) {
      next(error);
    }
  });

  // Renames a version. An empty name removes the name, which makes the version an ordinary automatic one.
  router.patch("/:id/versions/:versionId", protect, async (req, res, next) => {
    try {
      const opened = await openDocument(req, res, "edit");
      if (!opened) return;
      const { document } = opened;
      const version = await findVersion(document._id, req.params.versionId);
      if (!version) {
        return res.status(404).json({ message: "Version not found" });
      }
      const label = typeof req.body.label === "string" ? req.body.label.trim() : null;
      if (label === null || label.length > MAX_VERSION_NAME) {
        return res
          .status(400)
          .json({ message: `A version name must be at most ${MAX_VERSION_NAME} characters` });
      }
      version.label = label;
      await version.save();
      res.json({ _id: version._id, label: version.label });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:id/versions/:versionId", protect, async (req, res, next) => {
    try {
      const opened = await openDocument(req, res, "read", { accessOnly: true });
      if (!opened) return;
      const { document } = opened;
      const version = await findVersion(document._id, req.params.versionId);
      if (!version) {
        return res.status(404).json({ message: "Version not found" });
      }
      res.json({
        _id: version._id,
        content: version.content,
        htmlContent: version.htmlContent,
        savedAt: version.savedAt,
        label: version.label,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/:id/versions/:versionId/restore", protect, async (req, res, next) => {
    try {
      const opened = await openDocument(req, res, "restore");
      if (!opened) return;
      const { document } = opened;
      const version = await findVersion(document._id, req.params.versionId);
      if (!version) {
        return res.status(404).json({ message: "Version not found" });
      }
      // The restore goes through the live session (it is loaded if nobody has the document open), so the open
      // editors see it, it is logged, and no later save can write the old text back. No version is created for the
      // restored text itself; the text it replaced is kept below.
      const outcome = await applyServerEdit(
        io,
        req.params.id,
        version.content,
        { userId: req.user._id.toString(), name: req.user.name },
        { skipVersion: true, html: version.htmlContent },
      );
      if (outcome.status === "failed") {
        return res.status(500).json({
          message: "The version could not be restored. The document was not changed.",
        });
      }
      await addVersion(req.params.id, {
        content: outcome.previous.content,
        htmlContent: outcome.previous.html,
        savedBy: req.user._id.toString(),
        savedAt: new Date(),
        label: `Before restore to ${new Date(version.savedAt).toLocaleString()}`,
      });
      await Document.updateOne({ _id: document._id }, { lastEditedBy: req.user._id });
      await recordActivity(io, document._id, "version_restored", req.user);
      await recordAudit(document._id, req.user, "version.restored", {
        detail: { versionId: version._id.toString(), versionSavedAt: version.savedAt },
      });
      res.json({
        message: "Version restored",
        content: version.content,
        htmlContent: version.htmlContent,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/:id/restore", protect, async (req, res, next) => {
    try {
      const document = await Document.findOne({
        _id: req.params.id,
        owner: req.user._id,
        deleted: true,
      });

      if (!document) {
        return res.status(404).json({ message: "Document not found in trash" });
      }

      document.deleted = false;
      document.deletedAt = null;
      document.deletedBy = null;
      await document.save();
      await recordAudit(document._id, req.user, "document.restored");

      res.json({ message: "Document restored", document });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/:id/permanent", protect, async (req, res, next) => {
    try {
      const document = await Document.findOne({
        _id: req.params.id,
        owner: req.user._id,
        deleted: true,
      });

      if (!document) {
        return res.status(404).json({ message: "Document not found in trash" });
      }

      await document.deleteOne();
      await purgeDocumentData([document._id]);
      res.json({ message: "Document permanently deleted" });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/:id", protect, async (req, res, next) => {
    try {
      const opened = await openDocument(req, res, "delete");
      if (!opened) return;
      const { document } = opened;

      document.deleted = true;
      document.deletedAt = new Date();
      document.deletedBy = req.user._id;
      await document.save();
      await recordAudit(document._id, req.user, "document.trashed");
      evictEveryone(io, req.params.id);

      res.json({ message: "Document moved to recycle bin" });
    } catch (error) {
      next(error);
    }
  });

  const ASSIGNABLE_ROLES = ["editor", "viewer"];

  const peopleOf = async (documentId) => {
    const document = await Document.findById(documentId)
      .populate("owner", "name email")
      .populate("collaborators", "name email")
      .populate("viewers", "name email");
    return {
      owner: document.owner,
      // `collaborators` has always meant the people who can edit; `viewers` are the read-only people.
      collaborators: document.collaborators,
      viewers: document.viewers,
    };
  };

  router.post("/:id/collaborators", protect, sharingLimiter, async (req, res, next) => {
    try {
      const opened = await openDocument(req, res, "share");
      if (!opened) return;
      const { document } = opened;
      const { email } = req.body;
      if (!email || typeof email !== "string") {
        return res.status(400).json({ message: "Email is required" });
      }
      const role = req.body.role ?? "editor";
      if (!ASSIGNABLE_ROLES.includes(role)) {
        return res.status(400).json({ message: 'role must be "editor" or "viewer"' });
      }
      const userToAdd = await User.findOne({ email: email.toLowerCase() });
      if (!userToAdd) {
        return res.status(404).json({ message: "No user found with that email" });
      }
      if (userToAdd._id.toString() === req.user._id.toString()) {
        return res.status(400).json({ message: "You are already the owner" });
      }
      if (roleFor(document, userToAdd._id.toString())) {
        return res.status(400).json({ message: "User already has access" });
      }
      (role === "editor" ? document.collaborators : document.viewers).push(userToAdd._id);
      await logActivity(document, "collaborator_added", req.user, {
        collaboratorName: userToAdd.name || email,
      });
      await document.save();
      announceActivity(io, document._id);
      await recordAudit(document._id, req.user, "collaborator.added", {
        target: userToAdd,
        detail: { role },
      });

      await createNotification(io, {
        recipientId: userToAdd._id,
        type: "document_shared",
        title: "Document shared with you",
        message: `${req.user.name} shared "${document.title}" with you${role === "viewer" ? " (view only)" : ""}`,
        link: `/document/${document._id}`,
        senderId: req.user._id,
        senderName: req.user.name,
        metadata: { documentId: document._id, documentTitle: document.title },
      });

      res.json({ message: "Collaborator added", ...(await peopleOf(document._id)) });
    } catch (error) {
      next(error);
    }
  });

  // Changes what someone who already has access can do. Takes effect for their open tabs immediately.
  router.patch("/:id/collaborators/:userId", protect, sharingLimiter, async (req, res, next) => {
    try {
      const opened = await openDocument(req, res, "share");
      if (!opened) return;
      const { document } = opened;
      const { role } = req.body;
      if (!ASSIGNABLE_ROLES.includes(role)) {
        return res.status(400).json({ message: 'role must be "editor" or "viewer"' });
      }
      const userId = req.params.userId;
      const current = roleFor(document, userId);
      if (current === null || current === "owner") {
        return res
          .status(404)
          .json({ message: "That person is not a collaborator on this document" });
      }
      if (current !== role) {
        const id = [...document.collaborators, ...document.viewers].find(
          (c) => c.toString() === userId,
        );
        document.collaborators = document.collaborators.filter((c) => c.toString() !== userId);
        document.viewers = document.viewers.filter((v) => v.toString() !== userId);
        (role === "editor" ? document.collaborators : document.viewers).push(id);
        await document.save();
        const target = await User.findById(userId).select("name");
        await recordActivity(io, document._id, "collaborator_role_changed", req.user, {
          collaboratorName: target?.name,
          role,
        });
        await recordAudit(document._id, req.user, "collaborator.role-changed", {
          target: target || { _id: userId },
          detail: { from: current, to: role },
        });
        updateLiveRole(io, req.params.id, userId, role);
      }
      res.json({ message: "Role updated", ...(await peopleOf(document._id)) });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/:id/collaborators/:userId", protect, sharingLimiter, async (req, res, next) => {
    try {
      const opened = await openDocument(req, res, "share", {
        message: "Only the owner can remove collaborators",
      });
      if (!opened) return;
      const { document } = opened;
      const userId = req.params.userId;
      const had = roleFor(document, userId);
      document.collaborators = document.collaborators.filter((c) => c.toString() !== userId);
      document.viewers = document.viewers.filter((v) => v.toString() !== userId);
      await document.save();
      if (had && had !== "owner") {
        const target = await User.findById(userId).select("name");
        await recordActivity(io, document._id, "collaborator_removed", req.user, {
          collaboratorName: target?.name,
        });
        await recordAudit(document._id, req.user, "collaborator.removed", {
          target: target || { _id: userId },
          detail: { role: had },
        });
      }
      evictUser(io, req.params.id, userId);
      res.json({ message: "Collaborator removed" });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:id/collaborators", protect, async (req, res, next) => {
    try {
      const opened = await openDocument(req, res, "read");
      if (!opened) return;
      const { document } = opened;
      res.json(await peopleOf(document._id));
    } catch (error) {
      next(error);
    }
  });

  // Newest first. Pass `before` (an ISO date from the oldest entry you have) to read further back.
  router.get("/:id/audit", protect, async (req, res, next) => {
    try {
      const opened = await openDocument(req, res, "audit", { accessOnly: true });
      if (!opened) return;
      const { document } = opened;
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
      const filter = { documentId: document._id };
      if (typeof req.query.before === "string" && !Number.isNaN(Date.parse(req.query.before))) {
        filter.at = { $lt: new Date(req.query.before) };
      }
      const entries = await AuditLog.find(filter).sort({ at: -1 }).limit(limit).lean();
      res.json({ entries });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:id/activity", protect, async (req, res, next) => {
    try {
      const opened = await openDocument(req, res, "read");
      if (!opened) return;
      const document = await opened.document.populate("activity.user", "name email");
      res.json({ activity: quietFeed(document.activity).slice(0, 50) });
    } catch (error) {
      next(error);
    }
  });

  return router;
};
