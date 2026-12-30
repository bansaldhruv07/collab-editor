const mongoose = require("mongoose");
const Document = require("../models/Document");
const Version = require("../models/Version");

/**
 * Moves versions still stored inside their document into their own collection. Safe to run at every start: it only
 * looks at documents that still have the old array, a version already copied is left alone (same _id), and the array
 * is removed only after every one of its versions has been found in the new collection.
 *
 * Uses the raw collections because `versions` is no longer part of the Document schema.
 */
async function migrateVersions() {
  const cursor = Document.collection.find(
    { versions: { $exists: true } },
    { projection: { versions: 1 } },
  );
  let moved = 0;
  for await (const document of cursor) {
    const versions = (document.versions ?? []).map((v) => ({
      ...v,
      _id: v._id ?? new mongoose.Types.ObjectId(),
      documentId: document._id,
    }));
    if (versions.length > 0) {
      await Version.collection.bulkWrite(
        versions.map((version) => ({
          updateOne: {
            filter: { _id: version._id },
            update: { $setOnInsert: version },
            upsert: true,
          },
        })),
      );
      const found = await Version.collection.countDocuments({
        _id: { $in: versions.map((v) => v._id) },
        documentId: document._id,
      });
      if (found !== versions.length) {
        throw new Error(`could not move the versions of document ${String(document._id)}`);
      }
    }
    await Document.collection.updateOne({ _id: document._id }, { $unset: { versions: "" } });
    moved += versions.length;
  }
  if (moved > 0) console.log(`Moved ${moved} saved versions into their own collection`);
  return moved;
}

module.exports = { migrateVersions };
