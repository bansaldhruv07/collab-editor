import api from "./api";
import cache from "./cache";
const getCollaborators = async (id) => {
  const response = await api.get(`/documents/${id}/collaborators`);
  return response.data;
};
const addCollaborator = async (id, email, role = "editor") => {
  const response = await api.post(`/documents/${id}/collaborators`, { email, role });
  cache.invalidate(`document:${id}`);
  return response.data;
};
const changeRole = async (id, userId, role) => {
  const response = await api.patch(`/documents/${id}/collaborators/${userId}`, { role });
  cache.invalidate(`document:${id}`);
  cache.invalidatePrefix("documents:list");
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
  cache.invalidatePrefix("documents:list");
  return response.data;
};
const getAuditLog = async (id, options = {}) => {
  const response = await api.get(`/documents/${id}/audit`, { params: options });
  return response.data;
};
const removeCollaborator = async (id, userId) => {
  const response = await api.delete(`/documents/${id}/collaborators/${userId}`);
  cache.invalidate(`document:${id}`);
  cache.invalidatePrefix("documents:list");
  return response.data;
};
const getDocuments = async (options = {}) => {
  const { search, page = 1, limit = 20, forceRefresh = false } = options;
  const cacheKey = `documents:list:${search || ""}:${page}:${limit}`;
  if (!forceRefresh && !search) {
    const cached = cache.get(cacheKey);
    if (cached) return cached;
  }
  const params = new URLSearchParams();
  if (search) params.append("search", search);
  if (page !== 1) params.append("page", page);
  if (limit !== 20) params.append("limit", limit);
  const url = `/documents${params.toString() ? `?${params}` : ""}`;
  const response = await api.get(url);
  if (!search) {
    cache.set(cacheKey, response.data, 30000);
  }
  return response.data;
};
const getDocument = async (id) => {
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
  cache.invalidate(`document:${id}`);
  return response.data;
};
const createDocument = async (title) => {
  const response = await api.post("/documents", { title });
  cache.invalidatePrefix("documents:list");
  return response.data;
};
const updateTitle = async (id, title) => {
  const response = await api.patch(`/documents/${id}/title`, { title });
  cache.invalidatePrefix("documents:list");
  cache.invalidate(`document:${id}`);
  return response.data;
};
const deleteDocument = async (id) => {
  const response = await api.delete(`/documents/${id}`);
  cache.invalidatePrefix("documents:list");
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

  cache.invalidatePrefix("documents:list");
  return response.data;
};
const documentService = {
  getDocuments,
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
    cache.invalidatePrefix("documents:list");
    return response.data;
  },
  permanentDelete: async (id) => {
    const response = await api.delete(`/documents/${id}/permanent`);
    return response.data;
  },
};

export default documentService;
