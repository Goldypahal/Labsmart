import axios from 'axios';
import { IS_DEMO_MODE, API_BASE_URL } from '../config/env';
import { mapOrderToSample } from './sampleMapper';

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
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

function extractError(err, fallback) {
  const msg = err?.response?.data?.error?.message || err?.response?.data?.message || err?.message || fallback;
  return new Error(msg);
}

const DEMO_SAMPLES = [
  {
    id: 'DEMO-SMP-001',
    accessionNumber: 'DEMO-ACC-001',
    patientId: 101,
    patientName: 'Demo Patient 001',
    age: 45,
    gender: 'Male',
    testPanel: 'Complete Blood Count (CBC)',
    specimen: 'Whole Blood (EDTA Tube)',
    collectionTime: '2026-09-25 09:00 AM',
    status: 'RECEIVED',
    lifecycle: 'RECEIVED',
    priority: 'Routine',
    resultsEntered: false,
    results: [],
  },
];

export const labApi = {
  // Auth
  login: async (email, password, totpCode) => {
    try {
      const res = await apiClient.post('/auth/login', {
        email,
        password,
        ...(totpCode ? { totpCode } : {}),
      });
      if (res.data?.token) {
        localStorage.setItem('token', res.data.token);
        localStorage.setItem('currentUser', JSON.stringify(res.data.user));
      }
      return res.data;
    } catch (err) {
      throw extractError(err, 'Login failed');
    }
  },

  logout: async () => {
    try {
      await apiClient.post('/auth/logout');
    } finally {
      localStorage.removeItem('token');
      localStorage.removeItem('currentUser');
    }
  },

  getCurrentUser: () => {
    try {
      const user = localStorage.getItem('currentUser');
      return user ? JSON.parse(user) : null;
    } catch {
      return null;
    }
  },

  getCatalog: async () => {
    try {
      const res = await apiClient.get('/tests');
      return Array.isArray(res.data?.data) ? res.data.data : [];
    } catch (err) {
      throw extractError(err, 'Unable to load test catalog');
    }
  },

  // Backward-compatible helper name for components that expect synchronous catalog lookup
  getTestCatalog: () => [],

  // Patients & Orders
  getPatients: async () => {
    try {
      const res = await apiClient.get('/patients');
      return Array.isArray(res.data) ? res.data : [];
    } catch (err) {
      throw extractError(err, 'Unable to load patients');
    }
  },

  registerPatient: async (payload) => {
    try {
      const res = await apiClient.post('/patients', payload);
      return res.data;
    } catch (err) {
      throw extractError(err, 'Unable to register patient');
    }
  },

  getOrders: async () => {
    try {
      const res = await apiClient.get('/orders');
      return Array.isArray(res.data) ? res.data : [];
    } catch (err) {
      if (IS_DEMO_MODE) return DEMO_SAMPLES;
      throw extractError(err, 'Unable to connect to laboratory orders API');
    }
  },

  createOrder: async (payload) => {
    try {
      const res = await apiClient.post('/orders', payload);
      return res.data;
    } catch (err) {
      throw extractError(err, 'Unable to create order');
    }
  },

  getSamples: async () => {
    try {
      const orders = await labApi.getOrders();
      return orders.map(mapOrderToSample);
    } catch (err) {
      if (IS_DEMO_MODE) return DEMO_SAMPLES;
      throw err;
    }
  },

  getSampleById: async (id) => {
    const samples = await labApi.getSamples();
    return samples.find((s) => s.id === id || s.orderId === id || s.accessionNumber === id) || null;
  },

  // Real workflow endpoints — every method surfaces backend errors and never fakes success
  collectSample: async (orderId, payload) => {
    try {
      const res = await apiClient.post(`/orders/${orderId}/samples`, payload);
      return res.data;
    } catch (err) {
      throw extractError(err, 'Unable to collect sample');
    }
  },

  receiveSample: async (sampleId) => {
    try {
      const res = await apiClient.patch(`/samples/${sampleId}/receive`);
      return res.data;
    } catch (err) {
      throw extractError(err, 'Unable to receive sample');
    }
  },

  rejectSample: async (sampleId, reason) => {
    try {
      const res = await apiClient.patch(`/samples/${sampleId}/reject`, { reason });
      return res.data;
    } catch (err) {
      throw extractError(err, 'Unable to reject sample');
    }
  },

  enterResults: async (orderId, parameters) => {
    try {
      const res = await apiClient.post(`/orders/${orderId}/results`, { parameters });
      return res.data;
    } catch (err) {
      throw extractError(err, 'Unable to save results');
    }
  },

  validateResults: async (orderId) => {
    try {
      const res = await apiClient.post(`/orders/${orderId}/results/validate`);
      return res.data;
    } catch (err) {
      throw extractError(err, 'Unable to validate results');
    }
  },

  authorizeResults: async (orderId) => {
    try {
      const res = await apiClient.post(`/orders/${orderId}/results/authorize`);
      return res.data;
    } catch (err) {
      throw extractError(err, 'Unable to authorize results');
    }
  },

  amendResults: async (orderId, reason, parameters) => {
    try {
      const res = await apiClient.post(`/orders/${orderId}/results/amend`, { reason, parameters });
      return res.data;
    } catch (err) {
      throw extractError(err, 'Unable to amend results');
    }
  },

  releaseReport: async (orderId) => {
    try {
      const res = await apiClient.post(`/orders/${orderId}/reports/release`);
      return res.data;
    } catch (err) {
      throw extractError(err, 'Unable to release report');
    }
  },

  downloadReport: async (reportNumber) => {
    try {
      const res = await apiClient.get(`/reports/${encodeURIComponent(reportNumber)}/download`, {
        responseType: 'blob',
      });
      return {
        blob: res.data,
        checksum: res.headers['x-checksum-sha256'] || null,
      };
    } catch (err) {
      throw extractError(err, 'Unable to download report');
    }
  },

  // Quality Control & Billing (not backed by persisted APIs yet)
  getQualityLogs: async () => [],
  addQualityLog: async () => {
    throw new Error('Saving QC logs is not available yet in this version. Nothing was saved.');
  },
  getInvoices: async () => [],

  // Feedback & Reviews (strictly data-driven)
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
};
