/**
 * Smart Timestamp Selection Module
 *
 * 3-tier cascade to find the best starting timestamp within a YouTube video:
 *   Tier 1: Caption-based transcript analysis (Haiku reads auto-captions)
 *   Tier 2: Vision frame probe (Haiku vision on 3 extracted frames) — TODO
 *   Tier 3: Fixed 5-second skip (current behavior, fallback)
 *
 * NOTE: Tier 0 (Gemini visual analysis) DISABLED — Gemini via OpenRouter cannot
 * actually watch YouTube URLs. It hallucates plausible reasoning but always returns
 * the same timestamp (10s). Confirmed in production run 2026-03-02.
 *
 * Feature-gated behind ENABLE_SMART_TIMESTAMPS env var.
 * Fail-open: if all tiers fail, returns startSec=5 (current behavior).
 */

import { logger } from '../logger.js';

const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || '';
const YT_PROXY_URL = process.env.YT_PROXY_URL || '';
const YT_PROXY_SECRET = process.env.YT_PROXY_SECRET || '';
const GEMINI_MODEL = 'google/gemini-2.5-flash';
const HAIKU_MODEL = 'anthropic/claude-haiku-4.5';
const FIXED_START_SEC = 5;

// ── Types ───────────────────────────────────────────────────────────

export interface TimestampResult {
  startSec: number;
  source: 'gemini' | 'transcript' | 'vision' | 'fixed';
  reasoning?: string;
  elapsedMs: number;
}

// ── Caption Helpers (duplicated from highlight-finder — small, private there) ──

interface CaptionEvent {
  tStartMs: number;
  dDurationMs: number;
  segs?: Array<{ utf8: string }>;
}

async function fetchCaptions(
  videoId: string,
): Promise<{ events: CaptionEvent[] } | null> {
  if (!YT_PROXY_URL || !YT_PROXY_SECRET) return null;

  try {
    const res = await fetch(`${YT_PROXY_URL}/captions`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${YT_PROXY_SECRET}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ videoId, lang: 'en' }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) return null;

    const data = await res.json() as { captions: unknown };
    return data.captions as { events: CaptionEvent[] };
  } catch {
    return null;
  }
}

function captionsToTranscript(captions: { events: CaptionEvent[] }): string {
  const lines: string[] = [];
  for (const event of captions.events) {
    if (!event.segs) continue;
    const text = event.segs.map(s => s.utf8).join('').trim();
    if (!text) continue;
    const timeSec = Math.floor(event.tStartMs / 1000);
    const min = Math.floor(timeSec / 60);
    const sec = timeSec % 60;
    lines.push(`[${min}:${sec.toString().padStart(2, '0')}] ${text}`);
  }
  return lines.join('\n');
}

// ── Tier 0: Gemini Visual Analysis ──────────────────────────────────

async function tier0Gemini(
  videoId: string,
  sceneDialogue: string,
  brollQuery: string,
  clipDurationSec: number,
): Promise<{ startSec: number; reasoning: string } | null> {
  if (!OPENROUTER_API_KEY) return null;

  const youtubeUrl = `https://www.youtube.com/watch?v=${videoId}`;

  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'X-Title': 'A47 Video Worker - Smart Timestamp (Gemini)',
      },
      body: JSON.stringify({
        model: GEMINI_MODEL,
        messages: [{
          role: 'user',
          content: `Watch this YouTube video: ${youtubeUrl}\n\n`
            + `I need a ${clipDurationSec}-second clip for a news scene.\n`
            + `Scene narration: "${sceneDialogue.slice(0, 300)}"\n`
            + `Search query: "${brollQuery.slice(0, 100)}"\n\n`
            + `What timestamp shows the most visually engaging and relevant action for this scene?\n`
            + `Avoid: intros, title cards, static shots, replays, end screens.\n`
            + `Prefer: action moments, key events, dynamic footage.\n\n`
            + `Return JSON only: {"startSec": <number>, "reasoning": "<1 sentence>"}`,
        }],
        temperature: 0,
        max_tokens: 150,
      }),
      signal: AbortSignal.timeout(30_000),
    });

    if (!response.ok) {
      logger.debug({ status: response.status, videoId }, 'Tier 0 Gemini API failed');
      return null;
    }

    const result = await response.json() as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = result.choices?.[0]?.message?.content?.trim();
    if (!content) return null;

    // Parse JSON from response (may be wrapped in markdown code block)
    const jsonMatch = content.match(/\{[\s\S]*"startSec"[\s\S]*\}/);
    if (!jsonMatch) return null;

    const parsed = JSON.parse(jsonMatch[0]) as { startSec?: number; reasoning?: string };
    if (typeof parsed.startSec !== 'number' || parsed.startSec < 0) return null;

    return {
      startSec: Math.floor(parsed.startSec),
      reasoning: parsed.reasoning || 'Gemini visual analysis',
    };
  } catch (err) {
    logger.debug({ videoId, error: (err as Error).message }, 'Tier 0 Gemini failed');
    return null;
  }
}

