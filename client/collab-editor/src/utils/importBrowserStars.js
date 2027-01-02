import documentService from "../services/documentService";

/**
 * Earlier releases kept stars in this browser only. Hands them to the account, once: the browser copy is removed after
 * the server has them. Resolves true when there were any.
 */
export default async function importBrowserStars(userId) {
  if (!userId) return false;
  const key = `converge.starred.${userId}`;
  let ids;
  try {
    ids = JSON.parse(localStorage.getItem(key) || "null");
  } catch {
    return false;
  }
  if (!Array.isArray(ids)) return false;
  if (ids.length > 0) await documentService.importStars(ids);
  localStorage.removeItem(key);
  return ids.length > 0;
}
