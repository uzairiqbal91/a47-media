/**
 * Quick local test to verify BytePlus credentials (AK/SK) are valid.
 * Makes a lightweight API call — no image/audio URLs needed.
 *
 * Usage: npx tsx worker/scripts/test-byteplus-auth.ts
 *
 * Reads BYTEPLUS_AK and BYTEPLUS_SK from .env.local or environment.
 */

import { createHmac, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// ── Load env vars from .env.local ──────────────────────────────────

function loadEnv() {
  try {
    const envPath = resolve(process.cwd(), '.env.local');
    const content = readFileSync(envPath, 'utf-8');
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx);
      const value = trimmed.slice(eqIdx + 1);
      if (!process.env[key]) {
        process.env[key] = value;
      }
    }
  } catch {
    // .env.local not found, rely on environment
  }
}

loadEnv();

// ── Inline signer (self-contained, no imports from worker) ─────────

function sha256(data: string): string {
  return createHash('sha256').update(data, 'utf8').digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

function hmacSha256Hex(key: Buffer | string, data: string): string {
  return createHmac('sha256', key).update(data, 'utf8').digest('hex');
}

function signRequest(opts: {
  method: 'POST';
  url: string;
  headers: Record<string, string>;
  body: string;
  ak: string;
  sk: string;
  service: string;
  region: string;
}): Record<string, string> {
  const { method, url, body, ak, sk, service, region } = opts;
  const parsedUrl = new URL(url);
  const now = new Date();
  const iso = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const xDate = iso;
  const dateShort = iso.slice(0, 8);
  const payloadHash = sha256(body);

  const headersToSign: Record<string, string> = {
    ...opts.headers,
    host: parsedUrl.host,
    'x-date': xDate,
    'x-content-sha256': payloadHash,
  };

  const sortedKeys = Object.keys(headersToSign)
    .map((k) => k.toLowerCase())
    .sort();
  const canonicalHeaders = sortedKeys
    .map((k) => `${k}:${(headersToSign[k] || headersToSign[Object.keys(headersToSign).find((orig) => orig.toLowerCase() === k)!] || '').trim()}`)
    .join('\n') + '\n';
  const signedHeadersStr = sortedKeys.join(';');

  const queryParams = Array.from(parsedUrl.searchParams.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

  const canonicalRequest = [method, parsedUrl.pathname || '/', queryParams, canonicalHeaders, signedHeadersStr, payloadHash].join('\n');
  const credentialScope = `${dateShort}/${region}/${service}/request`;
  const stringToSign = ['HMAC-SHA256', xDate, credentialScope, sha256(canonicalRequest)].join('\n');

  const kDate = hmacSha256(sk, dateShort);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'request');
  const signature = hmacSha256Hex(kSigning, stringToSign);

  return {
    ...opts.headers,
    Authorization: `HMAC-SHA256 Credential=${ak}/${credentialScope}, SignedHeaders=${signedHeadersStr}, Signature=${signature}`,
    'X-Date': xDate,
    'X-Content-Sha256': payloadHash,
  };
}

// ── Test ────────────────────────────────────────────────────────────

async function main() {
  const ak = process.env.BYTEPLUS_AK;
  const sk = process.env.BYTEPLUS_SK;

  if (!ak || !sk) {
    console.error('Missing BYTEPLUS_AK or BYTEPLUS_SK');
    process.exit(1);
  }

  console.log('=== BytePlus Credential Test ===');
  console.log(`AK: ${ak.slice(0, 12)}...${ak.slice(-4)}`);
  console.log(`SK: ${sk.slice(0, 12)}...${sk.slice(-4)}`);
  console.log('');

  // Use CVGetResult with a fake task_id — this tests:
  // 1. Auth signing works (valid signature)
  // 2. Credentials are accepted by BytePlus
  // Expected: code != auth error (will get "task not found" which proves auth works)

  const url = 'https://cv.byteplusapi.com/?Action=CVGetResult&Version=2024-06-06';
  const body = JSON.stringify({
    req_key: 'realman_avatar_picture_omni15_cv',
    task_id: 'test-auth-check-000',
  });

  console.log('Sending test request to BytePlus CV API...');
  const start = Date.now();

  const headers = signRequest({
    method: 'POST',
    url,
    headers: {
      'Content-Type': 'application/json',
      'Service': 'cv',
      'Region': 'ap-singapore-1',
    },
    body,
    ak,
    sk,
    service: 'cv',
    region: 'ap-singapore-1',
  });

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body,
    });

    const elapsed = Date.now() - start;
    const text = await response.text();
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }

    console.log(`  Status:  ${response.status}`);
    console.log(`  Latency: ${elapsed}ms`);
    console.log(`  Body:    ${text.slice(0, 500)}`);
    console.log('');

    if (response.status === 401 || response.status === 403) {
      console.log('RESULT: AUTH FAILED');
      console.log('  Your AK/SK credentials are invalid or the service is not activated.');
      console.log('  Check: https://console.byteplus.com/ → Vision AI → OmniHuman');
      process.exit(1);
    }

    // Any other response (including "task not found") means auth succeeded
    if (json) {
      const code = json.code;
      if (code === 10000 || code === 0) {
        console.log('RESULT: AUTH OK (unexpected success — task existed)');
      } else if (json.message?.toLowerCase().includes('auth') || json.message?.toLowerCase().includes('credential')) {
        console.log('RESULT: AUTH FAILED');
        console.log(`  Error: ${json.message}`);
        process.exit(1);
      } else {
        console.log('RESULT: AUTH OK');
        console.log(`  API responded with code=${code}, message="${json.message}"`);
        console.log('  (Non-auth error is expected — we sent a fake task_id)');
        console.log('');
        console.log('Your BytePlus credentials are valid and the API is reachable.');
      }
    } else {
      console.log('RESULT: UNEXPECTED RESPONSE (non-JSON)');
      console.log('  Check the response body above for details.');
    }
  } catch (error) {
    console.error('Request failed:', (error as Error).message);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});
