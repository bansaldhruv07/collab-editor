const express = require("express");
const { protect } = require("../middleware/auth");
const { listFolders, createFolder, updateFolder, deleteFolder } = require("../src/folders");

// A person's own folders. Every one of these reads or changes only what belongs to the signed-in person.
const router = express.Router();

router.get("/", protect, async (req, res, next) => {
  try {
    res.json({ folders: await listFolders(req.user._id.toString()) });
  } catch (error) {
    next(error);
  }
});

router.post("/", protect, async (req, res, next) => {
  try {
    res.status(201).json(await createFolder(req.user._id.toString(), req.body ?? {}));
  } catch (error) {
    next(error);
  }
});

router.patch("/:id", protect, async (req, res, next) => {
  try {
    res.json(await updateFolder(req.user._id.toString(), req.params.id, req.body ?? {}));
  } catch (error) {
    next(error);
  }
});

router.delete("/:id", protect, async (req, res, next) => {
  try {
    await deleteFolder(req.user._id.toString(), req.params.id);
    res.json({ message: "Folder deleted" });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
