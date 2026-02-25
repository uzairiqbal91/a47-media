/**
 * Generate presenter composite images (presenter + background) using DashScope wan2.6-image.
 *
 * Uses Edit mode (enable_interleave: false) which supports subject consistency —
 * the existing portrait is passed as a reference image, and the model generates
 * a new image of the same person in the specified background.
 *
 * Run on VPS:
 *   npx tsx worker/scripts/generate-composites.ts
 *
 * Required env vars (already in VPS .env):
 *   DASHSCOPE_API_KEY
 *   SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 *   SUPABASE_BUCKET
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

// ── Config ──────────────────────────────────────────────────────────

const DASHSCOPE_API_KEY = process.env.DASHSCOPE_API_KEY || '';
const DASHSCOPE_BASE_URL = process.env.DASHSCOPE_BASE_URL || 'https://dashscope-intl.aliyuncs.com/api/v1';
const SUPABASE_URL = process.env.SUPABASE_URL || '';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const BUCKET = process.env.SUPABASE_BUCKET || '';

const ENDPOINT = '/services/aigc/multimodal-generation/generation';
const MODEL = 'wan2.6-image';

// Output directory for local copies
const OUTPUT_DIR = resolve('/tmp/presenter-composites');

// ── Presenter + Background Data (matches Supabase seed) ────────────

interface PresenterDef {
  slug: string;
  name: string;
  gender: 'male' | 'female';
  portraitUrl: string;
  videoPromptBase: string;
  negativePrompt: string;
}

interface BackgroundDef {
  slug: string;
  name: string;
  promptFragment: string;
}

const PRESENTERS: PresenterDef[] = [
  {
    slug: 'ali',
    name: 'Ali',
    gender: 'male',
    portraitUrl: `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/A47/Ali/portrait.png`,
    videoPromptBase:
      'A young Arab man with short black hair and neat fade, wearing a dark charcoal crew-neck t-shirt, speaking directly to camera, close-up selfie framing, straight-on angle, 9:16 vertical, camera fixed',
    negativePrompt:
      'over-sharpened skin, waxy skin, extra teeth, double chin, crossed eyes, flickering, jittering, identity drift, morphing face, warping background, blurry, phone visible, hand visible, selfie stick',
  },
  {
    slug: 'aisha',
    name: 'Aisha',
    gender: 'female',
    portraitUrl: `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/A47/Aisha/portrait.png`,
    videoPromptBase:
      'A young Arab woman with dark brown eyes and black hair in a low neat bun, wearing a cream off-white crew-neck top, speaking directly to camera, close-up selfie framing, straight-on angle, 9:16 vertical, camera fixed',
    negativePrompt:
      'over-sharpened skin, waxy skin, extra teeth, double chin, crossed eyes, flickering, jittering, identity drift, morphing face, warping background, blurry, phone visible, hand visible, selfie stick',
  },
];

const BACKGROUNDS: BackgroundDef[] = [
  {
    slug: 'studio',
    name: 'News Studio',
    promptFragment: 'professional broadcast studio, soft key lights, dark backdrop, on-air atmosphere',
  },
  {
    slug: 'cafe',
    name: 'Casual Cafe',
    promptFragment: 'modern cafe interior, warm ambient lighting, blurred background with plants and wooden tables',
  },
  {
    slug: 'office',
    name: 'Modern Office',
    promptFragment: 'sleek modern office, floor-to-ceiling windows, city skyline in background, natural light',
  },
  {
    slug: 'outdoor',
    name: 'Outdoor Urban',
    promptFragment: 'outdoor urban setting, modern city street, soft golden hour light, shallow depth of field',
  },
];

// ── Prompt Construction ─────────────────────────────────────────────

function buildCompositePrompt(presenter: PresenterDef, background: BackgroundDef): string {
  // Extract the person description (everything before "speaking directly to camera")
  const personDesc = presenter.videoPromptBase.split(', speaking directly to camera')[0];

  return [
    `Portrait photo of the person from the reference image.`,
    `${personDesc}.`,
    `The person is in a ${background.promptFragment}.`,
    `Close-up selfie framing, straight-on angle, looking directly at camera.`,
    `9:16 vertical portrait format, photorealistic, soft natural lighting.`,
    `Maintain exact same face, features, skin tone, hairstyle, and clothing from the reference image.`,
  ].join(' ');
}

function buildNegativePrompt(presenter: PresenterDef): string {
  return `${presenter.negativePrompt}, different person, different face, different clothing, cartoon, illustration, watermark, text overlay, logo, low quality, oversaturated`;
}

// ── DashScope API Call ──────────────────────────────────────────────

interface GenerateResult {
  imageUrl: string;
  prompt: string;
}

async function generateComposite(
  presenter: PresenterDef,
  background: BackgroundDef,
): Promise<GenerateResult> {
  const prompt = buildCompositePrompt(presenter, background);
  const negative = buildNegativePrompt(presenter);

  console.log(`\n  Prompt: ${prompt.slice(0, 120)}...`);
  console.log(`  Reference: ${presenter.portraitUrl.slice(-40)}`);

  // wan2.6-image Edit mode: enable_interleave=false for subject consistency
  const payload = {
    model: MODEL,
    input: {
      messages: [
        {
          role: 'user',
          content: [
            { image: presenter.portraitUrl },
            { text: `${prompt}\n\nNegative prompt: ${negative}` },
          ],
        },
      ],
    },
    parameters: {
      enable_interleave: false,  // Edit mode — subject consistency
      prompt_extend: false,      // Don't modify our careful prompt
      watermark: false,
      n: 1,
      size: '720*1280',         // 9:16 vertical
    },
  };

  // Sync call (edit mode supports sync without SSE)
  const response = await fetch(`${DASHSCOPE_BASE_URL}${ENDPOINT}`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${DASHSCOPE_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errorText = await response.text();
    // If sync fails, try async mode
    if (response.status === 400 || response.status === 403) {
      console.log(`  Sync failed (${response.status}), trying async mode...`);
      return generateCompositeAsync(presenter, background, payload);
    }
    throw new Error(`DashScope ${response.status}: ${errorText.slice(0, 300)}`);
  }

  const result = await response.json() as any;

  // Extract image URL from response
  const imageUrl = extractImageUrl(result);
  if (!imageUrl) {
    throw new Error(`No image URL in response: ${JSON.stringify(result).slice(0, 300)}`);
  }

  return { imageUrl, prompt };
}

async function generateCompositeAsync(
  presenter: PresenterDef,
  background: BackgroundDef,
  payload: any,
): Promise<GenerateResult> {
  const prompt = buildCompositePrompt(presenter, background);

  // Submit async task
  const submitResponse = await fetch(`${DASHSCOPE_BASE_URL}${ENDPOINT}`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${DASHSCOPE_API_KEY}`,
      'Content-Type': 'application/json',
      'X-DashScope-Async': 'enable',
    },
    body: JSON.stringify(payload),
  });

  if (!submitResponse.ok) {
    const errorText = await submitResponse.text();
    // If async also fails, try SSE streaming mode as last resort
    if (submitResponse.status === 400 || submitResponse.status === 403) {
      console.log(`  Async also failed (${submitResponse.status}), trying SSE streaming...`);
      return generateCompositeSSE(presenter, background);
    }
    throw new Error(`DashScope async ${submitResponse.status}: ${errorText.slice(0, 300)}`);
  }

  const submitResult = await submitResponse.json() as any;
  const taskId = submitResult.output?.task_id;
  if (!taskId) {
    throw new Error(`No task_id: ${JSON.stringify(submitResult).slice(0, 300)}`);
  }

  console.log(`  Task ID: ${taskId}, polling...`);

  // Poll for result
  for (let i = 0; i < 60; i++) {
    await sleep(5000);

    const pollResponse = await fetch(`${DASHSCOPE_BASE_URL}/tasks/${taskId}`, {
      headers: { 'Authorization': `Bearer ${DASHSCOPE_API_KEY}` },
    });

    if (!pollResponse.ok) continue;

    const pollResult = await pollResponse.json() as any;
    const status = pollResult.output?.task_status;

    if (status === 'SUCCEEDED') {
      const imageUrl = extractImageUrl(pollResult) || pollResult.output?.results?.[0]?.url;
      if (!imageUrl) throw new Error(`No image URL in completed task: ${JSON.stringify(pollResult).slice(0, 300)}`);
      return { imageUrl, prompt };
    }

    if (status === 'FAILED') {
      throw new Error(`Task failed: ${pollResult.output?.message || 'unknown'}`);
    }

    if (i % 6 === 0) console.log(`  Still ${status}... (${i * 5}s)`);
  }

  throw new Error(`Task ${taskId} timed out after 5 minutes`);
}

/**
 * Fallback: SSE streaming mode (enable_interleave: true).
 * This is the mode currently used for B-roll T2I.
 * Doesn't support reference images, but generates from text only.
 */
