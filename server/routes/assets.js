const express = require("express");
const { protect } = require("../middleware/auth");
const { assetLimiter } = require("../middleware/rateLimiter");
const { openDocument } = require("../utils/openDocument");
const { IMAGE_TYPES, MAX_IMAGE_BYTES, storeImage, readImage, linkImage } = require("../src/assets");

const router = express.Router();

// Decides before the upload is read, so nobody without the right to add one can make the server take it in.
const mayEdit = async (req, res, next) => {
  try {
    const opened = await openDocument(req, res, "edit", { accessOnly: true });
    if (!opened) return;
    req.document = opened.document;
    next();
  } catch (error) {
    next(error);
  }
};
const imageBody = express.raw({ type: IMAGE_TYPES, limit: MAX_IMAGE_BYTES });

router.post("/documents/:id/assets", protect, mayEdit, imageBody, async (req, res, next) => {
  try {
    res.status(201).json(await storeImage(req.document._id, req.user._id.toString(), req.body));
  } catch (error) {
    next(error);
  }
});

router.put("/documents/:id/assets/:assetId", protect, mayEdit, async (req, res, next) => {
  try {
    await linkImage(req.params.assetId, req.document._id, req.user._id.toString());
    res.json({ message: "Image added" });
  } catch (error) {
    next(error);
  }
});

router.get("/assets/:assetId", assetLimiter, protect, async (req, res, next) => {
  try {
    const image = await readImage(req.params.assetId, req.user._id.toString());
    res.set({
      "Content-Type": image.contentType,
      "Content-Disposition": "inline",
      // A stored picture never changes. "private": only the browser of the person allowed to see it may keep it.
      "Cache-Control": "private, max-age=86400",
    });
    res.send(image.data);
  } catch (error) {
    next(error);
  }
});

module.exports = router;
