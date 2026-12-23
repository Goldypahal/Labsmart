import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import jwt from 'jsonwebtoken';

// Ensure Redis does not attempt a network connection during tests
process.env.NODE_ENV = 'test';
process.env.REDIS_URL = '';

const { ENV } = await import('../src/config/env.js');
const { prisma } = await import('../src/config/prisma.js');
const { app } = await import('../src/app.js');

const BASE_PATHS = ['/api/prescriptions', '/api/v1/prescriptions'] as const;

type RoleTokenOptions = {
  id: string;
  email: string;
  role: string;
  roles?: string[];
};

function signToken(user: RoleTokenOptions): string {
  return jwt.sign(
    {
      id: user.id,
      email: user.email,
      role: user.role,
      roles: user.roles ?? [user.role],
      permissions: [],
    },
    ENV.JWT_ACCESS_SECRET,
    { expiresIn: '1h' },
  );
}

const tokens = {
  doctorA: signToken({ id: 'user-doc-a', email: 'doc.a@example.com', role: 'DOCTOR' }),
  doctorB: signToken({ id: 'user-doc-b', email: 'doc.b@example.com', role: 'DOCTOR' }),
  doctorNoProfile: signToken({ id: 'user-doc-orphan', email: 'doc.orphan@example.com', role: 'DOCTOR' }),
  patientA: signToken({ id: 'user-pat-a', email: 'pat.a@example.com', role: 'PATIENT' }),
  patientB: signToken({ id: 'user-pat-b', email: 'pat.b@example.com', role: 'PATIENT' }),
  patientNoProfile: signToken({ id: 'user-pat-orphan', email: 'pat.orphan@example.com', role: 'PATIENT' }),
  labAdmin: signToken({ id: 'user-lab-admin', email: 'lab.admin@example.com', role: 'LAB_ADMIN' }),
  labSupervisor: signToken({ id: 'user-lab-sup', email: 'lab.sup@example.com', role: 'LAB_SUPERVISOR' }),
  labTech: signToken({ id: 'user-lab-tech', email: 'lab.tech@example.com', role: 'LAB_TECHNICIAN' }),
  receptionist: signToken({ id: 'user-recep', email: 'recep@example.com', role: 'RECEPTIONIST' }),
  superAdmin: signToken({ id: 'user-super', email: 'super@example.com', role: 'SUPER_ADMIN' }),
  nurse: signToken({ id: 'user-nurse', email: 'nurse@example.com', role: 'NURSE' }),
  billing: signToken({ id: 'user-billing', email: 'billing@example.com', role: 'BILLING' }),
};

