// client/src/utils/api.js
import axios from "axios";

const api = axios.create({
  baseURL: "/backend",
  withCredentials: true,
  timeout: 20000,
});

// Attache le Bearer adminToken OU userToken si présent
api.interceptors.request.use((config) => {
  const adminToken = localStorage.getItem("adminToken") || sessionStorage.getItem("adminToken");
  const userToken = localStorage.getItem("userToken") || sessionStorage.getItem("userToken");

  const tokenToUse = adminToken || userToken;
  if (tokenToUse && !config.headers?.Authorization) {
    config.headers = { ...(config.headers || {}), Authorization: `Bearer ${tokenToUse}` };
  }
  return config;
});

// Une seule promesse de renouvellement est partagée entre les requêtes en attente.
let refreshPromise = null;
const getAdminToken = () => localStorage.getItem("adminToken") || sessionStorage.getItem("adminToken");
const clearTokens = () => {
  for (const key of ["adminToken", "userToken"]) {
    localStorage.removeItem(key);
    sessionStorage.removeItem(key);
  }
  delete api.defaults.headers.common.Authorization;
};
const redirectToLogin = (admin) => {
  const here = window.location.pathname + window.location.search;
  const login = admin ? "/admin/login" : "/login";
  if (!window.location.pathname.startsWith(login)) {
    window.location.assign(`${login}?next=${encodeURIComponent(here)}`);
  }
};

async function attemptAuthRefresh() {
  const { data } = await axios.post("/backend/auth/refresh", {}, { withCredentials: true, timeout: 20000 });
  const token = data?.accessToken;
  if (!token) throw new Error("Aucun jeton renvoyé par le renouvellement de session.");
  const key = getAdminToken() || ["admin", "superadmin"].includes(data.utilisateur?.role) ? "adminToken" : "userToken";
  const storage = localStorage.getItem(key) ? localStorage : sessionStorage;
  storage.setItem(key, token);
  api.defaults.headers.common.Authorization = `Bearer ${token}`;
  return token;
}

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const original = error?.config;
    const status = error?.response?.status;
    if (!original) return Promise.reject(error);
    const url = String(original.url || "");
    const authRoute = /\/auth\/(login|register|refresh|logout)/.test(url) || /\/admin\/(login|refresh|me)/.test(url);
    // Un refus de rôle (403) ne rend pas la session invalide.
    if (status !== 401 || authRoute) return Promise.reject(error);
    const admin = !!getAdminToken();
    const token = admin || localStorage.getItem("userToken") || sessionStorage.getItem("userToken");
    if (!token) return Promise.reject(error);
    if (original.__isRetry) {
      clearTokens();
      redirectToLogin(admin);
      return Promise.reject(error);
    }
    original.__isRetry = true;
    if (!refreshPromise) {
      refreshPromise = attemptAuthRefresh().finally(() => { refreshPromise = null; });
    }
    let fresh;
    try {
      fresh = await refreshPromise;
    } catch {
      clearTokens();
      redirectToLogin(admin);
      return Promise.reject(error);
    }
    original.headers = { ...(original.headers || {}), Authorization: `Bearer ${fresh}` };
    return api(original);
  }
);

export default api;
