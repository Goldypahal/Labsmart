import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ENV } from '../config/env.js';

const LOCAL_DIR = () => process.env.REPORT_STORAGE_DIR || path.resolve(process.cwd(), 'storage', 'reports');

function shouldUseS3(): boolean {
  if (process.env.REPORT_STORAGE_DIR && process.env.NODE_ENV === 'test') return false;
  return Boolean(ENV.S3_ENDPOINT && ENV.S3_BUCKET && ENV.S3_ACCESS_KEY && ENV.S3_SECRET_KEY);
}

function hmac(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function buildSigV4Headers(
  method: 'PUT' | 'GET',
  url: URL,
  payloadHash: string,
  contentType?: string
): Record<string, string> {
  const region = process.env.S3_REGION || 'us-east-1';
  const service = 's3';
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);

  const canonicalHeaders: Record<string, string> = {
    host: url.host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (contentType) canonicalHeaders['content-type'] = contentType;

  const sortedKeys = Object.keys(canonicalHeaders).sort();
  const canonicalHeaderStr = sortedKeys.map((k) => `${k}:${canonicalHeaders[k]}\n`).join('');
  const signedHeaders = sortedKeys.join(';');

  const canonicalRequest = [
    method,
    url.pathname,
    url.searchParams.toString(),
    canonicalHeaderStr,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');

  const kDate = hmac(`AWS4${ENV.S3_SECRET_KEY}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  return {
    ...canonicalHeaders,
    Authorization: `AWS4-HMAC-SHA256 Credential=${ENV.S3_ACCESS_KEY}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

function objectUrl(key: string): URL {
  const safeKey = path.basename(key);
  const base = ENV.S3_ENDPOINT.replace(/\/+$/, '');
  return new URL(`${base}/${encodeURIComponent(ENV.S3_BUCKET)}/${encodeURIComponent(safeKey)}`);
}

export async function putReportObject(storageKey: string, buffer: Buffer): Promise<{ backend: 's3' | 'local'; sha256: string }> {
  const sha256 = sha256Hex(buffer);
  if (shouldUseS3()) {
    const url = objectUrl(storageKey);
    const headers = buildSigV4Headers('PUT', url, sha256, 'application/pdf');
    const res = await fetch(url, { method: 'PUT', headers, body: new Uint8Array(buffer) });
    if (!res.ok) {
      throw new Error(`Failed to upload report to S3 storage (${res.status}).`);
    }
    return { backend: 's3', sha256 };
  }

  const dir = LOCAL_DIR();
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, path.basename(storageKey)), buffer);
  return { backend: 'local', sha256 };
}

export async function getReportObjectVerified(storageKey: string, expectedSha256: string): Promise<Buffer> {
  let buffer: Buffer;
  if (shouldUseS3()) {
    const url = objectUrl(storageKey);
    const headers = buildSigV4Headers('GET', url, sha256Hex(''));
    const res = await fetch(url, { method: 'GET', headers });
    if (!res.ok) {
      throw Object.assign(new Error(`Failed to retrieve report from S3 storage (${res.status}).`), {
        statusCode: 502,
        code: 'STORAGE_READ_FAILED',
      });
    }
    buffer = Buffer.from(await res.arrayBuffer());
  } else {
    buffer = await fs.readFile(path.join(LOCAL_DIR(), path.basename(storageKey)));
  }

  const actualSha256 = sha256Hex(buffer);
  if (actualSha256 !== expectedSha256) {
    throw Object.assign(new Error('Stored report failed SHA-256 integrity verification.'), {
      statusCode: 500,
      code: 'CHECKSUM_MISMATCH',
    });
  }

  return buffer;
}
