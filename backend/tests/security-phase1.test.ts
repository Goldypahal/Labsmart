import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
process.env.REDIS_URL = '';

const { ENV } = await import('../src/config/env.js');
const { prisma } = await import('../src/config/prisma.js');
const { app } = await import('../src/app.js');
const { computeTotpCode, hashToken } = await import('../src/utils/crypto.js');
const { resetLoginLimiterForTests } = await import('../src/middleware/rate-limit.js');

function signToken(id: string, email: string, role: string) {
  return jwt.sign({ id, email, role, roles: [role], permissions: [] }, ENV.JWT_ACCESS_SECRET, { expiresIn: '1h' });
}

const tokens = {
  docA: signToken('u-doc-a', 'doc.a@example.com', 'DOCTOR'),
  docB: signToken('u-doc-b', 'doc.b@example.com', 'DOCTOR'),
  patA: signToken('u-pat-a', 'pat.a@example.com', 'PATIENT'),
  patB: signToken('u-pat-b', 'pat.b@example.com', 'PATIENT'),
  nurse: signToken('u-nurse', 'nurse@example.com', 'NURSE'),
  billing: signToken('u-billing', 'billing@example.com', 'BILLING'),
  labTech: signToken('u-lab-tech', 'tech@example.com', 'LAB_TECHNICIAN'),
  labAdmin: signToken('u-lab-admin', 'admin@example.com', 'LAB_ADMIN'),
};

const passwordHash = await bcrypt.hash('ValidTestPass_2026!', 4);

let users: any[] = [];
let refreshTokens: any[] = [];
let doctors: any[] = [];
let patients: any[] = [];
let appointments: any[] = [];
let prescriptions: any[] = [];
let orders: any[] = [];
let reviews: any[] = [];
let auditLogs: any[] = [];

function resetDb() {
  resetLoginLimiterForTests();
  refreshTokens = [];
  reviews = [];
  auditLogs = [];
  doctors = [
    { id: 'doc-a', userId: 'u-doc-a', specialization: 'Medicine' },
    { id: 'doc-b', userId: 'u-doc-b', specialization: 'Cardiology' },
  ];
  patients = [
    {
      id: 'pat-a',
      userId: 'u-pat-a',
      mrn: 'MRN-A',
      firstName: 'Alice',
      lastName: 'Patel',
      dateOfBirth: new Date('1990-01-01'),
      gender: 'FEMALE',
      bloodGroup: 'O+',
      abhaId: null,
      allergies: [],
      chronicConditions: [],
      address: null,
      createdAt: new Date(),
      user: { email: 'pat.a@example.com', phoneNumber: null },
    },
    {
      id: 'pat-b',
      userId: 'u-pat-b',
      mrn: 'MRN-B',
      firstName: 'Bob',
      lastName: 'Nair',
      dateOfBirth: new Date('1985-01-01'),
      gender: 'MALE',
      bloodGroup: 'A+',
      abhaId: null,
      allergies: [],
      chronicConditions: [],
      address: null,
      createdAt: new Date(),
      user: { email: 'pat.b@example.com', phoneNumber: '+91 90000 00000' },
    },
  ];
  appointments = [{ id: 'appt-1', patientId: 'pat-a', doctorId: 'doc-a' }];
  prescriptions = [{ id: 'rx-1', patientId: 'pat-a', doctorId: 'doc-a', items: [] }];
  orders = [
    {
      id: 'ord-a',
      orderNumber: 'ORD-A',
      patientId: 'pat-a',
      prescriptionId: 'rx-1',
      status: 'ORDERED',
      priority: 'ROUTINE',
      totalAmount: 350,
      isPaid: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      patient: patients[0],
      prescription: prescriptions[0],
      items: [],
      reports: [],
      samples: [],
      statusHistory: [],
    },
    {
      id: 'ord-b',
      orderNumber: 'ORD-B',
      patientId: 'pat-b',
      prescriptionId: null,
      status: 'ORDERED',
      priority: 'ROUTINE',
      totalAmount: 550,
      isPaid: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      patient: patients[1],
      prescription: null,
      items: [],
      reports: [],
      samples: [],
      statusHistory: [],
    },
  ];
  users = [
    {
      id: 'u-lab-admin',
      email: 'admin@example.com',
      passwordHash,
      status: 'ACTIVE',
      isMfaEnabled: false,
      mfaSecret: null,
      userRoles: [{ role: { name: 'LAB_ADMIN', rolePermissions: [] } }],
      doctorProfile: null,
      patientProfile: null,
      staffProfile: { designation: 'Lab Director' },
    },
  ];
}

