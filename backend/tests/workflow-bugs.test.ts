import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
process.env.REDIS_URL = '';
const tmpReportDir = await fs.mkdtemp(path.join(os.tmpdir(), 'labsmart-bugs-'));
process.env.REPORT_STORAGE_DIR = tmpReportDir;

const { ENV } = await import('../src/config/env.js');
const { prisma } = await import('../src/config/prisma.js');
const { app } = await import('../src/app.js');

function signToken(id: string, email: string, role: string) {
  return jwt.sign({ id, email, role, roles: [role], permissions: [], name: email.split('@')[0] }, ENV.JWT_ACCESS_SECRET, {
    expiresIn: '1h',
  });
}

const tokens = {
  tech: signToken('u-tech', 'tech@example.com', 'LAB_TECHNICIAN'),
  pathologist: signToken('u-path', 'path@example.com', 'LAB_SUPERVISOR'),
  patient: signToken('u-pat', 'pat@example.com', 'PATIENT'),
};

const patient = {
  id: 'pat-1',
  userId: 'u-pat',
  mrn: 'MRN-BUG-1',
  firstName: 'Test',
  lastName: 'Patient',
  dateOfBirth: new Date('1990-01-01'),
  gender: 'FEMALE',
  appointments: [],
};

const paramHgb = {
  id: 'p-hgb',
  testCatalogId: 'cat-cbc',
  name: 'Hemoglobin',
  unit: 'g/dL',
  criticalLow: 7.0,
  criticalHigh: 20.0,
  referenceRanges: [{ gender: 'FEMALE', minAgeYears: 0, maxAgeYears: 120, lowerLimit: 12.0, upperLimit: 15.5 }],
};

const paramWbc = {
  id: 'p-wbc',
  testCatalogId: 'cat-cbc',
  name: 'WBC Count',
  unit: '/uL',
  criticalLow: 2000,
  criticalHigh: 30000,
  referenceRanges: [{ gender: null, minAgeYears: 0, maxAgeYears: 120, lowerLimit: 4000, upperLimit: 11000 }],
};

const paramOther = {
  id: 'p-tsh',
  testCatalogId: 'cat-tsh',
  name: 'TSH',
  unit: 'mIU/L',
  criticalLow: null,
  criticalHigh: null,
  referenceRanges: [],
};

let order: any;
let samples: any[];
let resultRecords: any[];
let resultVersions: any[];
let resultParams: any[];
let reportDocs: any[];
let reportVersions: any[];
let seq = 1;

function resetDb() {
  seq = 1;
  samples = [];
  resultRecords = [];
  resultVersions = [];
  resultParams = [];
  reportDocs = [];
  reportVersions = [];
  order = {
    id: 'ord-bug',
    orderNumber: 'ORD-2026-900001',
    patientId: patient.id,
    status: 'ORDERED',
    patient,
    prescription: null,
    items: [{ testCatalogId: 'cat-cbc', testCatalog: { id: 'cat-cbc', code: 'CBC' } }],
  };
}

const orig: Record<string, any> = {};
let server: http.Server;
let baseUrl: string;

