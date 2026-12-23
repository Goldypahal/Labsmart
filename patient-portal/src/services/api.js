import axios from 'axios';
import { TEST_CATALOG } from './clinicalData';

const BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5001/api/v1';

export const apiClient = axios.create({
  baseURL: BASE_URL,
  timeout: 10000,
  headers: {
    'Content-Type': 'application/json',
  },
});

apiClient.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export const patientApi = {
  // Auth
  login: async (email, password) => {
    const res = await apiClient.post('/auth/login', { email, password });
    if (res.data.token) {
      localStorage.setItem('token', res.data.token);
      localStorage.setItem('currentUser', JSON.stringify(res.data.user));
    }
    return res.data;
  },

  logout: () => {
    localStorage.removeItem('token');
    localStorage.removeItem('currentUser');
  },

  getCurrentUser: () => {
    try {
      const user = localStorage.getItem('currentUser');
      return user ? JSON.parse(user) : null;
    } catch {
      return null;
    }
  },

  // Reports (from authentic backend orders)
  getReports: async () => {
    try {
      const res = await apiClient.get('/orders');
      return Array.isArray(res.data) ? res.data : [];
    } catch {
      return [];
    }
  },

  getReportById: async (id) => {
    const all = await patientApi.getReports();
    return all.find((r) => r.id === id || r.orderNumber === id) || null;
  },

  downloadReport: async (reportNumber) => {
    const res = await apiClient.get(`/reports/${encodeURIComponent(reportNumber)}/download`, {
      responseType: 'blob',
    });
    return res.data;
  },

  // Test Booking (not backed by a persisted API yet)
  getTestCatalog: () => TEST_CATALOG,

  createBooking: async () => {
    throw new Error('Home sample booking is not available yet in this version. Nothing was saved.');
  },

  // Patient Feedback & Reviews (data-driven)
  getReviews: async () => {
    try {
      const res = await apiClient.get('/reviews');
      return res.data;
    } catch {
      return {
        averageRating: null,
        reviewCount: 0,
        reviews: [],
      };
    }
  },

  getBookings: async () => [],

  getLiveCollection: async () => null,

  getHealthTrends: async () => [],

  getNotifications: async () => [],
};