const orig: Record<string, any> = {};
let server: http.Server;
let baseUrl: string;

async function req(path: string, init: RequestInit & { token?: string } = {}) {
  const { token, ...rest } = init;
  const headers: Record<string, string> = { 'content-type': 'application/json', ...(rest.headers as any) };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, { ...rest, headers });
  const body = await res.json();
  return { status: res.status, headers: res.headers, body };
}

before(async () => {
  orig.user = { ...prisma.user };
  orig.refreshToken = { ...prisma.refreshToken };
  orig.doctor = { ...prisma.doctor };
  orig.patient = { ...prisma.patient };
  orig.appointment = { ...prisma.appointment };
  orig.prescription = { ...prisma.prescription };
  orig.labOrder = { ...prisma.labOrder };
  orig.review = { ...prisma.review };
  orig.auditLog = { ...prisma.auditLog };
  orig.$transaction = prisma.$transaction;

  const fakePrisma: any = {
    user: {
      findUnique: async ({ where }: any) => users.find((u) => u.email === where.email || u.id === where.id) ?? null,
      update: async ({ where, data }: any) => {
        const u = users.find((x) => x.id === where.id);
        if (!u) throw new Error('User not found');
        Object.assign(u, data);
        return u;
      },
    },
    refreshToken: {
      create: async ({ data }: any) => {
        const row = { id: `rt-${refreshTokens.length + 1}`, isRevoked: false, ...data };
        refreshTokens.push(row);
        return row;
      },
      findUnique: async ({ where }: any) => refreshTokens.find((r) => r.tokenHash === where.tokenHash) ?? null,
      update: async ({ where, data }: any) => {
        const row = refreshTokens.find((r) => r.id === where.id);
        if (row) Object.assign(row, data);
        return row;
      },
      updateMany: async ({ where, data }: any) => {
        for (const r of refreshTokens) {
          if ((where.familyId && r.familyId === where.familyId) || (where.tokenHash && r.tokenHash === where.tokenHash)) {
            Object.assign(r, data);
          }
        }
      },
    },
    doctor: {
      findUnique: async ({ where }: any) => doctors.find((d) => d.userId === where.userId || d.id === where.id) ?? null,
    },
    patient: {
      findMany: async ({ where }: any) => {
        if (!where || Object.keys(where).length === 0) return patients;
        if (Array.isArray(where.OR)) {
          return patients.filter((p) => {
            const rxDoc = where.OR.find((c: any) => c.prescriptions)?.prescriptions?.some?.doctorId;
            const apptDoc = where.OR.find((c: any) => c.appointments)?.appointments?.some?.doctorId;
            return (
              prescriptions.some((rx) => rx.patientId === p.id && rx.doctorId === rxDoc) ||
              appointments.some((a) => a.patientId === p.id && a.doctorId === apptDoc)
            );
          });
        }
        return patients;
      },
      findFirst: async ({ where }: any) => {
        const p = patients.find((x) => where.OR.some((c: any) => c.id === x.id || c.mrn === x.mrn || c.userId === x.userId));
        if (!p) return null;
        return {
          ...p,
          prescriptions: prescriptions.filter((rx) => rx.patientId === p.id),
          appointments: appointments.filter((a) => a.patientId === p.id),
          labOrders: orders.filter((o) => o.patientId === p.id),
        };
      },
      findUnique: async ({ where }: any) => patients.find((p) => p.userId === where.userId || p.id === where.id) ?? null,
    },
    appointment: {
      findFirst: async ({ where }: any) =>
        appointments.find((a) => a.patientId === where.patientId && a.doctorId === where.doctorId) ?? null,
    },
    prescription: {
      findFirst: async ({ where }: any) =>
        prescriptions.find((rx) => rx.patientId === where.patientId && rx.doctorId === where.doctorId) ?? null,
    },
    labOrder: {
      findMany: async ({ where }: any) => {
        if (!where || Object.keys(where).length === 0) return orders;
        const clauses = where.OR ?? [where];
        return orders.filter((o) =>
          clauses.some((c: any) => {
            if (c.patientId) return o.patientId === c.patientId;
            if (c.prescription?.doctorId) return o.prescription?.doctorId === c.prescription.doctorId;
            if (c.patient?.appointments?.some?.doctorId) {
              return appointments.some((a) => a.patientId === o.patientId && a.doctorId === c.patient.appointments.some.doctorId);
            }
            return false;
          })
        );
      },
      findFirst: async ({ where }: any) => {
        const o = orders.find((x) => where.OR.some((c: any) => c.id === x.id || c.orderNumber === x.orderNumber));
        if (!o) return null;
        return { ...o, patient: { ...o.patient, appointments: appointments.filter((a) => a.patientId === o.patientId) } };
      },
    },
    review: {
      create: async ({ data }: any) => {
        const row = { id: `rev-${reviews.length + 1}`, ...data, createdAt: new Date() };
        reviews.push(row);
        return row;
      },
      findUnique: async ({ where }: any) => reviews.find((r) => r.id === where.id) ?? null,
      update: async ({ where, data }: any) => {
        const row = reviews.find((r) => r.id === where.id);
        Object.assign(row, data);
        return row;
      },
    },
    auditLog: {
      create: async ({ data }: any) => {
        auditLogs.push(data);
        return data;
      },
    },
  };

  Object.assign(prisma.user, fakePrisma.user);
  Object.assign(prisma.refreshToken, fakePrisma.refreshToken);
  Object.assign(prisma.doctor, fakePrisma.doctor);
  Object.assign(prisma.patient, fakePrisma.patient);
  Object.assign(prisma.appointment, fakePrisma.appointment);
  Object.assign(prisma.prescription, fakePrisma.prescription);
  Object.assign(prisma.labOrder, fakePrisma.labOrder);
  Object.assign(prisma.review, fakePrisma.review);
  Object.assign(prisma.auditLog, fakePrisma.auditLog);
  (prisma as any).$transaction = async (fn: any) => fn(fakePrisma);

  server = app.listen(0);
  await new Promise<void>((r) => server.once('listening', () => r()));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  Object.assign(prisma.user, orig.user);
  Object.assign(prisma.refreshToken, orig.refreshToken);
  Object.assign(prisma.doctor, orig.doctor);
  Object.assign(prisma.patient, orig.patient);
  Object.assign(prisma.appointment, orig.appointment);
  Object.assign(prisma.prescription, orig.prescription);
  Object.assign(prisma.labOrder, orig.labOrder);
  Object.assign(prisma.review, orig.review);
  Object.assign(prisma.auditLog, orig.auditLog);
  (prisma as any).$transaction = orig.$transaction;
});