async function generateCompositeSSE(
  presenter: PresenterDef,
  background: BackgroundDef,
): Promise<GenerateResult> {
  const prompt = buildCompositePrompt(presenter, background);
  const negative = buildNegativePrompt(presenter);

  console.log(`  Using SSE mode (text-only, no reference image)...`);

  const payload = {
    model: MODEL,
    input: {
      messages: [
        {
          role: 'user',
          content: [
            { text: `${prompt}\n\nNegative prompt: ${negative}` },
          ],
        },
      ],
    },
    parameters: {
      enable_interleave: true,
      stream: true,
      max_images: 1,
      size: '720*1280',
    },
  };

  const response = await fetch(`${DASHSCOPE_BASE_URL}${ENDPOINT}`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${DASHSCOPE_API_KEY}`,
      'Content-Type': 'application/json',
      'X-DashScope-Sse': 'enable',
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`DashScope SSE ${response.status}: ${errorText.slice(0, 300)}`);
  }

  const sseText = await response.text();
  const imageUrl = extractImageUrlFromSSE(sseText);

  if (!imageUrl) {
    throw new Error(`No image URL in SSE response: ${sseText.slice(0, 300)}`);
  }

  return { imageUrl, prompt };
}

// ── Response Parsing ────────────────────────────────────────────────

function extractImageUrl(result: any): string | null {
  // Standard response: output.choices[].message.content[].image
  const choices = result.output?.choices;
  if (Array.isArray(choices)) {
    for (const choice of choices) {
      const content = choice?.message?.content;
      if (Array.isArray(content)) {
        for (const item of content) {
          if (item.image) return item.image;
        }
      }
    }
  }
  // Async task results: output.results[].url
  const results = result.output?.results;
  if (Array.isArray(results)) {
    for (const r of results) {
      if (r.url) return r.url;
      if (r.image_url) return r.image_url;
    }
  }
  return null;
}

function extractImageUrlFromSSE(responseText: string): string | null {
  const lines = responseText.split('\n');
  let imageUrl = '';

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line === 'data: [DONE]' || line.startsWith(':')) continue;

    const jsonStr = line.startsWith('data:') ? line.slice(5).trim() : line;
    if (!jsonStr || jsonStr === '[DONE]') continue;

    try {
      const event = JSON.parse(jsonStr);
      const choices = event.output?.choices;
      if (Array.isArray(choices)) {
        for (const choice of choices) {
          const content = choice?.message?.content;
          if (Array.isArray(content)) {
            for (const item of content) {
              if (item.image) imageUrl = item.image;
            }
          }
        }
      }
    } catch {
      // Skip unparseable lines
    }
  }

  return imageUrl || null;
}

// ── Upload to Supabase ──────────────────────────────────────────────

async function downloadAndUpload(
  imageUrl: string,
  supabasePath: string,
  localPath: string,
): Promise<string> {
  // Download from DashScope
  const imgResponse = await fetch(imageUrl);
  if (!imgResponse.ok) throw new Error(`Download failed: ${imgResponse.status}`);
  const imgBuffer = Buffer.from(await imgResponse.arrayBuffer());

  // Save locally
  writeFileSync(localPath, imgBuffer);
  console.log(`  Saved locally: ${localPath}`);

  // Upload to Supabase storage
  const uploadUrl = `${SUPABASE_URL}/storage/v1/object/${BUCKET}/${supabasePath}`;
  const uploadResponse = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      'Content-Type': 'image/png',
      'x-upsert': 'true',
    },
    body: imgBuffer,
  });

  if (!uploadResponse.ok) {
    const errText = await uploadResponse.text();
    throw new Error(`Supabase upload failed: ${uploadResponse.status} — ${errText.slice(0, 200)}`);
  }

  const publicUrl = `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${supabasePath}`;
  console.log(`  Uploaded: ${publicUrl}`);
  return publicUrl;
}

// ── Helpers ─────────────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// ── Main ────────────────────────────────────────────────────────────

async function main() {
  // Validate env
  const missing = [
    ['DASHSCOPE_API_KEY', DASHSCOPE_API_KEY],
    ['SUPABASE_URL', SUPABASE_URL],
    ['SUPABASE_SERVICE_ROLE_KEY', SUPABASE_SERVICE_ROLE_KEY],
    ['SUPABASE_BUCKET', BUCKET],
  ].filter(([, v]) => !v).map(([k]) => k);

  if (missing.length > 0) {
    console.error(`Missing env vars: ${missing.join(', ')}`);
    process.exit(1);
  }

  mkdirSync(OUTPUT_DIR, { recursive: true });

  const total = PRESENTERS.length * BACKGROUNDS.length;
  let completed = 0;
  let failed = 0;

  console.log(`\n=== Generating ${total} composite images ===`);
  console.log(`Model: ${MODEL} (Edit mode, subject consistency)`);
  console.log(`Output: ${OUTPUT_DIR}`);
  console.log(`Upload: ${BUCKET}/presenters/{slug}/{bg_slug}.png\n`);

  for (const presenter of PRESENTERS) {
    for (const background of BACKGROUNDS) {
      const label = `${presenter.name} + ${background.name}`;
      console.log(`[${completed + 1}/${total}] Generating: ${label}`);

      try {
        const { imageUrl } = await generateComposite(presenter, background);

        const supabasePath = `presenters/${presenter.slug}/${background.slug}.png`;
        const localPath = resolve(OUTPUT_DIR, `${presenter.slug}-${background.slug}.png`);

        await downloadAndUpload(imageUrl, supabasePath, localPath);

        completed++;
        console.log(`  Done! (${completed}/${total})\n`);

        // Brief pause between generations to avoid rate limiting
        if (completed < total) await sleep(3000);
      } catch (err) {
        failed++;
        console.error(`  FAILED: ${(err as Error).message}\n`);
      }
    }
  }

  console.log(`\n=== Complete ===`);
  console.log(`Success: ${completed}/${total}`);
  if (failed > 0) console.log(`Failed: ${failed}/${total}`);
  console.log(`Local copies: ${OUTPUT_DIR}`);
  console.log(`Supabase: ${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/presenters/`);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
