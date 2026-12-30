const Document = require("../models/Document");
const { purgeDocumentData } = require("../utils/purgeDocumentData");

const cleanupTrash = async () => {
  try {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const expired = { deleted: true, deletedAt: { $lt: thirtyDaysAgo } };
    const ids = (await Document.find(expired).select("_id")).map((d) => d._id);
    await purgeDocumentData(ids);
    const result = await Document.deleteMany(expired);

    if (result.deletedCount > 0) {
      console.log(`Cleanup: permanently deleted ${result.deletedCount} expired documents`);
    }
  } catch (err) {
    console.error("Trash cleanup error:", err.message);
  }
};

module.exports = cleanupTrash;
