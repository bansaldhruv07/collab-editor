import api from "./api";
import cache from "./cache";

// A folder change moves documents between lists.
const forgetLists = () => cache.invalidatePrefix("documents:");

const folderService = {
  list: async () => (await api.get("/folders")).data.folders,
  create: async (name, parent = null) => {
    const response = await api.post("/folders", { name, parent });
    forgetLists();
    return response.data;
  },
  update: async (id, changes) => {
    const response = await api.patch(`/folders/${id}`, changes);
    forgetLists();
    return response.data;
  },
  remove: async (id) => {
    const response = await api.delete(`/folders/${id}`);
    forgetLists();
    return response.data;
  },
};

export default folderService;
