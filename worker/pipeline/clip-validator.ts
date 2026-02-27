/**
 * Clip Validator Module
 *
 * Uses Claude Haiku vision to validate B-roll clips before scoring:
 * 1. Detect burned-in captions (YouTube clips)
 * 2. Validate horizontal crops preserve main subject (16:9 → 9:16)
 *
 * Includes CostTracker to prevent DoS attacks via Vision API calls.
 * Fail-open error handling: if validation fails, accept the clip (don't reject).
 */

import { readFileSync } from 'node:fs';
import { logger } from '../logger.js';

const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || '';
const HAIKU_MODEL = 'anthropic/claude-haiku-4.5';
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_VISION_CALLS_PER_VIDEO = 80; // DoS protection (increased for multi-result search: 12 candidates × ~3 vision calls + highlight snippets)

// ── Types ───────────────────────────────────────────────────────────

/**
 * Validation result discriminated union for explicit failure states
 */
export type ValidationResult =
  | { valid: true }
  | { valid: false; reason: 'captions_detected' | 'crop_invalid' | 'error'; details?: string };

/**
 * Cost tracker to prevent excessive Vision API calls (DoS protection)
 */
export interface CostTracker {
  runId: string;
  callCount: number;
  maxCalls: number;
  canMakeCall(): boolean;
  recordCall(): void;
  reset(): void;
}

// ── Cost Tracker Implementation ─────────────────────────────────────

export class VisionCostTracker implements CostTracker {
  public callCount = 0;

  constructor(
    public runId: string,
    public maxCalls: number = MAX_VISION_CALLS_PER_VIDEO
  ) {}

  canMakeCall(): boolean {
    if (this.callCount >= this.maxCalls) {
      logger.warn(
        { runId: this.runId, callCount: this.callCount, maxCalls: this.maxCalls },
        'Vision API call limit reached — skipping validation'
      );
      return false;
    }
    return true;
  }

  recordCall(): void {
    this.callCount++;
    logger.debug(
      { runId: this.runId, callCount: this.callCount, maxCalls: this.maxCalls },
      'Vision API call recorded'
    );
  }

  reset(): void {
    logger.debug(
      { runId: this.runId, previousCount: this.callCount },
      'Vision API call counter reset'
    );
    this.callCount = 0;
  }
}

// ── Vision Validation Functions ─────────────────────────────────────

/**
 * Detect burned-in captions or text overlays in video clip thumbnail.
 * Used for YouTube clips to avoid caption conflicts.
 *
 * Fail-open: If validation fails due to API error, returns valid=true
 * (accept the clip to avoid rejecting all candidates).
 */
export async function detectBurnedInCaptions(
  thumbnailPath: string,
  costTracker: CostTracker
): Promise<ValidationResult> {
  if (!OPENROUTER_API_KEY) {
    logger.debug('OPENROUTER_API_KEY not set — skipping caption detection');
    return { valid: true }; // Fail open
  }

  if (!costTracker.canMakeCall()) {
    logger.warn('Cost limit reached — skipping caption detection (fail-open)');
    return { valid: true }; // Fail open
  }

  try {
    const imgBuffer = readFileSync(thumbnailPath);
    const base64 = imgBuffer.toString('base64');

    costTracker.recordCall();

    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'X-Title': 'A47 Video Worker - Caption Detector',
      },
      body: JSON.stringify({
        model: HAIKU_MODEL,
        messages: [
          {
            role: 'system',
            content: 'You analyze video frames for burned-in SUBTITLE text. '
              + 'ACCEPT scoreboards, small channel logos, broadcast graphics, game overlays, replay tags — these are normal in sports and news footage. '
              + 'Only REJECT if there are actual burned-in SUBTITLE lines (typically white or yellow text bars spanning the bottom of the frame, covering >15% of the image). '
              + 'Respond with only "REJECT" or "ACCEPT".',
          },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: 'Does this video frame contain burned-in SUBTITLE text overlaid on the footage? '
                  + 'Scoreboards, small watermarks, broadcast graphics, and game overlays are ACCEPTABLE — do NOT reject for these. '
                  + 'Only reject for actual subtitle/caption text bars that span the width of the frame. '
                  + 'Respond with only "REJECT" or "ACCEPT".',
              },
              {
                type: 'image_url',
                image_url: { url: `data:image/jpeg;base64,${base64}` },
              },
            ],
          },
        ],
        temperature: 0,
        max_tokens: 10,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      logger.warn(
        { status: response.status, thumbnailPath },
        'Caption detection API failed — accepting clip (fail-open)'
      );
      return { valid: true }; // Fail open
    }

    const result = await response.json() as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = result.choices?.[0]?.message?.content?.trim().toUpperCase();

    if (content === 'REJECT') {
      logger.info({ thumbnailPath }, 'Burned-in subtitles detected — rejecting clip');
      return { valid: false, reason: 'captions_detected' };
    }

    logger.debug({ thumbnailPath, response: content }, 'Caption check passed (no disqualifying subtitles)');
    return { valid: true };
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    logger.warn(
      { thumbnailPath, error: errorMsg },
      'Caption detection error — accepting clip (fail-open)'
    );
    return { valid: true }; // Fail open on error
  }
}

