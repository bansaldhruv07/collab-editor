import api from "./api";
import cache from "./cache";
const register = async (name, email, password) => {
  const response = await api.post("/auth/register", { name, email, password });
  cache.clear(); // nothing cached for one account may be shown to another
  return response.data;
};
const login = async (email, password) => {
  const response = await api.post("/auth/login", { email, password });
  cache.clear();
  return response.data;
};
const logout = () => {
  cache.clear();
  localStorage.removeItem("token");
  localStorage.removeItem("user");
};
const authService = { register, login, logout };
export default authService;
