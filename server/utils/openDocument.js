const { resolveDocument } = require("../src/access");

/**
 * Gives the route the document if the signed-in person may do `action` to it. Otherwise answers the request itself
 * (404 or 403) and returns null.
 */
async function openDocument(req, res, action, options) {
  const found = await resolveDocument(req.params.id, req.user._id.toString(), action, options);
  if (!found.ok) {
    res.status(found.status).json({ message: found.message });
    return null;
  }
  return found;
}

module.exports = { openDocument };
