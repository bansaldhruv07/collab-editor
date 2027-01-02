import api from "./api";
import cache from "./cache";

// Lists are kept for a short while so that going back and forth does not spend the API's request budget. Anything that
// changes what a list would show calls this.
const forgetLists = () => cache.invalidatePrefix("documents:");

const cachedGet = async (key, url, forceRefresh) => {
  if (!forceRefresh) {
    const cached = cache.get(key);
    if (cached) return cached;
  }
  const { generation } = cache;
  const response = await api.get(url);
  // Something changed, or the account did, while this was on its way: hand it back but do not keep it.
  if (generation === cache.generation) cache.set(key, response.data, 30000);
  return response.data;
};
const getCollaborators = async (id) => {
  const response = await api.get(`/documents/${id}/collaborators`);
  return response.data;
};
const addCollaborator = async (id, email, role = "editor") => {
  const response = await api.post(`/documents/${id}/collaborators`, { email, role });
  forgetLists();
  cache.invalidate(`document:${id}`);
  return response.data;
};
const changeRole = async (id, userId, role) => {
  const response = await api.patch(`/documents/${id}/collaborators/${userId}`, { role });
  cache.invalidate(`document:${id}`);
  forgetLists();
  return response.data;
};
const createShareLink = async (id, terms) => {
  const response = await api.post(`/documents/${id}/share-links`, terms);
  return response.data;
};
const getShareLinks = async (id) => {
  const response = await api.get(`/documents/${id}/share-links`);
  return response.data;
};
const revokeShareLink = async (id, linkId) => {
  const response = await api.delete(`/documents/${id}/share-links/${linkId}`);
  return response.data;
};
const redeemShareLink = async (token) => {
  const response = await api.post("/share-links/redeem", { token });
  forgetLists();
  return response.data;
};
const getAuditLog = async (id, options = {}) => {
  const response = await api.get(`/documents/${id}/audit`, { params: options });
  return response.data;
};
const removeCollaborator = async (id, userId) => {
  const response = await api.delete(`/documents/${id}/collaborators/${userId}`);
  cache.invalidate(`document:${id}`);
  forgetLists();
  return response.data;
};
const getDocuments = async (options = {}) => {
  const {
    view = "all",
    folder,
    sort = "updatedAt",
    search,
    page = 1,
    limit = 20,
    forceRefresh = false,
  } = options;
  const params = new URLSearchParams();
  if (view !== "all") params.set("view", view);
  if (folder) params.set("folder", folder);
  if (sort !== "updatedAt") params.set("sort", sort);
  if (search) params.set("search", search);
  if (page !== 1) params.set("page", page);
  if (limit !== 20) params.set("limit", limit);
  const query = params.toString();
  const url = `/documents${query ? `?${query}` : ""}`;
  // What was typed a moment ago is not worth keeping.
  if (search) return (await api.get(url)).data;
  return cachedGet(`documents:list:${query}`, url, forceRefresh);
};
/** The dashboard's counts, short lists and recent activity. */
const getHome = ({ forceRefresh = false } = {}) =>
  cachedGet("documents:home", "/documents/home", forceRefresh);
const setStar = async (id, starred) => {
  const url = `/documents/${id}/star`;
  const response = starred ? await api.put(url) : await api.delete(url);
  forgetLists();
  cache.invalidate(`document:${id}`);
  return response.data;
};
/** Moves a document to a folder ({ folderId }) or archives it ({ archived }). */
const organize = async (id, changes) => {
  const response = await api.patch(`/documents/${id}/organize`, changes);
  forgetLists();
  cache.invalidate(`document:${id}`);
  return response.data;
};
const importStars = async (ids) => {
  const response = await api.post("/documents/stars/import", { ids });
  forgetLists();
  return response.data;
};
const getDocument = async (id) => {
  // Opening a document changes what "recently opened" shows.
  forgetLists();
  const cacheKey = `document:${id}`;
  const cached = cache.get(cacheKey);
  if (cached) return cached;
  const response = await api.get(`/documents/${id}`);
  cache.set(cacheKey, response.data, 60000);
  return response.data;
};
const saveContent = async (id, content, htmlContent) => {
  const response = await api.put(`/documents/${id}/content`, {
    content,
    htmlContent,
  });
  forgetLists();
  cache.invalidate(`document:${id}`);
  return response.data;
};
const createDocument = async (title, folderId) => {
  const response = await api.post("/documents", { title, folderId: folderId || undefined });
  forgetLists();
  return response.data;
};
const updateTitle = async (id, title) => {
  const response = await api.patch(`/documents/${id}/title`, { title });
  forgetLists();
  cache.invalidate(`document:${id}`);
  return response.data;
};
const deleteDocument = async (id) => {
  const response = await api.delete(`/documents/${id}`);
  forgetLists();
  cache.invalidate(`document:${id}`);
  return response.data;
};
const getVersions = async (id) => {
  const response = await api.get(`/documents/${id}/versions`);
  return response.data;
};
const getVersion = async (documentId, versionId) => {
  const response = await api.get(`/documents/${documentId}/versions/${versionId}`);
  return response.data;
};
const createNamedVersion = async (documentId, label) => {
  const response = await api.post(`/documents/${documentId}/versions`, { label });
  return response.data;
};
const renameVersion = async (documentId, versionId, label) => {
  const response = await api.patch(`/documents/${documentId}/versions/${versionId}`, { label });
  return response.data;
};
const restoreVersion = async (documentId, versionId) => {
  const response = await api.post(`/documents/${documentId}/versions/${versionId}/restore`);
  return response.data;
};
const getActivity = async (id) => {
  const response = await api.get(`/documents/${id}/activity`);
  return response.data;
};
const duplicateDocument = async (id) => {
  const response = await api.post(`/documents/${id}/duplicate`);

  forgetLists();
  return response.data;
};
const documentService = {
  getDocuments,
  getHome,
  setStar,
  organize,
  importStars,
  getDocument,
  createDocument,
  updateTitle,
  deleteDocument,
  saveContent,
  getCollaborators,
  addCollaborator,
  removeCollaborator,
  changeRole,
  createShareLink,
  getShareLinks,
  revokeShareLink,
  redeemShareLink,
  getAuditLog,
  getVersions,
  getVersion,
  restoreVersion,
  createNamedVersion,
  renameVersion,
  getActivity,
  duplicateDocument,
  getTrash: async () => {
    const response = await api.get("/documents/trash");
    return response.data;
  },
  restoreDocument: async (id) => {
    const response = await api.post(`/documents/${id}/restore`);
    forgetLists();
    return response.data;
  },
  permanentDelete: async (id) => {
    const response = await api.delete(`/documents/${id}/permanent`);
    forgetLists();
    return response.data;
  },
};

export default documentService;
