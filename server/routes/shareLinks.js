const express = require("express");
const mongoose = require("mongoose");
const Document = require("../models/Document");
const ShareLink = require("../models/ShareLink");
const { protect } = require("../middleware/auth");
const { redeemLimiter, sharingLimiter } = require("../middleware/rateLimiter");
const { roleFor, can, strongerRole } = require("../src/access");
const { updateLiveRole } = require("../src/socket");
const {
  newToken,
  hashToken,
  looksLikeToken,
  parseLinkTerms,
  linkProblem,
  MAX_ACTIVE_LINKS_PER_DOCUMENT,
} = require("../src/shareLinks");
const { recordAudit } = require("../utils/audit");

// Said for every way a link can fail (unknown, revoked, expired, used up, document gone) so that the answer does not
// tell a stranger which tokens once existed.
const INVALID_LINK = "This link is not valid any more. Ask the owner for a new one.";

const describe = (link) => ({
  _id: link._id,
  role: link.role,
  createdAt: link.createdAt,
  expiresAt: link.expiresAt,
  maxUses: link.maxUses,
  uses: link.uses,
});

module.exports = (io) => {
  const router = express.Router();

  // The token appears in this response once and is never stored: only its hash is.
  router.post("/documents/:id/share-links", protect, sharingLimiter, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) {
        return res.status(404).json({ message: "Document not found" });
      }
      const document = await Document.findOne({ _id: req.params.id, deleted: { $ne: true } });
      if (!document) {
        return res.status(404).json({ message: "Document not found" });
      }
      const role = roleFor(document, req.user._id.toString());
      if (!role) return res.status(403).json({ message: "Access denied" });
      if (!can(role, "share")) {
        return res.status(403).json({ message: "Only the owner can share this document" });
      }
      const terms = parseLinkTerms(req.body);
      if ("error" in terms) {
        return res.status(400).json({ message: terms.error });
      }
      const active = await ShareLink.countDocuments({
        documentId: document._id,
        revokedAt: null,
        expiresAt: { $gt: new Date() },
      });
      if (active >= MAX_ACTIVE_LINKS_PER_DOCUMENT) {
        return res.status(400).json({
          message: `A document can have at most ${String(MAX_ACTIVE_LINKS_PER_DOCUMENT)} active share links. Revoke one first.`,
        });
      }
      const token = newToken();
      const link = await ShareLink.create({
        documentId: document._id,
        tokenHash: hashToken(token),
        role: terms.role,
        createdBy: req.user._id,
        expiresAt: new Date(Date.now() + terms.expiresInHours * 60 * 60 * 1000),
        maxUses: terms.maxUses,
      });
      await recordAudit(document._id, req.user, "share-link.created", {
        detail: {
          linkId: link._id.toString(),
          role: link.role,
          expiresAt: link.expiresAt,
          maxUses: link.maxUses,
        },
      });
      res.status(201).json({ ...describe(link), token });
    } catch (error) {
      next(error);
    }
  });

  // Active links only, never their tokens (those cannot be recovered; create a new link instead).
  router.get("/documents/:id/share-links", protect, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) {
        return res.status(404).json({ message: "Document not found" });
      }
      const document = await Document.findOne({ _id: req.params.id, deleted: { $ne: true } });
      if (!document) {
        return res.status(404).json({ message: "Document not found" });
      }
      const role = roleFor(document, req.user._id.toString());
      if (!role) return res.status(403).json({ message: "Access denied" });
      if (!can(role, "share")) {
        return res.status(403).json({ message: "Only the owner can share this document" });
      }
      const links = await ShareLink.find({
        documentId: document._id,
        revokedAt: null,
        expiresAt: { $gt: new Date() },
      }).sort({ createdAt: -1 });
      res.json({ links: links.map(describe) });
    } catch (error) {
      next(error);
    }
  });

  router.delete(
    "/documents/:id/share-links/:linkId",
    protect,
    sharingLimiter,
    async (req, res, next) => {
      try {
        if (
          !mongoose.isValidObjectId(req.params.id) ||
          !mongoose.isValidObjectId(req.params.linkId)
        ) {
          return res.status(404).json({ message: "Link not found" });
        }
        const document = await Document.findById(req.params.id);
        if (!document) {
          return res.status(404).json({ message: "Document not found" });
        }
        const role = roleFor(document, req.user._id.toString());
        if (!role) return res.status(403).json({ message: "Access denied" });
        if (!can(role, "share")) {
          return res.status(403).json({ message: "Only the owner can share this document" });
        }
        const link = await ShareLink.findOneAndUpdate(
          { _id: req.params.linkId, documentId: document._id, revokedAt: null },
          { revokedAt: new Date() },
        );
        if (!link) {
          return res.status(404).json({ message: "Link not found" });
        }
        await recordAudit(document._id, req.user, "share-link.revoked", {
          detail: { linkId: link._id.toString(), role: link.role },
        });
        res.json({ message: "Link revoked" });
      } catch (error) {
        next(error);
      }
    },
  );

  // Whoever is signed in and holds a valid link gets the link's role on its document. It can only add access: someone who
  // already has the same or a stronger role (including the owner) is left as they are and no use is counted.
  router.post("/share-links/redeem", redeemLimiter, protect, async (req, res, next) => {
    try {
      const { token } = req.body;
      if (!looksLikeToken(token)) {
        return res.status(404).json({ message: INVALID_LINK });
      }
      const link = await ShareLink.findOne({ tokenHash: hashToken(token) });
      if (!link || linkProblem(link, new Date())) {
        return res.status(404).json({ message: INVALID_LINK });
      }
      const document = await Document.findOne({ _id: link.documentId, deleted: { $ne: true } });
      if (!document) {
        return res.status(404).json({ message: INVALID_LINK });
      }
      const userId = req.user._id.toString();
      const current = roleFor(document, userId);
      if (strongerRole(current, link.role) === current) {
        return res.json({ documentId: document._id, role: current, changed: false });
      }
      // Count the use atomically, so two people racing for the last use cannot both get in.
      const now = new Date();
      const counted = await ShareLink.findOneAndUpdate(
        {
          _id: link._id,
          revokedAt: null,
          expiresAt: { $gt: now },
          $or: [{ maxUses: null }, { $expr: { $lt: ["$uses", "$maxUses"] } }],
        },
        { $inc: { uses: 1 } },
      );
      if (!counted) {
        return res.status(404).json({ message: INVALID_LINK });
      }
      if (link.role === "editor") {
        await Document.updateOne(
          { _id: document._id },
          { $addToSet: { collaborators: req.user._id }, $pull: { viewers: req.user._id } },
        );
      } else {
        await Document.updateOne({ _id: document._id }, { $addToSet: { viewers: req.user._id } });
      }
      await recordAudit(document._id, req.user, "share-link.redeemed", {
        detail: { linkId: link._id.toString(), role: link.role, previousRole: current },
      });
      updateLiveRole(io, document._id.toString(), userId, link.role);
      res.json({ documentId: document._id, role: link.role, changed: true });
    } catch (error) {
      next(error);
    }
  });

  return router;
};
