const AuditLog = require("../models/AuditLog");

/**
 * Appends one audit entry. Best effort: a failed audit write is logged and does not undo the action it describes
 * (see KNOWN_ISSUES). `actor` and `target` are user documents (or anything with `_id` and `name`).
 */
async function recordAudit(documentId, actor, action, { target, detail } = {}) {
  try {
    await AuditLog.create({
      documentId,
      actor: actor._id,
      actorName: actor.name || "",
      action,
      target: target ? target._id : null,
      targetName: target ? target.name || "" : "",
      detail: detail || {},
    });
  } catch (err) {
    console.error("audit write failed:", err.message);
  }
}

module.exports = { recordAudit };