// In-memory fake database state
interface FakePrescription {
  id: string;
  doctorId: string;
  patientId: string;
  status: string;
  notes?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface FakePrescriptionItem {
  id: string;
  prescriptionId: string;
  testName: string;
  testCatalogId: string | null;
}

interface FakeOrder {
  id: string;
  orderNumber: string;
  patientId: string;
  prescriptionId: string;
  facilityId: string;
  status: string;
  priority: string;
  totalAmount: number;
  createdAt: Date;
  updatedAt: Date;
}

interface FakeOrderItem {
  id: string;
  orderId: string;
  testCatalogId: string;
  price: number;
}

interface FakeSample {
  id: string;
  orderId: string;
  status: string;
}

interface FakeStatusHistory {
  orderId: string;
  status: string;
  changedById: string;
  reason?: string;
}

const doctors = [
  { id: 'doc-a', userId: 'user-doc-a', specialization: 'Internal Medicine' },
  { id: 'doc-b', userId: 'user-doc-b', specialization: 'Cardiology' },
];

const patients = [
  { id: 'pat-a', userId: 'user-pat-a', mrn: 'MRN-2026-001', firstName: 'Alice', lastName: 'Patel' },
  { id: 'pat-b', userId: 'user-pat-b', mrn: 'MRN-2026-002', firstName: 'Bob', lastName: 'Nair' },
];

const facilities = [{ id: 'fac-1', name: 'Test Lab Facility', code: 'TLF-01' }];

const catalog = [
  { id: 'cat-cbc', code: 'CBC', name: 'Complete Blood Count', basePrice: 400 },
  { id: 'cat-lft', code: 'LFT', name: 'Liver Function Test', basePrice: 800 },
  { id: 'cat-tsh', code: 'TSH', name: 'Thyroid Stimulating Hormone', basePrice: 500 },
];

let dbPrescriptions: FakePrescription[] = [];
let dbPrescriptionItems: FakePrescriptionItem[] = [];
let dbOrders: FakeOrder[] = [];
let dbOrderItems: FakeOrderItem[] = [];
let dbSamples: FakeSample[] = [];
let dbStatusHistory: FakeStatusHistory[] = [];
let idSeq = 1;

function nextId(prefix: string): string {
  return `${prefix}-${idSeq++}`;
}

function resetDb() {
  idSeq = 100;
  const now = new Date('2026-12-22T09:00:00.000Z');
  dbPrescriptions = [
    { id: 'rx-a', doctorId: 'doc-a', patientId: 'pat-a', status: 'PENDING', notes: 'Routine check', createdAt: now, updatedAt: now },
    { id: 'rx-b', doctorId: 'doc-b', patientId: 'pat-b', status: 'PENDING', notes: 'Cardiac follow-up', createdAt: now, updatedAt: now },
    { id: 'rx-collected', doctorId: 'doc-a', patientId: 'pat-a', status: 'PENDING', notes: 'Sample taken', createdAt: now, updatedAt: now },
    { id: 'rx-sample-collected', doctorId: 'doc-a', patientId: 'pat-a', status: 'PENDING', notes: 'Sample event collected', createdAt: now, updatedAt: now },
  ];
  dbPrescriptionItems = [
    { id: 'rxi-1', prescriptionId: 'rx-a', testName: 'CBC', testCatalogId: 'cat-cbc' },
    { id: 'rxi-2', prescriptionId: 'rx-b', testName: 'LFT', testCatalogId: 'cat-lft' },
    { id: 'rxi-3', prescriptionId: 'rx-collected', testName: 'CBC', testCatalogId: 'cat-cbc' },
    { id: 'rxi-4', prescriptionId: 'rx-sample-collected', testName: 'TSH', testCatalogId: 'cat-tsh' },
  ];
  dbOrders = [
    {
      id: 'ord-a',
      orderNumber: 'ORD-2026-00001',
      patientId: 'pat-a',
      prescriptionId: 'rx-a',
      facilityId: 'fac-1',
      status: 'ORDERED',
      priority: 'ROUTINE',
      totalAmount: 400,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'ord-b',
      orderNumber: 'ORD-2026-00002',
      patientId: 'pat-b',
      prescriptionId: 'rx-b',
      facilityId: 'fac-1',
      status: 'ORDERED',
      priority: 'ROUTINE',
      totalAmount: 800,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'ord-collected',
      orderNumber: 'ORD-2026-00003',
      patientId: 'pat-a',
      prescriptionId: 'rx-collected',
      facilityId: 'fac-1',
      status: 'COLLECTED',
      priority: 'ROUTINE',
      totalAmount: 400,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'ord-sample-collected',
      orderNumber: 'ORD-2026-00004',
      patientId: 'pat-a',
      prescriptionId: 'rx-sample-collected',
      facilityId: 'fac-1',
      status: 'ORDERED',
      priority: 'ROUTINE',
      totalAmount: 500,
      createdAt: now,
      updatedAt: now,
    },
  ];
  dbOrderItems = [
    { id: 'oi-1', orderId: 'ord-a', testCatalogId: 'cat-cbc', price: 400 },
    { id: 'oi-2', orderId: 'ord-b', testCatalogId: 'cat-lft', price: 800 },
    { id: 'oi-3', orderId: 'ord-collected', testCatalogId: 'cat-cbc', price: 400 },
    { id: 'oi-4', orderId: 'ord-sample-collected', testCatalogId: 'cat-tsh', price: 500 },
  ];
  dbSamples = [
    { id: 'smp-1', orderId: 'ord-a', status: 'CREATED' },
    { id: 'smp-2', orderId: 'ord-sample-collected', status: 'COLLECTED' },
  ];
  dbStatusHistory = [];
}

function matchesWhere(rx: FakePrescription, where: any): boolean {
  if (!where || Object.keys(where).length === 0) return true;
  if (Array.isArray(where.OR)) {
    return where.OR.some((clause: any) => matchesWhere(rx, clause));
  }
  if (where.doctorId && rx.doctorId !== where.doctorId) return false;
  if (where.patientId && rx.patientId !== where.patientId) return false;
  return true;
}

const originals = {
  doctorFindUnique: prisma.doctor.findUnique,
  doctorFindFirst: prisma.doctor.findFirst,
  patientFindUnique: prisma.patient.findUnique,
  patientFindFirst: prisma.patient.findFirst,
  facilityFindFirst: prisma.facility.findFirst,
  testCatalogFindMany: prisma.testCatalog.findMany,
  prescriptionFindMany: prisma.prescription.findMany,
  prescriptionFindUnique: prisma.prescription.findUnique,
  prescriptionCreate: prisma.prescription.create,
  prescriptionUpdate: prisma.prescription.update,
  prescriptionItemDeleteMany: prisma.prescriptionItem.deleteMany,
  prescriptionItemCreateMany: prisma.prescriptionItem.createMany,
  labOrderCreate: prisma.labOrder.create,
  labOrderUpdate: prisma.labOrder.update,
  labOrderItemDeleteMany: prisma.labOrderItem.deleteMany,
  labOrderItemCreateMany: prisma.labOrderItem.createMany,
  $transaction: prisma.$transaction,
};

let server: http.Server;
let baseUrl: string;

async function request(path: string, init: RequestInit & { token?: string } = {}) {
  const { token, ...rest } = init;
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    ...((rest.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${baseUrl}${path}`, { ...rest, headers });
  const body = await res.json();
  return { status: res.status, body };
}

before(async () => {
  const fakePrisma: any = {
    $queryRawUnsafe: async () => [{ val: nextId('seq').replace(/\D/g, '') }],
    doctor: {
      findUnique: async ({ where }: any) => doctors.find((d) => d.userId === where.userId || d.id === where.id) ?? null,
      findFirst: async ({ where }: any) => {
        if (!where) return doctors[0] ?? null;
        return doctors.find((d) => d.userId === where.userId) ?? null;
      },
    },
    patient: {
      findUnique: async ({ where }: any) => patients.find((p) => p.userId === where.userId || p.id === where.id) ?? null,
      findFirst: async ({ where }: any) => {
        if (!where?.OR) return patients[0] ?? null;
        return (
          patients.find((p) =>
            where.OR.some((c: any) => (c.id && p.id === c.id) || (c.mrn && p.mrn === c.mrn) || (c.userId && p.userId === c.userId)),
          ) ?? null
        );
      },
    },
    facility: {
      findFirst: async () => facilities[0] ?? null,
    },
    testCatalog: {
      findMany: async ({ where }: any) => {
        const names: string[] = where?.OR?.find((c: any) => c.name?.in)?.name?.in ?? [];
        const codes: string[] = where?.OR?.find((c: any) => c.code?.in)?.code?.in ?? [];
        return catalog.filter((entry) => names.includes(entry.name) || codes.includes(entry.code));
      },
    },
    prescription: {
      findMany: async ({ where }: any) => {
        return dbPrescriptions
          .filter((rx) => matchesWhere(rx, where))
          .map((rx) => ({
            ...rx,
            items: dbPrescriptionItems.filter((i) => i.prescriptionId === rx.id),
            patient: patients.find((p) => p.id === rx.patientId)!,
            doctor: { ...doctors.find((d) => d.id === rx.doctorId)!, user: {} },
            labOrders: dbOrders.filter((o) => o.prescriptionId === rx.id),
          }));
      },
      findUnique: async ({ where, include }: any) => {
        const rx = dbPrescriptions.find((r) => r.id === where.id);
        if (!rx) return null;
        const orders = include?.labOrders
          ? dbOrders
              .filter((o) => o.prescriptionId === rx.id)
              .map((o) => ({ ...o, samples: dbSamples.filter((s) => s.orderId === o.id) }))
          : [];
        return {
          ...rx,
          items: dbPrescriptionItems.filter((i) => i.prescriptionId === rx.id),
          labOrders: orders,
        };
      },
      create: async ({ data }: any) => {
        const now = new Date();
        const rx: FakePrescription = {
          id: nextId('rx'),
          doctorId: data.doctorId,
          patientId: data.patientId,
          status: data.status ?? 'PENDING',
          notes: data.notes ?? null,
          createdAt: now,
          updatedAt: now,
        };
        dbPrescriptions.push(rx);
        const createdItems: FakePrescriptionItem[] = (data.items?.create ?? []).map((item: any) => {
          const row: FakePrescriptionItem = {
            id: nextId('rxi'),
            prescriptionId: rx.id,
            testName: item.testName,
            testCatalogId: item.testCatalogId ?? null,
          };
          dbPrescriptionItems.push(row);
          return row;
        });
        return { ...rx, items: createdItems };
      },
      update: async ({ where, data }: any) => {
        const rx = dbPrescriptions.find((r) => r.id === where.id);
        if (!rx) throw new Error('Prescription not found');
        if (data.updatedAt) rx.updatedAt = data.updatedAt;
        if (data.notes !== undefined) rx.notes = data.notes;
        return rx;
      },
    },
    prescriptionItem: {
      deleteMany: async ({ where }: any) => {
        dbPrescriptionItems = dbPrescriptionItems.filter((i) => i.prescriptionId !== where.prescriptionId);
      },
      createMany: async ({ data }: any) => {
        for (const item of data) {
          dbPrescriptionItems.push({
            id: nextId('rxi'),
            prescriptionId: item.prescriptionId,
            testName: item.testName,
            testCatalogId: item.testCatalogId ?? null,
          });
        }
      },
    },
    labOrder: {
      create: async ({ data }: any) => {
        const now = new Date();
        const order: FakeOrder = {
          id: nextId('ord'),
          orderNumber: data.orderNumber,
          patientId: data.patientId,
          prescriptionId: data.prescriptionId,
          facilityId: data.facilityId,
          status: data.status,
          priority: data.priority,
          totalAmount: Number(data.totalAmount),
          createdAt: now,
          updatedAt: now,
        };
        dbOrders.push(order);
        if (data.items?.create) {
          for (const item of data.items.create) {
            dbOrderItems.push({
              id: nextId('oi'),
              orderId: order.id,
              testCatalogId: item.testCatalogId,
              price: Number(item.price),
            });
          }
        }
        if (data.statusHistory?.create) {
          dbStatusHistory.push({
            orderId: order.id,
            status: data.statusHistory.create.status,
            changedById: data.statusHistory.create.changedById,
            reason: data.statusHistory.create.reason,
          });
        }
        return order;
      },
      update: async ({ where, data }: any) => {
        const order = dbOrders.find((o) => o.id === where.id);
        if (!order) throw new Error('Order not found');
        if (data.totalAmount !== undefined) order.totalAmount = Number(data.totalAmount);
        if (data.updatedAt) order.updatedAt = data.updatedAt;
        return order;
      },
    },
    labOrderItem: {
      deleteMany: async ({ where }: any) => {
        dbOrderItems = dbOrderItems.filter((i) => i.orderId !== where.orderId);
      },
      createMany: async ({ data }: any) => {
        for (const item of data) {
          dbOrderItems.push({
            id: nextId('oi'),
            orderId: item.orderId,
            testCatalogId: item.testCatalogId,
            price: Number(item.price),
          });
        }
      },
    },
  };

  Object.assign(prisma.doctor, fakePrisma.doctor);
  Object.assign(prisma.patient, fakePrisma.patient);
  Object.assign(prisma.facility, fakePrisma.facility);
  Object.assign(prisma.testCatalog, fakePrisma.testCatalog);
  Object.assign(prisma.prescription, fakePrisma.prescription);
  Object.assign(prisma.prescriptionItem, fakePrisma.prescriptionItem);
  Object.assign(prisma.labOrder, fakePrisma.labOrder);
  Object.assign(prisma.labOrderItem, fakePrisma.labOrderItem);
  (prisma as any).$transaction = async (fn: any) => fn(fakePrisma);

  server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  prisma.doctor.findUnique = originals.doctorFindUnique;
  prisma.doctor.findFirst = originals.doctorFindFirst;
  prisma.patient.findUnique = originals.patientFindUnique;
  prisma.patient.findFirst = originals.patientFindFirst;
  prisma.facility.findFirst = originals.facilityFindFirst;
  prisma.testCatalog.findMany = originals.testCatalogFindMany;
  prisma.prescription.findMany = originals.prescriptionFindMany;
  prisma.prescription.findUnique = originals.prescriptionFindUnique;
  prisma.prescription.create = originals.prescriptionCreate;
  prisma.prescription.update = originals.prescriptionUpdate;
  prisma.prescriptionItem.deleteMany = originals.prescriptionItemDeleteMany;
  prisma.prescriptionItem.createMany = originals.prescriptionItemCreateMany;
  prisma.labOrder.create = originals.labOrderCreate;
  prisma.labOrder.update = originals.labOrderUpdate;
  prisma.labOrderItem.deleteMany = originals.labOrderItemDeleteMany;
  prisma.labOrderItem.createMany = originals.labOrderItemCreateMany;
  (prisma as any).$transaction = originals.$transaction;
});

beforeEach(() => {
  resetDb();
});

for (const basePath of BASE_PATHS) {
  describe(`Prescription authorization (${basePath})`, () => {
    it('rejects unauthenticated requests with 401', async () => {
      const getRes = await request(basePath);
      assert.equal(getRes.status, 401);

      const postRes = await request(basePath, {
        method: 'POST',
        body: JSON.stringify({ patientId: 'pat-a', tests: ['CBC'] }),
      });
      assert.equal(postRes.status, 401);

      const patchRes = await request(`${basePath}/rx-a`, {
        method: 'PATCH',
        body: JSON.stringify({ tests: ['LFT'] }),
      });
      assert.equal(patchRes.status, 401);
    });

    it('POST allows a DOCTOR with a profile and creates order as ORDERED with synced items and total', async () => {
      const res = await request(basePath, {
        method: 'POST',
        token: tokens.doctorA,
        body: JSON.stringify({ patientId: 'pat-a', tests: ['CBC', 'LFT'], priority: 'URGENT', notes: 'Fasting' }),
      });
      assert.equal(res.status, 201);
      assert.equal(res.body.doctorId, 'doc-a');
      assert.equal(res.body.patientId, 'pat-a');
      assert.equal(res.body.orderStatus, 'ORDERED');
      assert.equal(res.body.totalAmount, 1200);

      const createdOrder = dbOrders.find((o) => o.prescriptionId === res.body.id);
      assert.ok(createdOrder);
      assert.equal(createdOrder.status, 'ORDERED');
      assert.equal(createdOrder.totalAmount, 1200);

      const items = dbOrderItems.filter((i) => i.orderId === createdOrder.id);
      assert.equal(items.length, 2);

      const history = dbStatusHistory.filter((h) => h.orderId === createdOrder.id);
      assert.equal(history.length, 1);
      assert.equal(history[0].status, 'ORDERED');
      assert.equal(history[0].changedById, 'user-doc-a');
    });

    it('POST denies DOCTOR without a linked doctor profile (no findFirst fallback)', async () => {
      const res = await request(basePath, {
        method: 'POST',
        token: tokens.doctorNoProfile,
        body: JSON.stringify({ patientId: 'pat-a', tests: ['CBC'] }),
      });
      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, 'DOCTOR_PROFILE_REQUIRED');
    });

    it('POST denies PATIENT, LAB_ADMIN, LAB_TECHNICIAN, RECEPTIONIST, SUPER_ADMIN, NURSE, and BILLING', async () => {
      for (const [role, token] of Object.entries({
        patientA: tokens.patientA,
        labAdmin: tokens.labAdmin,
        labTech: tokens.labTech,
        receptionist: tokens.receptionist,
        superAdmin: tokens.superAdmin,
        nurse: tokens.nurse,
        billing: tokens.billing,
      })) {
        const res = await request(basePath, {
          method: 'POST',
          token,
          body: JSON.stringify({ patientId: 'pat-a', tests: ['CBC'] }),
        });
        assert.equal(res.status, 403, `expected 403 for ${role}`);
      }
    });

    it('GET scopes PATIENT to their own prescriptions and returns [] if no patient profile', async () => {
      const resA = await request(basePath, { token: tokens.patientA });
      assert.equal(resA.status, 200);
      assert.ok(Array.isArray(resA.body));
      assert.ok(resA.body.length > 0);
      assert.ok(resA.body.every((rx: any) => rx.patientId === 'pat-a'));

      const resB = await request(basePath, { token: tokens.patientB });
      assert.equal(resB.status, 200);
      assert.deepEqual(
        resB.body.map((rx: any) => rx.id),
        ['rx-b'],
      );

      const resOrphan = await request(basePath, { token: tokens.patientNoProfile });
      assert.equal(resOrphan.status, 200);
      assert.deepEqual(resOrphan.body, []);
    });

    it('GET scopes DOCTOR to prescriptions they wrote and returns [] if no doctor profile', async () => {
      const resA = await request(basePath, { token: tokens.doctorA });
      assert.equal(resA.status, 200);
      assert.ok(resA.body.every((rx: any) => rx.doctorId === 'doc-a'));
      assert.ok(resA.body.some((rx: any) => rx.id === 'rx-a'));

      const resB = await request(basePath, { token: tokens.doctorB });
      assert.equal(resB.status, 200);
      assert.deepEqual(
        resB.body.map((rx: any) => rx.id),
        ['rx-b'],
      );

      const resOrphan = await request(basePath, { token: tokens.doctorNoProfile });
      assert.equal(resOrphan.status, 200);
      assert.deepEqual(resOrphan.body, []);
    });

    it('GET allows lab staff roles to read all prescriptions', async () => {
      for (const [role, token] of Object.entries({
        labAdmin: tokens.labAdmin,
        labSupervisor: tokens.labSupervisor,
        labTech: tokens.labTech,
        receptionist: tokens.receptionist,
        superAdmin: tokens.superAdmin,
      })) {
        const res = await request(basePath, { token });
        assert.equal(res.status, 200, `expected 200 for ${role}`);
        assert.equal(res.body.length, 4, `expected all prescriptions for ${role}`);
      }
    });

    it('GET denies NURSE and BILLING with 403', async () => {
      for (const token of [tokens.nurse, tokens.billing]) {
        const res = await request(basePath, { token });
        assert.equal(res.status, 403);
      }
    });

    it('PATCH allows prescribing doctor to update before collection and syncs linked order items and total', async () => {
      const res = await request(`${basePath}/rx-a`, {
        method: 'PATCH',
        token: tokens.doctorA,
        body: JSON.stringify({ tests: ['LFT', 'TSH'], notes: 'Updated panel' }),
      });
      assert.equal(res.status, 200);
      assert.equal(res.body.success, true);
      assert.deepEqual(res.body.tests, ['LFT', 'TSH']);
      assert.equal(res.body.totalAmount, 1300);

      const order = dbOrders.find((o) => o.id === 'ord-a')!;
      assert.equal(order.totalAmount, 1300);
      const orderItems = dbOrderItems.filter((i) => i.orderId === 'ord-a');
      assert.equal(orderItems.length, 2);
      assert.deepEqual(
        orderItems.map((i) => i.testCatalogId).sort(),
        ['cat-lft', 'cat-tsh'],
      );
      const rx = dbPrescriptions.find((r) => r.id === 'rx-a')!;
      assert.equal(rx.notes, 'Updated panel');
    });

    it('PATCH allows SUPER_ADMIN to update before collection', async () => {
      const res = await request(`${basePath}/rx-b`, {
        method: 'PATCH',
        token: tokens.superAdmin,
        body: JSON.stringify({ tests: ['CBC'] }),
      });
      assert.equal(res.status, 200);
      assert.equal(res.body.totalAmount, 400);
      assert.equal(dbOrders.find((o) => o.id === 'ord-b')!.totalAmount, 400);
    });

    it('PATCH denies another doctor, patients, lab staff, nurse, and billing', async () => {
      for (const [role, token] of Object.entries({
        doctorB: tokens.doctorB,
        doctorNoProfile: tokens.doctorNoProfile,
        patientA: tokens.patientA,
        labAdmin: tokens.labAdmin,
        labTech: tokens.labTech,
        receptionist: tokens.receptionist,
        nurse: tokens.nurse,
        billing: tokens.billing,
      })) {
        const res = await request(`${basePath}/rx-a`, {
          method: 'PATCH',
          token,
          body: JSON.stringify({ tests: ['LFT'] }),
        });
        assert.equal(res.status, 403, `expected 403 for ${role}`);
      }
    });

    it('PATCH denies update with 409 when order has progressed past ORDERED/SCHEDULED or sample is collected', async () => {
      const resOrderCollected = await request(`${basePath}/rx-collected`, {
        method: 'PATCH',
        token: tokens.doctorA,
        body: JSON.stringify({ tests: ['LFT'] }),
      });
      assert.equal(resOrderCollected.status, 409);
      assert.equal(resOrderCollected.body.error.code, 'SAMPLE_ALREADY_COLLECTED');

      const resSampleCollected = await request(`${basePath}/rx-sample-collected`, {
        method: 'PATCH',
        token: tokens.doctorA,
        body: JSON.stringify({ tests: ['LFT'] }),
      });
      assert.equal(resSampleCollected.status, 409);
      assert.equal(resSampleCollected.body.error.code, 'SAMPLE_ALREADY_COLLECTED');
    });

    it('PATCH validates payload with Zod', async () => {
      const emptyRes = await request(`${basePath}/rx-a`, {
        method: 'PATCH',
        token: tokens.doctorA,
        body: JSON.stringify({ tests: [] }),
      });
      assert.equal(emptyRes.status, 400);
      assert.equal(emptyRes.body.error.code, 'VALIDATION_ERROR');

      const badItemRes = await request(`${basePath}/rx-a`, {
        method: 'PATCH',
        token: tokens.doctorA,
        body: JSON.stringify({ tests: ['   '] }),
      });
      assert.equal(badItemRes.status, 400);
      assert.equal(badItemRes.body.error.code, 'VALIDATION_ERROR');
    });
  });
}
