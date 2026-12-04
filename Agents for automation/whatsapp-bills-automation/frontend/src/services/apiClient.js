import axios from 'axios';

const baseURL = import.meta.env.VITE_API_BASE_URL || '';

export const apiClient = axios.create({
  baseURL,
  withCredentials: true,
  timeout: 20000,
  headers: {
    'Content-Type': 'application/json',
  },
});

export function extractErrorMessage(err, fallback = 'Something went wrong') {
  return (
    err?.response?.data?.error?.message ||
    err?.response?.data?.message ||
    err?.message ||
    fallback
  );
}

// Health
export async function fetchSystemHealth() {
  const { data } = await apiClient.get('/health');
  return data;
}

// Auth
export async function loginAdmin(payload) {
  const { data } = await apiClient.post('/api/auth/login', payload);
  return data;
}

export async function logoutAdmin() {
  const { data } = await apiClient.post('/api/auth/logout');
  return data;
}

export async function fetchCurrentAdmin() {
  const { data } = await apiClient.get('/api/auth/me');
  return data;
}

export async function changeAdminPassword(payload) {
  const { data } = await apiClient.post('/api/auth/change-password', payload);
  return data;
}

// Dashboard & Analytics
export async function fetchDashboardStats() {
  const { data } = await apiClient.get('/api/dashboard/stats');
  return data;
}

export async function fetchDashboardActivity(limit = 20) {
  const { data } = await apiClient.get('/api/dashboard/activity', { params: { limit } });
  return data;
}

export async function fetchDashboardAnalytics() {
  const { data } = await apiClient.get('/api/dashboard/analytics');
  return data;
}

// Bills
export async function fetchBills(params = {}) {
  const { data } = await apiClient.get('/api/bills', { params });
  return data;
}

export async function fetchBillDetails(id) {
  const { data } = await apiClient.get(`/api/bills/${id}`);
  return data;
}

export async function fetchBillDriveLink(id) {
  const { data } = await apiClient.get(`/api/bills/${id}/drive-link`);
  return data;
}

export async function retryBillUpload(id) {
  const { data } = await apiClient.post(`/api/bills/${id}/retry`);
  return data;
}

export function getBillDownloadUrl(id) {
  return `${baseURL}/api/bills/${id}/download`;
}

// Staff
export async function fetchStaff(params = {}) {
  const { data } = await apiClient.get('/api/staff', { params });
  return data;
}

export async function createStaffMember(payload) {
  const { data } = await apiClient.post('/api/staff', payload);
  return data;
}

export async function updateStaffMember(id, payload) {
  const { data } = await apiClient.put(`/api/staff/${id}`, payload);
  return data;
}

export async function deleteStaffMember(id, mode = 'deactivate') {
  const { data } = await apiClient.delete(`/api/staff/${id}`, { params: { mode } });
  return data;
}

export async function fetchStaffBills(id) {
  const { data } = await apiClient.get(`/api/staff/${id}/bills`);
  return data;
}

// Settings
export async function fetchSettings() {
  const { data } = await apiClient.get('/api/settings');
  return data;
}

export async function updateSettings(payload) {
  const { data } = await apiClient.put('/api/settings', payload);
  return data;
}
