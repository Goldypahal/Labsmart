import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
process.env.REDIS_URL = '';
const tmpReportDir = await fs.mkdtemp(path.join(os.tmpdir(), 'labsmart-reports-'));
process.env.REPORT_STORAGE_DIR = tmpReportDir;

const { ENV } = await import('../src/config/env.js');
const { prisma } = await import('../src/config/prisma.js');
const { app } = await import('../src/app.js');
const { computeResultFlag } = await import('../src/utils/reference-flags.js');

function signToken(id: string, email: string, role: string) {
  return jwt.sign({ id, email, role, roles: [role], permissions: [], name: email.split('@')[0] }, ENV.JWT_ACCESS_SECRET, {
    expiresIn: '1h',
  });
}

const tokens = {
  tech: signToken('u-tech', 'tech@example.com', 'LAB_TECHNICIAN'),
  pathologist: signToken('u-path', 'pathologist@example.com', 'LAB_SUPERVISOR'),
  patient: signToken('u-pat', 'pat@example.com', 'PATIENT'),
  otherPatient: signToken('u-other', 'other@example.com', 'PATIENT'),
};

const patient = {
  id: 'pat-cbc',
  userId: 'u-pat',
  mrn: 'MRN-CBC-1',
  firstName: 'Test',
  lastName: 'Patient',
  dateOfBirth: new Date('1995-01-01'),
  gender: 'FEMALE',
  appointments: [],
};

const hgbParam = {
  id: 'param-hgb',
  name: 'Hemoglobin',
  unit: 'g/dL',
  criticalLow: 7.0,
  criticalHigh: 20.0,
  referenceRanges: [
    { gender: 'MALE', minAgeYears: 0, maxAgeYears: 120, lowerLimit: 13.0, upperLimit: 17.0 },
    { gender: 'FEMALE', minAgeYears: 0, maxAgeYears: 120, lowerLimit: 12.0, upperLimit: 15.5 },
  ],
};

let order: any = {
  id: 'ord-cbc',
  orderNumber: 'ORD-2026-000001',
  patientId: patient.id,
  status: 'ORDERED',
  patient,
  prescription: null,
};
let samples: any[] = [];
let resultRecords: any[] = [];
let resultVersions: any[] = [];
let resultParams: any[] = [];
let reportDocs: any[] = [];
let reportVersions: any[] = [];

const orig: Record<string, any> = {};
let server: http.Server;
let baseUrl: string;

