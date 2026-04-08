/**
 * One-time utility: Upload a portrait image to HeyGen and create a talking photo avatar.
 *
 * Usage:
 *   npx tsx worker/scripts/upload-heygen-photo.ts <image-path> <name>
 *
 * Required env vars:
 *   HEYGEN_API_KEY
 *
 * Output:
 *   Prints the talkingPhotoId and imageKey for use in HEYGEN_PHOTO_ID_ALI / HEYGEN_PHOTO_ID_AISHA env vars.
 */

import { readFileSync } from 'node:fs';

const HEYGEN_API_BASE = 'https://api.heygen.com';

interface HeyGenResponseEnvelope {
  code?: number;
  data?: Record<string, unknown>;
  error?: { message?: string };
  message?: string;
}

async function heygenFetch(
  apiKey: string,
  method: string,
  path: string,
  body?: Record<string, unknown>,
): Promise<HeyGenResponseEnvelope> {
  const url = `${HEYGEN_API_BASE}${path}`;
  const res = await fetch(url, {
    method,
    headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const json = JSON.parse(text) as HeyGenResponseEnvelope;
  if (!res.ok) {
    throw new Error(`HeyGen ${method} ${path} failed (${res.status}): ${json?.error?.message || json?.message || text.slice(0, 500)}`);
  }
  return json;
}

async function uploadTalkingPhoto(imagePath: string, name: string): Promise<void> {
  const apiKey = process.env.HEYGEN_API_KEY;
  if (!apiKey) throw new Error('HEYGEN_API_KEY environment variable not set');

  const imageBuffer = readFileSync(imagePath);
  const contentType = imagePath.endsWith('.jpg') || imagePath.endsWith('.jpeg') ? 'image/jpeg' : 'image/png';

  // Step 1: Upload image
  console.log(`Uploading ${imagePath} (${(imageBuffer.length / 1024).toFixed(1)}KB)...`);
  const uploadRes = await fetch('https://upload.heygen.com/v1/asset', {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'Content-Type': contentType },
    body: imageBuffer,
  });
  const uploadJson = JSON.parse(await uploadRes.text());
  if (uploadJson.code !== 100) throw new Error(`Upload failed: ${JSON.stringify(uploadJson)}`);
  const imageKey = uploadJson.data.image_key;
  console.log(`Image uploaded: imageKey=${imageKey}`);

  // Step 2: Create avatar group
  const createRes = await heygenFetch(apiKey, 'POST', '/v2/photo_avatar/avatar_group/create', {
    image_key: imageKey,
    name,
  });
  const talkingPhotoId = createRes?.data?.id as string;
  console.log(`Avatar group created: talkingPhotoId=${talkingPhotoId}, polling...`);

  // Step 3: Poll until ready
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 2_000));
    const statusRes = await heygenFetch(apiKey, 'GET', `/v2/photo_avatar/${talkingPhotoId}`);
    const status = statusRes?.data?.status as string;
    if (status === 'completed') {
      console.log(`\nReady! Set these env vars:`);
      console.log(`  HEYGEN_PHOTO_ID_${name.toUpperCase()}=${talkingPhotoId}`);
      console.log(`  (imageKey: ${imageKey})`);
      return;
    }
    if (status === 'failed') throw new Error(`Processing failed: ${JSON.stringify(statusRes.data)}`);
    process.stdout.write('.');
  }
  throw new Error(`Timed out waiting for photo avatar ${talkingPhotoId}`);
}

// ── CLI ──
const [imagePath, name] = process.argv.slice(2);
if (!imagePath || !name) {
  console.error('Usage: npx tsx worker/scripts/upload-heygen-photo.ts <image-path> <name>');
  process.exit(1);
}
uploadTalkingPhoto(imagePath, name).catch((err) => {
  console.error('Error:', err.message);
  process.exit(1);
});
