import type { DashScopeClient } from './dashscope-client.js';
import { downloadFile } from './downloader.js';
import { uploadToSupabase } from './upload.js';
import { resolve } from 'node:path';
import { logger } from '../logger.js';

const T2I_ENDPOINT = '/services/aigc/multimodal-generation/generation';
const T2I_MODEL = 'wan2.6-image';

const T2I_PROMPT_PREFIX =
  'Photorealistic editorial news photography, 85mm lens, f/1.8, shallow depth of field, natural lighting, high detail, sharp focus, ';
const T2I_PROMPT_SUFFIX =
  ', 9:16 vertical framing, professional journalism, no people faces, no text overlay';
const T2I_NEGATIVE_PROMPT =
  'blurry, cartoon, illustration, watermark, text, logo, ugly, deformed, low quality, oversaturated, artificial lighting, over-sharpened, extra limbs, extra fingers, mutated hands';

function buildT2IPrompt(scenePrompt: string): string {
  return `${T2I_PROMPT_PREFIX}${scenePrompt}${T2I_PROMPT_SUFFIX}`;
}

export interface T2IResult {
  taskId: string;
  imageUrl: string;
  supabaseUrl: string;
  localPath: string;
  prompt: string;
  fullPrompt: string;
  elapsedMs: number;
}

/**
 * Parse SSE response text to extract image URLs.
 * DashScope SSE uses "data:" prefixed lines with JSON payloads.
 * Each event has output.choices[].message.content[] with {image} or {text} items.
 */
function extractImageUrlFromSSE(responseText: string): string {
  const lines = responseText.split('\n');
  let imageUrl = '';

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line === 'data: [DONE]' || line.startsWith(':')) continue;

    // Strip "data:" prefix if present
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
              if (item.image) {
                imageUrl = item.image;
              }
            }
          }
        }
      }
    } catch {
      // Skip unparseable lines (partial chunks, etc.)
    }
  }

  return imageUrl;
}

export async function generateImage(
  client: DashScopeClient,
  scenePrompt: string,
  workDir: string,
  filename: string,
  runId: string,
): Promise<T2IResult> {
  const startTime = Date.now();
  const fullPrompt = buildT2IPrompt(scenePrompt);

  logger.info(
    { model: T2I_MODEL, promptLength: fullPrompt.length, filename },
    'T2I: Submitting (SSE streaming)',
  );

  const payload = {
    model: T2I_MODEL,
    input: {
      messages: [
        {
          role: 'user',
          content: [
            { text: `${fullPrompt}\n\nNegative prompt: ${T2I_NEGATIVE_PROMPT}` },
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

  // wan2.6-image T2I requires enable_interleave=true + SSE streaming
  const sseResponse = await client.submitSSE(T2I_ENDPOINT, payload, 180_000);

  const imageUrl = extractImageUrlFromSSE(sseResponse);

  if (!imageUrl) {
    logger.error({ responsePreview: sseResponse.slice(0, 500) }, 'T2I: No image URL in SSE response');
    throw new Error('No image URL in T2I SSE response');
  }

  logger.info({ imageUrl: imageUrl.slice(0, 80) }, 'T2I: Image URL received');

  const localPath = resolve(workDir, filename);
  await downloadFile(imageUrl, localPath);

  const supabasePath = `runs/${runId}/broll/${filename}`;
  const supabaseUrl = await uploadToSupabase(localPath, supabasePath, 'image/jpeg');

  const elapsedMs = Date.now() - startTime;
  logger.info(
    { supabaseUrl: supabaseUrl.slice(0, 80), elapsedMs },
    'T2I: Complete',
  );

  return {
    taskId: 'sse-stream',
    imageUrl,
    supabaseUrl,
    localPath,
    prompt: scenePrompt,
    fullPrompt,
    elapsedMs,
  };
}

export { T2I_MODEL };
