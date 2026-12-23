/**
 * Map an authoritative backend LabOrder record to the sample view shape used by the lab portal.
 * Never fabricates patient demographics (age, gender, name), specimen type, priority, or results.
 */
export function mapOrderToSample(ord) {
  const backendStatus = ord.internalStatus || ord.status || null;
  const results = Array.isArray(ord.results) ? ord.results : [];
  const hasResults = results.length > 0;
  const isReleased =
    ord.status === 'UPLOADED' ||
    ord.status === 'COMPLETED' ||
    backendStatus === 'RELEASED';
  const samples = Array.isArray(ord.samples) ? ord.samples : [];
  const latestSample = samples[samples.length - 1] || null;

  return {
    id: `SMP-${ord.id}`,
    orderId: ord.id,
    accessionNumber: ord.orderNumber || null,
    sampleId: latestSample?.id || null,
    barcode: latestSample?.barcode || null,
    sampleStatus: latestSample?.status || null,
    samples,
    patientId: ord.patientId ?? null,
    patientName: ord.patientName || null,
    age: typeof ord.age === 'number' && Number.isFinite(ord.age) ? ord.age : null,
    gender: ord.gender || null,
    testCode: ord.testCode || null,
    testPanel: Array.isArray(ord.tests) && ord.tests.length > 0 ? ord.tests.join(', ') : null,
    items: Array.isArray(ord.items) ? ord.items : [],
    specimen: latestSample?.specimenType || ord.specimenType || null,
    collectionTime: ord.createdAt ? new Date(ord.createdAt).toLocaleString() : null,
    status: isReleased ? 'VERIFIED' : hasResults ? 'AWAITING_REVIEW' : backendStatus,
    lifecycle: backendStatus,
    priority: ord.priority || null,
    resultsEntered: hasResults,
    reportNumber: ord.reportNumber || null,
    reportUrl: ord.reportUrl || null,
    results,
  };
}
