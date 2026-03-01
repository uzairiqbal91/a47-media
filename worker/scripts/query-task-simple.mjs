#!/usr/bin/env node
/**
 * Query BytePlus task using worker's actual signing implementation
 */

import { signRequest } from '../dist/pipeline/byteplus-signer.js';

const taskId = process.argv[2] || '13938990486284155680';

const ak = process.env.BYTEPLUS_AK;
const sk = process.env.BYTEPLUS_SK;

if (!ak || !sk) {
  console.error('BYTEPLUS_AK and BYTEPLUS_SK must be set');
  process.exit(1);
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
  console.error(`Non-JSON response (${response.status}):`, text.slice(0, 500));
  process.exit(1);
}

if (!response.ok) {
  console.error(`BytePlus CVGetResult failed: ${response.status}`);
  console.error(JSON.stringify(json, null, 2));
  process.exit(1);
}

console.log('\n✅ Task Status:');
console.log(JSON.stringify(json, null, 2));

const status = json.data?.status;
console.log(`\n📊 Status: ${status}`);

if (status === 'done' || status === 'SUCCEEDED') {
  console.log('✅ Task completed successfully!');
  console.log(`Video URL: ${json.data?.video_url || 'Not available'}`);
} else if (status === 'FAILED' || status === 'failed') {
  console.log('❌ Task failed!');
  console.log(`Error: ${json.message || 'Unknown'}`);
} else {
  console.log('⏳ Task still processing...');
}