async function req(p: string, init: RequestInit & { token?: string } = {}) {
  const { token, ...rest } = init;
  const headers: Record<string, string> = { 'content-type': 'application/json', ...(rest.headers as any) };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${p}`, { ...rest, headers });
  const ct = res.headers.get('content-type') || '';
  const body = ct.includes('application/pdf') ? Buffer.from(await res.arrayBuffer()) : await res.json();
  return { status: res.status, headers: res.headers, body };
}

before(async () => {
  for (const key of ['labOrder', 'sample', 'sampleEvent', 'orderStatusHistory', 'testParameter', 'resultRecord', 'resultVersion', 'resultParameter', 'reportDocument', 'reportVersion', 'doctor', 'auditLog']) {
    orig[key] = { ...(prisma as any)[key] };
  }
  orig.$transaction = prisma.$transaction;

  const allParams = [paramHgb, paramWbc, paramOther];
  const fake: any = {
    labOrder: {
      findUnique: async ({ where }: any) => {
        if (where.id !== order.id) return null;
        return {
          ...order,
          patient,
          samples,
          items: order.items,
          results: resultRecords.map((rr) => ({
            ...rr,
            parameters: resultParams
              .filter((p) => p.resultRecordId === rr.id)
              .map((p) => ({ ...p, parameter: allParams.find((ap) => ap.id === p.parameterId)! })),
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
        const s = { id: `smp-${seq++}`, ...data };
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
    testParameter: {
      findMany: async ({ where }: any) => {
        const ids: string[] = where?.id?.in ?? [];
        return allParams.filter((p) => ids.includes(p.id));
      },
    },
    resultRecord: {
      findFirst: async ({ where }: any) => resultRecords.find((r) => r.orderId === where.orderId) ?? null,
      create: async ({ data }: any) => {
        const rr = { id: `rr-${seq++}`, ...data };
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
        const rv = { id: `rv-new-${seq++}`, ...data };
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
        const doc = { id: `rpt-${seq++}`, ...data };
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

  for (const [k, v] of Object.entries(fake)) Object.assign((prisma as any)[k], v);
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

beforeEach(() => resetDb());

describe('Workflow bug regressions (TDD red -> green)', () => {
  it('Bug 1: report contains only current version of each parameter and amendment preserves unchanged parameters', async () => {
    order.status = 'VERIFIED';
    resultRecords.push({ id: 'rr-1', orderId: order.id, status: 'VERIFIED', currentVersion: 1 });
    resultVersions.push({ id: 'rv-1', resultRecordId: 'rr-1', versionNumber: 1 });
    resultParams.push(
      { resultRecordId: 'rr-1', resultVersionId: 'rv-1', parameterId: 'p-hgb', numericValue: 11.1, stringValue: null, flag: 'LOW' },
      { resultRecordId: 'rr-1', resultVersionId: 'rv-1', parameterId: 'p-wbc', numericValue: 6500, stringValue: null, flag: 'NORMAL' }
    );

    const amend = await req('/api/v1/orders/ord-bug/results/amend', {
      method: 'POST',
      token: tokens.pathologist,
      body: JSON.stringify({
        reason: 'Repeat hemoglobin on backup analyzer',
        parameters: [{ parameterId: 'p-hgb', numericValue: 12.8 }],
      }),
    });
    assert.equal(amend.status, 200);

    // Must re-authorize before release (Bug 2)
    const reAuth = await req('/api/v1/orders/ord-bug/results/authorize', {
      method: 'POST',
      token: tokens.pathologist,
    });
    assert.equal(reAuth.status, 200);

    const rel = await req('/api/v1/orders/ord-bug/reports/release', {
      method: 'POST',
      token: tokens.pathologist,
    });
    assert.equal(rel.status, 201);

    const dl = await req(rel.body.downloadUrl, { token: tokens.patient });
    const text = (dl.body as Buffer).toString('utf8');
    // Must contain updated Hemoglobin (12.8), NOT old 11.1, AND must still contain unchanged WBC (6500)
    assert.ok(text.includes('12.8'), 'expected amended Hemoglobin 12.8');
    assert.ok(!text.includes('11.1'), 'must not include superseded Hemoglobin 11.1');
    assert.ok(text.includes('6500'), 'expected unchanged WBC Count 6500');
  });

  it('Bug 2: amend requires authorized/released state, rejects unknown parameters, and requires re-authorization before release', async () => {
    order.status = 'RESULT_ENTERED';
    resultRecords.push({ id: 'rr-1', orderId: order.id, status: 'ENTERED', currentVersion: 1 });
    resultVersions.push({ id: 'rv-1', resultRecordId: 'rr-1', versionNumber: 1 });

    // Cannot amend before authorization/release
    const tooEarly = await req('/api/v1/orders/ord-bug/results/amend', {
      method: 'POST',
      token: tokens.pathologist,
      body: JSON.stringify({ reason: 'Premature edit', parameters: [{ parameterId: 'p-hgb', numericValue: 12.5 }] }),
    });
    assert.equal(tooEarly.status, 409);

    // Now mark RELEASED and verify unknown/out-of-order parameter is rejected
    order.status = 'RELEASED';
    resultRecords[0].status = 'VERIFIED';
    const unknown = await req('/api/v1/orders/ord-bug/results/amend', {
      method: 'POST',
      token: tokens.pathologist,
      body: JSON.stringify({ reason: 'Invalid parameter check', parameters: [{ parameterId: 'p-tsh', numericValue: 2.1 }] }),
    });
    assert.equal(unknown.status, 400);

    // Valid amend must block release until re-authorized
    const okAmend = await req('/api/v1/orders/ord-bug/results/amend', {
      method: 'POST',
      token: tokens.pathologist,
      body: JSON.stringify({ reason: 'Corrected hemoglobin', parameters: [{ parameterId: 'p-hgb', numericValue: 13.0 }] }),
    });
    assert.equal(okAmend.status, 200);

    const releaseWithoutReAuth = await req('/api/v1/orders/ord-bug/reports/release', {
      method: 'POST',
      token: tokens.pathologist,
    });
    assert.equal(releaseWithoutReAuth.status, 409);
  });

  it('Bug 3: rejected sample blocks result entry and allows recollection', async () => {
    const collect1 = await req('/api/v1/orders/ord-bug/samples', {
      method: 'POST',
      token: tokens.tech,
      body: JSON.stringify({ barcode: 'BC-REJ-1', specimenType: 'WHOLE_BLOOD' }),
    });
    assert.equal(collect1.status, 201);

    const reject = await req(`/api/v1/samples/${collect1.body.data.id}/reject`, {
      method: 'PATCH',
      token: tokens.tech,
      body: JSON.stringify({ reason: 'Hemolyzed specimen rejected at intake' }),
    });
    assert.equal(reject.status, 200);

    // Result entry must be blocked while only rejected sample exists
    const enterBlocked = await req('/api/v1/orders/ord-bug/results', {
      method: 'POST',
      token: tokens.tech,
      body: JSON.stringify({ parameters: [{ parameterId: 'p-hgb', numericValue: 12.0 }] }),
    });
    assert.equal(enterBlocked.status, 409);

    // Recollection with new barcode must be allowed
    const recollect = await req('/api/v1/orders/ord-bug/samples', {
      method: 'POST',
      token: tokens.tech,
      body: JSON.stringify({ barcode: 'BC-REJ-2', specimenType: 'WHOLE_BLOOD' }),
    });
    assert.equal(recollect.status, 201);
  });

  it('Bug 4: rejects parameters outside ordered tests, rejects empty values, and never flags non-numeric value NORMAL', async () => {
    order.status = 'RECEIVED';
    samples.push({ id: 'smp-ok', orderId: order.id, barcode: 'BC-OK', status: 'RECEIVED' });

    // Outside ordered test
    const outside = await req('/api/v1/orders/ord-bug/results', {
      method: 'POST',
      token: tokens.tech,
      body: JSON.stringify({ parameters: [{ parameterId: 'p-tsh', numericValue: 2.5 }] }),
    });
    assert.equal(outside.status, 400);

    // Empty value (neither numeric nor non-empty string)
    const empty = await req('/api/v1/orders/ord-bug/results', {
      method: 'POST',
      token: tokens.tech,
      body: JSON.stringify({ parameters: [{ parameterId: 'p-hgb', numericValue: null, stringValue: '   ' }] }),
    });
    assert.equal(empty.status, 400);

    // Non-numeric value must NOT be flagged NORMAL
    const nonNumeric = await req('/api/v1/orders/ord-bug/results', {
      method: 'POST',
      token: tokens.tech,
      body: JSON.stringify({ parameters: [{ parameterId: 'p-hgb', stringValue: 'Reactive' }] }),
    });
    assert.equal(nonNumeric.status, 201);
    assert.notEqual(nonNumeric.body.data.parameters[0].flag, 'NORMAL');
  });

  it('Bug 5: download verifies SHA-256 checksum and rejects tampered report file', async () => {
    order.status = 'VERIFIED';
    resultRecords.push({ id: 'rr-1', orderId: order.id, status: 'VERIFIED', currentVersion: 1 });
    resultVersions.push({ id: 'rv-1', resultRecordId: 'rr-1', versionNumber: 1 });
    resultParams.push({ resultRecordId: 'rr-1', resultVersionId: 'rv-1', parameterId: 'p-hgb', numericValue: 13.5, stringValue: null, flag: 'NORMAL' });

    const rel = await req('/api/v1/orders/ord-bug/reports/release', { method: 'POST', token: tokens.pathologist });
    assert.equal(rel.status, 201);

    // Tamper with stored PDF
    const storedPath = path.join(tmpReportDir, path.basename(rel.body.data.storageKey));
    await fs.writeFile(storedPath, Buffer.from('%PDF-1.4 TAMPERED'));

    const dl = await req(rel.body.downloadUrl, { token: tokens.patient });
    assert.equal(dl.status, 500);
    assert.equal(dl.body.error.code, 'CHECKSUM_MISMATCH');
    assert.ok(crypto.createHash('sha256').update('%PDF-1.4 TAMPERED').digest('hex') !== rel.body.data.checksumSha256);
  });
});