async function req(p: string, init: RequestInit & { token?: string } = {}) {
  const { token, ...rest } = init;
  const headers: Record<string, string> = { 'content-type': 'application/json', ...(rest.headers as any) };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${p}`, { ...rest, headers });
  const contentType = res.headers.get('content-type') || '';
  const body = contentType.includes('application/pdf') ? Buffer.from(await res.arrayBuffer()) : await res.json();
  return { status: res.status, headers: res.headers, body };
}

before(async () => {
  for (const key of ['labOrder', 'sample', 'sampleEvent', 'orderStatusHistory', 'testParameter', 'resultRecord', 'resultVersion', 'resultParameter', 'reportDocument', 'reportVersion', 'doctor', 'auditLog']) {
    orig[key] = { ...(prisma as any)[key] };
  }
  orig.$transaction = prisma.$transaction;

  const fake: any = {
    labOrder: {
      findUnique: async ({ where }: any) => {
        if (where.id !== order.id) return null;
        return {
          ...order,
          patient,
          samples,
          results: resultRecords.map((rr) => ({
            ...rr,
            parameters: resultParams.filter((p) => p.resultRecordId === rr.id).map((p) => ({ ...p, parameter: hgbParam })),
            versions: resultVersions.filter((v) => v.resultRecordId === rr.id),
          })),
          reports: reportDocs,
        };
      },
      update: async ({ data }: any) => {
        Object.assign(order, data);
        return order;
      },
    },
    sample: {
      findUnique: async ({ where }: any) =>
        samples.find((s) => (where.id && s.id === where.id) || (where.barcode && s.barcode === where.barcode)) ?? null,
      create: async ({ data }: any) => {
        const s = { id: `smp-${samples.length + 1}`, ...data };
        samples.push(s);
        return s;
      },
      update: async ({ where, data }: any) => {
        const s = samples.find((x) => x.id === where.id);
        Object.assign(s, data);
        return s;
      },
    },
    sampleEvent: { create: async ({ data }: any) => data },
    orderStatusHistory: { create: async ({ data }: any) => data },
    testParameter: { findMany: async () => [hgbParam] },
    resultRecord: {
      findFirst: async ({ where }: any) => resultRecords.find((r) => r.orderId === where.orderId) ?? null,
      create: async ({ data }: any) => {
        const rr = { id: `rr-${resultRecords.length + 1}`, ...data };
        resultRecords.push(rr);
        return rr;
      },
      update: async ({ where, data }: any) => {
        const rr = resultRecords.find((r) => r.id === where.id);
        Object.assign(rr, data);
        return rr;
      },
      updateMany: async ({ where, data }: any) => {
        for (const rr of resultRecords.filter((r) => r.orderId === where.orderId)) Object.assign(rr, data);
      },
    },
    resultVersion: {
      create: async ({ data }: any) => {
        const rv = { id: `rv-${resultVersions.length + 1}`, ...data };
        resultVersions.push(rv);
        return rv;
      },
    },
    resultParameter: {
      createMany: async ({ data }: any) => {
        resultParams.push(...data);
      },
    },
    reportDocument: {
      findUnique: async ({ where }: any) => {
        const doc = reportDocs.find((d) => d.reportNumber === where.reportNumber);
        if (!doc) return null;
        return { ...doc, order: { ...order, patient, prescription: null } };
      },
      create: async ({ data }: any) => {
        const doc = { id: `rpt-${reportDocs.length + 1}`, ...data };
        reportDocs.push(doc);
        return doc;
      },
      update: async ({ where, data }: any) => {
        const doc = reportDocs.find((d) => d.id === where.id);
        Object.assign(doc, data);
        return doc;
      },
    },
    reportVersion: { create: async ({ data }: any) => reportVersions.push(data) },
    doctor: { findUnique: async () => null },
    auditLog: { create: async ({ data }: any) => data },
  };

  for (const [k, v] of Object.entries(fake)) {
    Object.assign((prisma as any)[k], v);
  }
  (prisma as any).$transaction = async (fn: any) => fn(fake);

  server = app.listen(0);
  await new Promise<void>((r) => server.once('listening', () => r()));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  for (const [k, v] of Object.entries(orig)) {
    if (k === '$transaction') (prisma as any).$transaction = v;
    else Object.assign((prisma as any)[k], v);
  }
  await fs.rm(tmpReportDir, { recursive: true, force: true });
});

describe('Phase 2 CBC end-to-end workflow', () => {
  it('computes age/sex-specific flags and returns UNVERIFIED when no range matches', () => {
    assert.equal(computeResultFlag(12.5, hgbParam, 30, 'FEMALE').flag, 'NORMAL');
    assert.equal(computeResultFlag(12.5, hgbParam, 30, 'MALE').flag, 'LOW');
    assert.equal(computeResultFlag(6.5, hgbParam, 30, 'FEMALE').flag, 'CRITICAL_LOW');
    assert.equal(
      computeResultFlag(10, { criticalLow: null, criticalHigh: null, referenceRanges: [] }, 30, 'FEMALE').flag,
      'UNVERIFIED'
    );
  });

  it('runs order -> collect -> receive -> enter -> validate -> authorize -> release PDF -> download -> amend -> v2 release', async () => {
    const collect = await req('/api/v1/orders/ord-cbc/samples', {
      method: 'POST',
      token: tokens.tech,
      body: JSON.stringify({ barcode: 'BC-CBC-0001', specimenType: 'WHOLE_BLOOD' }),
    });
    assert.equal(collect.status, 201);
    assert.equal(order.status, 'COLLECTED');

    const dup = await req('/api/v1/orders/ord-cbc/samples', {
      method: 'POST',
      token: tokens.tech,
      body: JSON.stringify({ barcode: 'BC-CBC-0001', specimenType: 'WHOLE_BLOOD' }),
    });
    assert.equal(dup.status, 409);

    const receive = await req(`/api/v1/samples/${collect.body.data.id}/receive`, {
      method: 'PATCH',
      token: tokens.tech,
    });
    assert.equal(receive.status, 200);
    assert.equal(order.status, 'RECEIVED');

    const enter = await req('/api/v1/orders/ord-cbc/results', {
      method: 'POST',
      token: tokens.tech,
      body: JSON.stringify({ parameters: [{ parameterId: 'param-hgb', numericValue: 11.2 }] }),
    });
    assert.equal(enter.status, 201);
    assert.equal(enter.body.data.parameters[0].flag, 'LOW');
    assert.equal(order.status, 'RESULT_ENTERED');

    const validate = await req('/api/v1/orders/ord-cbc/results/validate', {
      method: 'POST',
      token: tokens.tech,
    });
    assert.equal(validate.status, 200);
    assert.equal(order.status, 'VALIDATED');

    // Tech cannot authorize
    assert.equal(
      (await req('/api/v1/orders/ord-cbc/results/authorize', { method: 'POST', token: tokens.tech })).status,
      403
    );

    const auth = await req('/api/v1/orders/ord-cbc/results/authorize', {
      method: 'POST',
      token: tokens.pathologist,
    });
    assert.equal(auth.status, 200);
    assert.equal(order.status, 'VERIFIED');

    const rel = await req('/api/v1/orders/ord-cbc/reports/release', {
      method: 'POST',
      token: tokens.pathologist,
    });
    assert.equal(rel.status, 201);
    assert.equal(order.status, 'RELEASED');
    assert.equal(rel.body.data.version, 1);

    // Other patient cannot download
    assert.equal((await req(rel.body.downloadUrl, { token: tokens.otherPatient })).status, 403);

    // Owner patient downloads valid PDF with matching SHA-256
    const dl = await req(rel.body.downloadUrl, { token: tokens.patient });
    assert.equal(dl.status, 200);
    assert.equal(dl.headers.get('content-type'), 'application/pdf');
    const pdfBuf = dl.body as Buffer;
    assert.equal(pdfBuf.subarray(0, 8).toString('utf8'), '%PDF-1.4');
    assert.equal(crypto.createHash('sha256').update(pdfBuf).digest('hex'), dl.headers.get('x-checksum-sha256'));

    // Re-release without amendment is blocked
    assert.equal(
      (await req('/api/v1/orders/ord-cbc/reports/release', { method: 'POST', token: tokens.pathologist })).status,
      409
    );

    // Amend with reason, re-authorize, and re-release v2
    const amend = await req('/api/v1/orders/ord-cbc/results/amend', {
      method: 'POST',
      token: tokens.pathologist,
      body: JSON.stringify({
        reason: 'Repeat run verified on backup analyzer',
        parameters: [{ parameterId: 'param-hgb', numericValue: 12.6 }],
      }),
    });
    assert.equal(amend.status, 200);
    assert.equal(amend.body.data.status, 'AMENDED');
    assert.equal(amend.body.data.currentVersion, 2);

    const reAuth = await req('/api/v1/orders/ord-cbc/results/authorize', {
      method: 'POST',
      token: tokens.pathologist,
    });
    assert.equal(reAuth.status, 200);

    const relV2 = await req('/api/v1/orders/ord-cbc/reports/release', {
      method: 'POST',
      token: tokens.pathologist,
    });
    assert.equal(relV2.status, 201);
    assert.equal(relV2.body.data.version, 2);
    assert.equal(relV2.body.data.isAmended, true);
    assert.equal(reportVersions.length, 2);
  });
});
