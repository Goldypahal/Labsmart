import axios from 'axios';
import { IS_DEMO_MODE, API_BASE_URL } from '../config/env';
import { TEST_CATALOG } from './clinicalData';
import { mapOrderToSample } from './sampleMapper';

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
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

// Dedicated synthetic demo samples (used ONLY if IS_DEMO_MODE is explicitly enabled)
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

// In-memory billing and QC stubs removed (Phase 3): fail loudly on writes until backed by real APIs.

export const labApi = {
  // Auth
  login: async (email, password) => {
    const res = await apiClient.post('/auth/login', { email, password });
    if (res.data?.token) {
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

  // Backend orders (Authoritative from /api/orders)
  getOrders: async () => {
    try {
      const res = await apiClient.get('/orders');
      return Array.isArray(res.data) ? res.data : [];
    } catch (err) {
      if (IS_DEMO_MODE) {
        return DEMO_SAMPLES;
      }
      throw new Error(err.response?.data?.message || 'Unable to connect to laboratory orders API');
    }
  },

  // Accession & Samples mapped from authentic backend orders (no fabricated clinical data)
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
    return samples.find((s) => s.id === id || s.accessionNumber === id) || null;
  },

  createAccession: async (sampleData) => {
    return {
      id: `SMP-${Date.now()}`,
      accessionNumber: `ACC-${Date.now()}`,
      ...sampleData,
      status: 'RECEIVED',
      lifecycle: 'RECEIVED',
      createdAt: new Date().toISOString(),
    };
  },

  // Authentic workflow APIs (Phase 2+)
  registerPatient: async (payload) => (await apiClient.post('/patients', payload)).data,
  createOrder: async (payload) => (await apiClient.post('/orders', payload)).data,
  collectSample: async (orderId, payload) => (await apiClient.post(`/orders/${orderId}/samples`, payload)).data,
  receiveSample: async (sampleId) => (await apiClient.patch(`/samples/${sampleId}/receive`)).data,
  rejectSample: async (sampleId, reason) => (await apiClient.patch(`/samples/${sampleId}/reject`, { reason })).data,
  enterResults: async (orderId, parameters) => (await apiClient.post(`/orders/${orderId}/results`, { parameters })).data,
  validateResults: async (orderId) => (await apiClient.post(`/orders/${orderId}/results/validate`)).data,
  authorizeResults: async (orderId) => (await apiClient.post(`/orders/${orderId}/results/authorize`)).data,
  amendResults: async (orderId, reason, parameters) =>
    (await apiClient.post(`/orders/${orderId}/results/amend`, { reason, parameters })).data,
  releaseReport: async (orderId) => (await apiClient.post(`/orders/${orderId}/reports/release`)).data,
  downloadReport: async (reportNumber) =>
    (await apiClient.get(`/reports/${encodeURIComponent(reportNumber)}/download`, { responseType: 'blob' })).data,

  // Legacy stubs kept failing loudly per M0 safety regression guard
  updateSampleResults: async () => {
    throw new Error('Saving results is not available yet in this version. Nothing was saved.');
  },

  // Result saving and report release are not connected to the backend yet.
  // They fail loudly instead of pretending to succeed (M0 safety fix).
  // Real implementations: result entry (T-037), authorization (T-039), PDF reports (T-040).
  saveTestResults: async () => {
    throw new Error('Saving results is not available yet in this version. Nothing was saved.');
  },

  verifyAndReleaseReport: async () => {
    throw new Error('Report authorization and release are not available yet in this version. Nothing was released.');
  },

  // Test reference parameters
  getTestCatalog: () => TEST_CATALOG,

  // Quality Control (persisted backend API not available yet)
  getQualityLogs: async () => [],

  addQualityLog: async () => {
    throw new Error('Saving QC logs is not available yet in this version. Nothing was saved.');
  },

  // Billing (persisted backend API not available yet)
  getInvoices: async () => [],

  // Feedback & Reviews (Strictly data-driven with honest empty fallback)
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
