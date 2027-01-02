const OpLog = require("../models/OpLog");
const ShareLink = require("../models/ShareLink");
const AuditLog = require("../models/AuditLog");
const Version = require("../models/Version");
const DocumentState = require("../models/DocumentState");
const { releaseImages } = require("../src/assets");

/** Deletes everything that belongs to documents which are gone for good (not the documents themselves). */
async function purgeDocumentData(documentIds) {
  const filter = { documentId: { $in: documentIds } };
  await Promise.all([
    OpLog.deleteMany(filter),
    ShareLink.deleteMany(filter),
    AuditLog.deleteMany(filter),
    Version.deleteMany(filter),
    DocumentState.deleteMany(filter),
    releaseImages(documentIds),
  ]);
}

module.exports = { purgeDocumentData };
