import crypto from 'node:crypto';

export interface PdfReportLine {
  label: string;
  value: string;
  unit?: string;
  flag?: string;
}

export interface PdfReportInput {
  reportNumber: string;
  orderNumber: string;
  patientName: string;
  mrn: string;
  ageYears: number;
  gender: string;
  barcode: string | null;
  releasedAt: string;
  verifiedBy: string;
  version: number;
  isAmended: boolean;
  lines: PdfReportLine[];
}

function escapePdfText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

/**
 * Generate a valid, dependency-free PDF 1.4 diagnostic report with SHA-256 checksum.
 */
export function renderDiagnosticReportPdf(input: PdfReportInput): { buffer: Buffer; sha256: string } {
  const rows: string[] = [
    'LabSmart Diagnostic Report',
    `Report #: ${input.reportNumber} (v${input.version}${input.isAmended ? ' AMENDED' : ''})`,
    `Order #: ${input.orderNumber}`,
    `Patient: ${input.patientName} | MRN: ${input.mrn} | ${input.ageYears}y / ${input.gender}`,
    `Sample Barcode: ${input.barcode ?? 'Not recorded'}`,
    `Released At: ${input.releasedAt}`,
    `Authorized By: ${input.verifiedBy}`,
    '----------------------------------------------------------------------',
    'Parameter                         Value            Unit       Flag',
    '----------------------------------------------------------------------',
    ...input.lines.map((line) => {
      const p = line.label.slice(0, 32).padEnd(34, ' ');
      const v = line.value.slice(0, 15).padEnd(17, ' ');
      const u = (line.unit ?? '').slice(0, 9).padEnd(11, ' ');
      const f = (line.flag ?? '').slice(0, 14);
      return `${p}${v}${u}${f}`;
    }),
    '----------------------------------------------------------------------',
    'Note: Reference ranges must be verified by an authorized pathologist.',
  ];

  const textOps = ['BT', '/F1 10 Tf', '40 770 Td', '14 TL'];
  for (const row of rows) {
    textOps.push(`(${escapePdfText(row)}) Tj T*`);
  }
  textOps.push('ET');
  const stream = textOps.join('\n');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }

  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  const buffer = Buffer.from(pdf, 'utf8');
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  return { buffer, sha256 };
}