// ── Tier 1: Caption-Based Transcript Analysis ───────────────────────

async function tier1Transcript(
  videoId: string,
  sceneDialogue: string,
  brollQuery: string,
  clipDurationSec: number,
): Promise<{ startSec: number; reasoning: string } | null> {
  if (!OPENROUTER_API_KEY) return null;

  const captions = await fetchCaptions(videoId);
  if (!captions || !captions.events || captions.events.length === 0) {
    logger.debug({ videoId }, 'Tier 1: No captions available');
    return null;
  }

  const transcript = captionsToTranscript(captions);
  if (!transcript || transcript.length < 50) {
    logger.debug({ videoId, length: transcript?.length }, 'Tier 1: Transcript too short');
    return null;
  }

  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'X-Title': 'A47 Video Worker - Smart Timestamp (Transcript)',
      },
      body: JSON.stringify({
        model: HAIKU_MODEL,
        messages: [
          {
            role: 'system',
            content: 'You select the best timestamp in a YouTube video for a news B-roll clip based on the transcript. Return JSON only.',
          },
          {
            role: 'user',
            content: `TRANSCRIPT (with timestamps):\n${transcript.slice(0, 6000)}\n\n`
              + `SCENE NARRATION: "${sceneDialogue.slice(0, 300)}"\n`
              + `SEARCH QUERY: "${brollQuery.slice(0, 100)}"\n`
              + `CLIP DURATION: ${clipDurationSec}s\n\n`
              + `Pick the timestamp where the most relevant action happens for this scene.\n`
              + `Avoid the first 5 seconds (intros) and last 10 seconds (outros).\n`
              + `Return JSON only: {"startSec": <number>, "reasoning": "<1 sentence>"}`,
          },
        ],
        temperature: 0,
        max_tokens: 150,
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
      logger.debug({ status: response.status, videoId }, 'Tier 1 transcript API failed');
      return null;
    }

    const result = await response.json() as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = result.choices?.[0]?.message?.content?.trim();
    if (!content) return null;

    const jsonMatch = content.match(/\{[\s\S]*"startSec"[\s\S]*\}/);
    if (!jsonMatch) return null;

    const parsed = JSON.parse(jsonMatch[0]) as { startSec?: number; reasoning?: string };
    if (typeof parsed.startSec !== 'number' || parsed.startSec < 0) return null;

    return {
      startSec: Math.floor(parsed.startSec),
      reasoning: parsed.reasoning || 'Transcript analysis',
    };
  } catch (err) {
    logger.debug({ videoId, error: (err as Error).message }, 'Tier 1 transcript failed');
    return null;
  }
}

// ── Main: 4-Tier Cascade ────────────────────────────────────────────

/**
 * Select the best starting timestamp within a YouTube video for a B-roll clip.
 *
 * Cascades through tiers until one succeeds:
 *   Tier 1: AI reads auto-captions → picks relevant timestamp
 *   Tier 2: Vision frame probe → picks best frame (TODO: needs /probe-frames proxy endpoint)
 *   Tier 3: Fixed 5s skip (current fallback)
 *
 * Fail-open: always returns a result (worst case: startSec=5).
 */
export async function selectTimestamp(
  videoId: string,
  sceneDialogue: string,
  clipDurationSec: number,
  brollQuery: string,
): Promise<TimestampResult> {
  const start = Date.now();

  // Tier 0: Gemini visual analysis — DISABLED (hallucates, always returns 10s)
  // See module header comment for details.

  // Tier 1: Caption-based transcript analysis
  const transcriptResult = await tier1Transcript(videoId, sceneDialogue, brollQuery, clipDurationSec);
  if (transcriptResult) {
    logger.info(
      { videoId, startSec: transcriptResult.startSec, source: 'transcript', reasoning: transcriptResult.reasoning },
      'Smart timestamp: Transcript selected',
    );
    return {
      startSec: transcriptResult.startSec,
      source: 'transcript',
      reasoning: transcriptResult.reasoning,
      elapsedMs: Date.now() - start,
    };
  }

  // Tier 2: Vision frame probe — TODO (needs /probe-frames GCP proxy endpoint)
  // Skip for now, fall through to fixed

  // Tier 3: Fixed 5-second skip (current behavior)
  logger.info({ videoId, source: 'fixed' }, 'Smart timestamp: All tiers failed, using fixed 5s');
  return {
    startSec: FIXED_START_SEC,
    source: 'fixed',
    reasoning: 'All AI tiers failed — using default 5s offset',
    elapsedMs: Date.now() - start,
  };
}