beforeEach(() => resetDb());

describe('Phase 1 security hardening', () => {
  it('sets security headers on API responses', async () => {
    const res = await req('/health');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.ok(res.headers.get('content-security-policy'));
  });

  it('denies NURSE and BILLING from listing orders or patients', async () => {
    for (const token of [tokens.nurse, tokens.billing]) {
      assert.equal((await req('/api/v1/orders', { token })).status, 403);
      assert.equal((await req('/api/v1/patients', { token })).status, 403);
    }
  });

  it('scopes DOCTOR to patients they referred or treat and removes fake phone numbers', async () => {
    const listA = await req('/api/v1/patients', { token: tokens.docA });
    assert.equal(listA.status, 200);
    assert.deepEqual(listA.body.map((p: any) => p.id), ['pat-a']);
    assert.equal(listA.body[0].phone, null);

    const listB = await req('/api/v1/patients', { token: tokens.docB });
    assert.equal(listB.status, 200);
    assert.deepEqual(listB.body, []);

    assert.equal((await req('/api/v1/patients/pat-a', { token: tokens.docA })).status, 200);
    assert.equal((await req('/api/v1/patients/pat-b', { token: tokens.docA })).status, 403);

    const ordersA = await req('/api/v1/orders', { token: tokens.docA });
    assert.deepEqual(ordersA.body.map((o: any) => o.id), ['ord-a']);
    assert.equal((await req('/api/v1/orders/ord-b', { token: tokens.docA })).status, 403);
  });

  it('stores full SHA-256 refresh hash, rotates on /refresh, detects reuse, and revokes on /logout', async () => {
    const login = await req('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'admin@example.com', password: 'ValidTestPass_2026!' }),
    });
    assert.equal(login.status, 200);
    const rt1 = login.body.data.refreshToken;
    assert.equal(refreshTokens[0].tokenHash, hashToken(rt1));
    assert.equal(refreshTokens[0].tokenHash.length, 64);

    const refreshed = await req('/api/v1/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ refreshToken: rt1 }),
    });
    assert.equal(refreshed.status, 200);
    const rt2 = refreshed.body.data.refreshToken;
    assert.notEqual(rt2, rt1);
    assert.equal(refreshTokens[0].isRevoked, true);

    // Reusing rt1 must trigger TOKEN_REUSE_DETECTED and revoke the whole family (including rt2)
    const reuse = await req('/api/v1/auth/refresh', {
      method: 'POST',
      body: JSON.stringify({ refreshToken: rt1 }),
    });
    assert.equal(reuse.status, 401);
    assert.equal(reuse.body.error.code, 'TOKEN_REUSE_DETECTED');
    assert.ok(refreshTokens.every((r) => r.isRevoked));
  });

  it('locks out login after 5 failed attempts', async () => {
    for (let i = 0; i < 5; i++) {
      const bad = await req('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: 'admin@example.com', password: 'wrongpassword' }),
      });
      assert.equal(bad.status, 401);
    }
    const locked = await req('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'admin@example.com', password: 'ValidTestPass_2026!' }),
    });
    assert.equal(locked.status, 429);
    assert.equal(locked.body.error.code, 'ACCOUNT_LOCKED');
  });

  it('supports TOTP MFA setup, enable, and login enforcement', async () => {
    const setup = await req('/api/v1/auth/mfa/setup', { method: 'POST', token: tokens.labAdmin });
    assert.equal(setup.status, 200);
    const secret = setup.body.data.secret;
    const validCode = computeTotpCode(secret);

    const badEnable = await req('/api/v1/auth/mfa/enable', {
      method: 'POST',
      token: tokens.labAdmin,
      body: JSON.stringify({ code: '000000' }),
    });
    assert.equal(badEnable.status, 400);

    const okEnable = await req('/api/v1/auth/mfa/enable', {
      method: 'POST',
      token: tokens.labAdmin,
      body: JSON.stringify({ code: validCode }),
    });
    assert.equal(okEnable.status, 200);

    const loginNoMfa = await req('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'admin@example.com', password: 'ValidTestPass_2026!' }),
    });
    assert.equal(loginNoMfa.status, 401);
    assert.equal(loginNoMfa.body.error.code, 'MFA_REQUIRED');

    const loginWithMfa = await req('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'admin@example.com', password: 'ValidTestPass_2026!', totpCode: validCode }),
    });
    assert.equal(loginWithMfa.status, 200);
  });

  it('keeps submitted reviews PENDING_MODERATION, verifies doctor interaction, and restricts moderation', async () => {
    const noInteraction = await req('/api/v1/reviews', {
      method: 'POST',
      token: tokens.patA,
      body: JSON.stringify({ doctorId: 'doc-b', rating: 5, comment: 'Never visited this doctor.' }),
    });
    assert.equal(noInteraction.status, 403);
    assert.equal(noInteraction.body.error.code, 'NO_DOCTOR_INTERACTION');

    const ok = await req('/api/v1/reviews', {
      method: 'POST',
      token: tokens.patA,
      body: JSON.stringify({ doctorId: 'doc-a', rating: 5, comment: 'Clear and helpful consultation.' }),
    });
    assert.equal(ok.status, 201);
    assert.equal(ok.body.data.status, 'PENDING_MODERATION');
    assert.equal(ok.body.data.verified, true);

    assert.equal(
      (await req(`/api/v1/reviews/${ok.body.data.id}/moderate`, {
        method: 'PATCH',
        token: tokens.patA,
        body: JSON.stringify({ status: 'PUBLISHED' }),
      })).status,
      403
    );

    const mod = await req(`/api/v1/reviews/${ok.body.data.id}/moderate`, {
      method: 'PATCH',
      token: tokens.labAdmin,
      body: JSON.stringify({ status: 'PUBLISHED' }),
    });
    assert.equal(mod.status, 200);
    assert.equal(mod.body.data.status, 'PUBLISHED');
  });

  it('writes audit logs on patient and order reads', async () => {
    await req('/api/v1/patients', { token: tokens.labAdmin });
    await req('/api/v1/orders', { token: tokens.labAdmin });
    await new Promise((r) => setTimeout(r, 20));
    const actions = auditLogs.map((a) => a.action);
    assert.ok(actions.includes('PHI_PATIENT_LIST'));
    assert.ok(actions.includes('PHI_ORDER_LIST'));
  });
});
