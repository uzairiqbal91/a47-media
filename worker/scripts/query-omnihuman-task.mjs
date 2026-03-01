#!/usr/bin/env node
/**
 * Query BytePlus OmniHuman task status directly
 * Usage: node query-omnihuman-task.mjs <task_id>
 */

import crypto from 'node:crypto';

// ── BytePlus V4 Signature (exact copy from byteplus-signer.ts) ──────

function sha256(data) {
  return crypto.createHash('sha256').update(data, 'utf8').digest('hex');
}

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function hmacSha256Hex(key, data) {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest('hex');
}

function formatDate(date) {
  const iso = date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  // full: 20260225T120000Z, short: 20260225
  return { full: iso, short: iso.slice(0, 8) };
}

function signRequest({ method, url, headers, body, ak, sk, service, region }) {
  const parsedUrl = new URL(url);
  const now = new Date();
  const { full: xDate, short: dateShort } = formatDate(now);

  const payloadHash = sha256(body);

  // Build headers to sign
  const headersToSign = {
    ...headers,
    host: parsedUrl.host,
    'x-date': xDate,
    'x-content-sha256': payloadHash,
  };

  // Canonical headers: lowercase keys, sorted alphabetically
  const sortedKeys = Object.keys(headersToSign)
    .map((k) => k.toLowerCase())
    .sort();
  const canonicalHeaders = sortedKeys
    .map((k) => {
      const value = headersToSign[k] || headersToSign[Object.keys(headersToSign).find((orig) => orig.toLowerCase() === k)] || '';
      return `${k}:${value.trim()}`;
    })
    .join('\n') + '\n';
  const signedHeaders = sortedKeys.join(';');

  // Canonical query string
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

  // 3. Derive signing key
  const kDate = hmacSha256(sk, dateShort);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'request');

  // 4. Compute signature
  const signature = hmacSha256Hex(kSigning, stringToSign);

  // 5. Build Authorization header
  const authorization = `HMAC-SHA256 Credential=${ak}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    ...headers,
    Authorization: authorization,
    'X-Date': xDate,
    'X-Content-Sha256': payloadHash,
  };
}

// ── Main ────────────────────────────────────────────────────────────

async function queryTask(taskId) {
  const ak = process.env.BYTEPLUS_AK;
  const sk = process.env.BYTEPLUS_SK;

  if (!ak || !sk) {
    throw new Error('BYTEPLUS_AK and BYTEPLUS_SK must be set');
  }

  const BASE_URL = 'https://cv.byteplusapi.com';
  const SERVICE = 'cv';
  const REGION = 'ap-singapore-1';
  const API_VERSION = '2024-06-06';
  const REQ_KEY = 'realman_avatar_picture_omni15_cv';

  const url = `${BASE_URL}/?Action=CVGetResult&Version=${API_VERSION}`;
  const body = JSON.stringify({
    req_key: REQ_KEY,
    task_id: taskId,
  });

  const signedHeaders = signRequest({
    method: 'POST',
    url,
    headers: {
      'Content-Type': 'application/json',
      'Service': SERVICE,
      'Region': REGION,
    },
    body,
    ak,
    sk,
    service: SERVICE,
    region: REGION,
  });

  console.log(`Querying BytePlus task: ${taskId}...`);

  const response = await fetch(url, {
    method: 'POST',
    headers: signedHeaders,
    body,
  });

  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Non-JSON response (${response.status}): ${text.slice(0, 500)}`);
  }

  if (!response.ok) {
    throw new Error(`BytePlus CVGetResult failed: ${response.status} - ${json?.message || text.slice(0, 500)}`);
  }

  return json;
}

// ── CLI ─────────────────────────────────────────────────────────────

const taskId = process.argv[2];
if (!taskId) {
  console.error('Usage: node query-omnihuman-task.mjs <task_id>');
  process.exit(1);
}

try {
  const result = await queryTask(taskId);
  console.log('\nTask Status:');
  console.log(JSON.stringify(result, null, 2));

  const status = result.data?.status;
  console.log(`\n📊 Status: ${status}`);

  if (status === 'done' || status === 'SUCCEEDED') {
    console.log('✅ Task completed successfully!');
    console.log(`Video URL: ${result.data?.video_url || 'Not available'}`);
  } else if (status === 'FAILED' || status === 'failed') {
    console.log('❌ Task failed!');
    console.log(`Error: ${result.message || 'Unknown'}`);
  } else {
    console.log('⏳ Task still processing...');
  }
} catch (error) {
  console.error('❌ Error:', error.message);
  process.exit(1);
}
