import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mapOrderToSample } from '../lab-portal/src/services/sampleMapper.js';

test('mapOrderToSample preserves authentic backend order fields without inventing clinical data', () => {
  const sample = mapOrderToSample({
    id: 'ord-1',
    orderNumber: 'ORD-2026-10001',
    patientId: 'pat-1',
    patientName: 'Ananya Rao',
    age: 31,
    gender: 'FEMALE',
    tests: ['CBC', 'TSH'],
    status: 'ORDERED',
    internalStatus: 'ORDERED',
    priority: 'STAT',
    reportUrl: null,
    createdAt: '2026-12-22T09:00:00.000Z',
  });

  assert.equal(sample.id, 'SMP-ord-1');
  assert.equal(sample.orderId, 'ord-1');
  assert.equal(sample.accessionNumber, 'ORD-2026-10001');
  assert.equal(sample.patientId, 'pat-1');
  assert.equal(sample.patientName, 'Ananya Rao');
  assert.equal(sample.age, 31);
  assert.equal(sample.gender, 'FEMALE');
  assert.equal(sample.testPanel, 'CBC, TSH');
  assert.equal(sample.specimen, null);
  assert.equal(sample.priority, 'STAT');
  assert.equal(sample.status, 'ORDERED');
  assert.equal(sample.lifecycle, 'ORDERED');
  assert.equal(sample.resultsEntered, false);
  assert.deepEqual(sample.results, []);
});

test('mapOrderToSample returns null/empty defaults for missing fields instead of fabricating age 45, Male, or 14.2', () => {
  const sample = mapOrderToSample({ id: 'ord-empty' });

  assert.equal(sample.accessionNumber, null);
  assert.equal(sample.patientId, null);
  assert.equal(sample.patientName, null);
  assert.equal(sample.age, null);
  assert.equal(sample.gender, null);
  assert.equal(sample.testPanel, null);
  assert.equal(sample.specimen, null);
  assert.equal(sample.collectionTime, null);
  assert.equal(sample.priority, null);
  assert.equal(sample.status, null);
  assert.equal(sample.lifecycle, null);
  assert.equal(sample.resultsEntered, false);
  assert.deepEqual(sample.results, []);
});

test('mapOrderToSample marks AWAITING_REVIEW only when real results are present, and VERIFIED when released', () => {
  const withResults = mapOrderToSample({
    id: 'ord-2',
    status: 'RESULT_ENTERED',
    results: [{ parameter: 'Hemoglobin', value: 11.4, unit: 'g/dL', status: 'LOW' }],
  });
  assert.equal(withResults.resultsEntered, true);
  assert.equal(withResults.status, 'AWAITING_REVIEW');
  assert.equal(withResults.results.length, 1);

  const released = mapOrderToSample({
    id: 'ord-3',
    status: 'UPLOADED',
    internalStatus: 'RELEASED',
  });
  assert.equal(released.status, 'VERIFIED');
  assert.equal(released.lifecycle, 'RELEASED');
});

test('lab-portal api.js getSamples does not hardcode fake patient names, demographics, or 14.2 results', () => {
  const apiSource = fs.readFileSync('lab-portal/src/services/api.js', 'utf8');
  const getSamplesBlock = apiSource.slice(apiSource.indexOf('getSamples:'), apiSource.indexOf('getSampleById:'));

  for (const forbidden of ['Diagnostic Marker', '14.2', 'Jane Roe', 'John Doe', 'age: 45', "'Male'", 'Serum / Whole Blood']) {
    assert.ok(!getSamplesBlock.includes(forbidden), `getSamples must not contain fabricated value ${forbidden}`);
  }
});
