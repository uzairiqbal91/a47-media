import { createHmac, createHash } from 'node:crypto';

// ── BytePlus V4 HMAC-SHA256 Request Signing ─────────────────────────
// Same algorithm as Volcengine/AWS V4: canonical request → string to sign → derived key → signature

export interface SignRequestOptions {
  method: 'GET' | 'POST';
  url: string;            // Full URL including query string
  headers: Record<string, string>;
  body: string;
  ak: string;
  sk: string;
  service: string;        // e.g., 'cv'
  region: string;         // e.g., 'ap-singapore-1'
}

function sha256(data: string): string {
  return createHash('sha256').update(data, 'utf8').digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

function hmacSha256Hex(key: Buffer | string, data: string): string {
  return createHmac('sha256', key).update(data, 'utf8').digest('hex');
}

function formatDate(date: Date): { full: string; short: string } {
  const iso = date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  // full: 20260225T120000Z, short: 20260225
  return { full: iso, short: iso.slice(0, 8) };
}

/**
 * Sign a BytePlus API request using HMAC-SHA256 V4.
 * Returns a new headers object with Authorization, X-Date, and X-Content-Sha256 added.
 */
export function signRequest(options: SignRequestOptions): Record<string, string> {
  const { method, url, body, ak, sk, service, region } = options;

  const parsedUrl = new URL(url);
  const now = new Date();
  const { full: xDate, short: dateShort } = formatDate(now);

  const payloadHash = sha256(body);

  // Build headers to sign (must include host and x-date at minimum)
  const headersToSign: Record<string, string> = {
    ...options.headers,
    host: parsedUrl.host,
    'x-date': xDate,
    'x-content-sha256': payloadHash,
  };

  // Canonical headers: lowercase keys, sorted alphabetically
  const sortedKeys = Object.keys(headersToSign)
    .map((k) => k.toLowerCase())
    .sort();
  const canonicalHeaders = sortedKeys
    .map((k) => `${k}:${(headersToSign[k] || headersToSign[Object.keys(headersToSign).find((orig) => orig.toLowerCase() === k)!] || '').trim()}`)
    .join('\n') + '\n';
  const signedHeaders = sortedKeys.join(';');

  // Canonical query string: sorted by key
  const queryParams = Array.from(parsedUrl.searchParams.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

  // 1. Canonical request
  const canonicalRequest = [
    method,
    parsedUrl.pathname || '/',
    queryParams,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  // 2. String to sign
  const credentialScope = `${dateShort}/${region}/${service}/request`;
  const stringToSign = [
    'HMAC-SHA256',
    xDate,
    credentialScope,
    sha256(canonicalRequest),
  ].join('\n');

  // 3. Derive signing key: SK → date → region → service → "request"
  const kDate = hmacSha256(sk, dateShort);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'request');

  // 4. Compute signature
  const signature = hmacSha256Hex(kSigning, stringToSign);

  // 5. Build Authorization header
  const authorization = `HMAC-SHA256 Credential=${ak}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    ...options.headers,
    Authorization: authorization,
    'X-Date': xDate,
    'X-Content-Sha256': payloadHash,
  };
}