/**
 * Validate that center-cropping horizontal (16:9) to vertical (9:16)
 * preserves the main subject or action.
 *
 * Compares full frame vs cropped frame.
 *
 * Fail-open: If validation fails due to API error, returns valid=true
 * (accept the crop to avoid rejecting all horizontal clips).
 */
export async function validateHorizontalCrop(
  fullFramePath: string,
  croppedFramePath: string,
  costTracker: CostTracker
): Promise<ValidationResult> {
  if (!OPENROUTER_API_KEY) {
    logger.debug('OPENROUTER_API_KEY not set — skipping crop validation');
    return { valid: true }; // Fail open
  }

  if (!costTracker.canMakeCall()) {
    logger.warn('Cost limit reached — skipping crop validation (fail-open)');
    return { valid: true }; // Fail open
  }

  try {
    const fullBuffer = readFileSync(fullFramePath);
    const cropBuffer = readFileSync(croppedFramePath);
    const fullBase64 = fullBuffer.toString('base64');
    const cropBase64 = cropBuffer.toString('base64');

    costTracker.recordCall();

    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'X-Title': 'A47 Video Worker - Crop Validator',
      },
      body: JSON.stringify({
        model: HAIKU_MODEL,
        messages: [
          {
            role: 'system',
            content: 'You validate video crops. Respond with YES or NO only.',
          },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: 'Image 1 is the full horizontal frame.\nImage 2 is the center 9:16 crop of that frame.\n\nDoes the cropped version (Image 2) still contain the main subject or action from the full frame?\nRespond with only "YES" or "NO".',
              },
              {
                type: 'text',
                text: 'Full frame (16:9):',
              },
              {
                type: 'image_url',
                image_url: { url: `data:image/jpeg;base64,${fullBase64}` },
              },
              {
                type: 'text',
                text: 'Cropped frame (9:16):',
              },
              {
                type: 'image_url',
                image_url: { url: `data:image/jpeg;base64,${cropBase64}` },
              },
            ],
          },
        ],
        temperature: 0,
        max_tokens: 10,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      logger.warn(
        { status: response.status, fullFramePath, croppedFramePath },
        'Crop validation API failed — accepting crop (fail-open)'
      );
      return { valid: true }; // Fail open
    }

    const result = await response.json() as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = result.choices?.[0]?.message?.content?.trim().toUpperCase();

    if (content === 'NO') {
      logger.info(
        { fullFramePath, croppedFramePath },
        'Crop validation failed — main subject not in frame'
      );
      return { valid: false, reason: 'crop_invalid' };
    }

    logger.debug(
      { fullFramePath, croppedFramePath, response: content },
      'Crop validation passed'
    );
    return { valid: true };
  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    logger.warn(
      { fullFramePath, croppedFramePath, error: errorMsg },
      'Crop validation error — accepting crop (fail-open)'
    );
    return { valid: true }; // Fail open on error
  }
}
