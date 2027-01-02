const Document = require("../models/Document");
const { plainTextOf } = require("../src/plainText");

/**
 * Gives documents saved by an earlier release the plain text that search reads. Safe to run at every start: it only
 * looks at documents without it. Uses the raw collection so that no document's "last edited" time changes.
 */
async function migratePlainText() {
  const cursor = Document.collection.find(
    { plainText: { $exists: false } },
    { projection: { content: 1 } },
  );
  let filled = 0;
  for await (const document of cursor) {
    await Document.collection.updateOne(
      { _id: document._id, plainText: { $exists: false } },
      { $set: { plainText: plainTextOf(document.content ?? "") } },
    );
    filled += 1;
  }
  if (filled > 0) console.log(`Prepared ${filled} documents for search`);
  return filled;
}

module.exports = { migratePlainText };
