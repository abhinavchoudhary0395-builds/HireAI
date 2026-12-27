import axios from 'axios';
export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || 'http://localhost:5000/api',
  withCredentials: true,
  timeout: 120000,
});
api.interceptors.response.use(response => response, async error => {
  const original = error.config as (typeof error.config & { _retried?: boolean });
  if (error.response?.status === 401 && original && !original._retried && !original.url?.includes('/auth/login') && !original.url?.includes('/auth/register') && !original.url?.includes('/auth/refresh')) {
    original._retried = true;
    try { refreshing ??= api.post('/auth/refresh').finally(() => { refreshing = null; }); await refreshing; return api(original); } catch { window.dispatchEvent(new Event('hireai:unauthorized')); }
  }
  return Promise.reject(error);
});
