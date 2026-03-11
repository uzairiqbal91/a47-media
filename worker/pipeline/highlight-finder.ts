/**
 * Highlight Video Smart Snippeting
 *
 * Finds the actual match/event highlights video on YouTube, fetches its auto-captions,
 * uses AI to pick the best timestamp per scene, then downloads only those sections.
 *
 * This runs ONCE before the scene processing loop and produces pre-downloaded snippets
 * that compete in each scene's scoring round alongside per-scene search results.
 *
 * Gated behind ENABLE_HIGHLIGHT_SNIPPETING env var (default: false).
 */

import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { stat } from 'node:fs/promises';
import { logger } from '../logger.js';
import type { SceneInstruction } from '../types.js';
import { extractThumbnail } from './clip-scorer.js';

const YT_PROXY_URL = process.env.YT_PROXY_URL || '';
const YT_PROXY_SECRET = process.env.YT_PROXY_SECRET || '';
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || '';
const HAIKU_MODEL = 'anthropic/claude-haiku-4.5';
const SNIPPET_DURATION_SEC = 5;

// ── Types ───────────────────────────────────────────────────────────

export interface HighlightSnippet {
  videoId: string;
  videoTitle: string;
  startSec: number;
  endSec: number;
  localPath: string;
  thumbnailPath: string | null;
  sceneIndex: number;
  reasoning: string;
}

export interface HighlightFinderResult {
  snippets: HighlightSnippet[];
  videoId: string | null;
  videoTitle: string | null;
  captionsAvailable: boolean;
  /** Token usage from the AI timestamp-picker call */
  timestampPickerTokens?: { inputTokens: number; outputTokens: number };
  elapsedMs: number;
}

interface TimestampSelection {
  sceneIndex: number;
  start_sec: number;
  end_sec: number;
  reasoning: string;
}

interface PickTimestampsResult {
  selections: TimestampSelection[];
  tokenUsage?: { inputTokens: number; outputTokens: number };
}

// ── Helpers ─────────────────────────────────────────────────────────

/**
 * Build a direct search query from the article title.
 * Strips common filler words and appends "highlights".
 */
function buildHighlightQuery(newsTitle: string): string {
  // Remove common article-style prefixes/suffixes
  const cleaned = newsTitle
    .replace(/^(breaking|exclusive|update|report|opinion):\s*/i, '')
    .replace(/\s*\|.*$/, '') // Remove "|" suffixed source
    .trim();

  // If it already contains "highlights", use as-is
  if (/highlights?/i.test(cleaned)) return cleaned;

  return `${cleaned} highlights`;
}

/**
 * Search YouTube via GCP proxy (metadata only).
 */
async function searchProxy(
  query: string,
  maxResults: number = 3,
): Promise<Array<{ videoId: string; title: string }>> {
  if (!YT_PROXY_URL || !YT_PROXY_SECRET) return [];

  try {
    const res = await fetch(`${YT_PROXY_URL}/search`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${YT_PROXY_SECRET}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query, maxResults }),
      signal: AbortSignal.timeout(30_000),
    });

    if (!res.ok) return [];

    const data = await res.json() as { results?: Array<{ videoId: string; title: string }> };
    return data.results || [];
  } catch {
    return [];
  }
}

/**
 * Fetch auto-captions from YouTube via GCP proxy.
 * Returns parsed json3 captions or null if unavailable.
 */
async function fetchCaptions(
  videoId: string,
): Promise<{ events: Array<{ tStartMs: number; dDurationMs: number; segs?: Array<{ utf8: string }> }> } | null> {
  if (!YT_PROXY_URL || !YT_PROXY_SECRET) return null;

  try {
    const res = await fetch(`${YT_PROXY_URL}/captions`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${YT_PROXY_SECRET}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ videoId, lang: 'en' }),
      signal: AbortSignal.timeout(30_000),
    });

    if (!res.ok) return null;

    const data = await res.json() as { captions: unknown };
    return data.captions as { events: Array<{ tStartMs: number; dDurationMs: number; segs?: Array<{ utf8: string }> }> };
  } catch {
    return null;
  }
}

/**
 * Convert json3 caption events into a readable transcript with timestamps.
 */
function captionsToTranscript(
  captions: { events: Array<{ tStartMs: number; dDurationMs: number; segs?: Array<{ utf8: string }> }> },
): string {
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

/**
 * Use Haiku AI to pick the best timestamp per scene from highlight video captions.
 */
async function pickTimestamps(
  transcript: string,
  scenes: SceneInstruction[],
): Promise<PickTimestampsResult> {
  if (!OPENROUTER_API_KEY) return { selections: [] };

  const sceneDescriptions = scenes.map((s, i) =>
    `Scene ${i}: "${s.dialogue.slice(0, 200)}"`
  ).join('\n');

  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'X-Title': 'A47 Video Worker - Highlight Timestamp Picker',
      },
      body: JSON.stringify({
        model: HAIKU_MODEL,
        messages: [
          {
            role: 'system',
            content: 'You pick the best moments from a highlight video for a news video. Return JSON only.',
          },
          {
            role: 'user',
            content: `Pick the best timestamp from this highlight video for each scene.

HIGHLIGHT VIDEO TRANSCRIPT:
${transcript.slice(0, 8000)}

SCENES TO MATCH:
${sceneDescriptions}

Rules:
- Each scene MUST get a DIFFERENT timestamp (no reuse within 10 seconds of another)
- Pick moments that visually match the narration
- Prefer action moments over static/replay moments
- If no good match exists for a scene, set start_sec to -1 (skip)
- start_sec should be the beginning of the ${SNIPPET_DURATION_SEC}s window

Return JSON: { "selections": [{ "sceneIndex": 0, "start_sec": 45, "end_sec": 50, "reasoning": "Shows scoring play matching narration about points" }, ...] }`,
          },
        ],
        temperature: 0,
        max_tokens: 500,
        response_format: { type: 'json_object' },
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) return { selections: [] };

    const result = await response.json() as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const rawContent = result.choices?.[0]?.message?.content;
    if (!rawContent) return { selections: [] };

    const tokenUsage = result.usage
      ? { inputTokens: result.usage.prompt_tokens ?? 0, outputTokens: result.usage.completion_tokens ?? 0 }
      : undefined;

    const content = rawContent.replace(/^```(?:json)?\s*\n?/i, '').replace(/\n?```\s*$/i, '').trim();
    const parsed = JSON.parse(content) as { selections?: TimestampSelection[] };
    return { selections: parsed.selections || [], tokenUsage };
  } catch (err) {
    logger.warn({ error: (err as Error).message }, 'Highlight timestamp picker failed');
    return { selections: [] };
  }
}

/**
 * Download a specific section of a YouTube video via GCP proxy /download endpoint.
 */
async function downloadSection(
  videoId: string,
  startSec: number,
  durationSec: number,
  outputPath: string,
): Promise<boolean> {
  if (!YT_PROXY_URL || !YT_PROXY_SECRET) return false;

  try {
    const res = await fetch(`${YT_PROXY_URL}/download`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${YT_PROXY_SECRET}`,
        'Content-Type': 'application/json',
        'X-Request-ID': randomUUID().slice(0, 8),
      },
      body: JSON.stringify({ videoId, durationSec, startSec }),
      signal: AbortSignal.timeout(120_000),
    });

    if (!res.ok || !res.body) return false;

    const fileStream = createWriteStream(outputPath);
    await pipeline(Readable.fromWeb(res.body as ReadableStream<Uint8Array>), fileStream);

    const stats = await stat(outputPath);
    return stats.size >= 10_000;
  } catch {
    await unlink(outputPath).catch(() => {});
    return false;
  }
}

/**
 * Crop and normalize a clip to 720x1280 (reuses logic from clip-acquirer).
 */
async function normalizeSnippet(
  inputPath: string,
  outputPath: string,
): Promise<boolean> {
  const { execFile } = await import('node:child_process');
  return new Promise((resolve) => {
    execFile('ffmpeg', [
      '-i', inputPath,
      '-vf', 'crop=min(iw\\,ih*9/16):min(ih\\,iw*16/9),scale=720:1280:force_original_aspect_ratio=disable,setsar=1:1,fps=30',
      '-c:v', 'libx264', '-crf', '23', '-preset', 'fast',
      '-an',
      '-y', outputPath,
    ], { timeout: 60_000 }, (error) => {
      resolve(!error && existsSync(outputPath));
    });
  });
}

/**
 * Common filler words that should not contribute to match scoring.
 * These appear in many titles and carry no semantic weight for matching.
 */
const STOP_WORDS = new Set([
  'the', 'and', 'for', 'from', 'with', 'that', 'this', 'have', 'been',
  'will', 'about', 'after', 'before', 'over', 'into', 'their', 'more',
  'than', 'also', 'just', 'like', 'some', 'other', 'when', 'what',
  'which', 'they', 'each', 'were', 'does', 'here', 'there',
  // Sport-generic words (appear in every match title — low signal)
  'highlights', 'full', 'game', 'match', 'round', 'season', 'week',
]);

/**
 * Pick the best matching video from search results by title similarity.
 *
 * Uses weighted scoring:
 * - Proper nouns (capitalized words in original title) get 3x weight
 *   because team names, city names, and player names are the strongest signal.
 * - Common/stop words are excluded entirely.
 * - A minimum normalized score threshold prevents false positives
 *   (e.g. matching on just "euroleague" alone).
 */
function pickBestMatch(
  results: Array<{ videoId: string; title: string }>,
  newsTitle: string,
): { videoId: string; title: string } | null {
  if (results.length === 0) return null;

  // Extract words from original (pre-lowered) title to detect proper nouns
  const rawWords = newsTitle.split(/\s+/).filter(w => w.length > 2);
  const scorableWords: Array<{ word: string; weight: number }> = [];

  for (const raw of rawWords) {
    const lower = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!lower || lower.length < 3 || STOP_WORDS.has(lower)) continue;

    // Proper nouns (first letter uppercase) get 3x weight — team/city/player names
    const isProperNoun = raw[0] === raw[0].toUpperCase() && raw[0] !== raw[0].toLowerCase();
    scorableWords.push({ word: lower, weight: isProperNoun ? 3 : 1 });
  }

  if (scorableWords.length === 0) return results[0]; // Fallback if no scorable words

  const maxPossibleScore = scorableWords.reduce((sum, w) => sum + w.weight, 0);

  let bestResult: { videoId: string; title: string } | null = null;
  let bestScore = 0;

  for (const result of results) {
    const resultLower = result.title.toLowerCase();
    let score = 0;
    for (const { word, weight } of scorableWords) {
      if (resultLower.includes(word)) score += weight;
    }
    if (score > bestScore) {
      bestScore = score;
      bestResult = result;
    }
  }

  // Require at least 30% of max possible score to be a valid match.
  // This prevents matching on a single generic word like "euroleague".
  const normalizedScore = bestScore / maxPossibleScore;
  if (normalizedScore < 0.3 || bestScore < 3) {
    logger.info(
      { bestScore, maxPossibleScore, normalizedScore: normalizedScore.toFixed(2), bestTitle: bestResult?.title },
      'Highlight finder: best match below threshold — skipping',
    );
    return null;
  }

  return bestResult;
}

// ── Main Export ──────────────────────────────────────────────────────

/**
 * Find highlight video snippets for all scenes.
 *
 * 1. Build direct search query from article title
 * 2. Search YouTube for top 3 results
 * 3. Pick best match by title similarity
 * 4. Fetch auto-captions
 * 5. AI picks best timestamp per scene
 * 6. Download + normalize each section
 * 7. Return snippets ready for scoring
 */
export async function findHighlightSnippets(
  newsTitle: string,
  scenes: SceneInstruction[],
  workDir: string,
): Promise<HighlightFinderResult> {
  const startMs = Date.now();
  const emptyResult: HighlightFinderResult = {
    snippets: [],
    videoId: null,
    videoTitle: null,
    captionsAvailable: false,
    elapsedMs: 0,
  };

  // Step 1: Build search query
  const query = buildHighlightQuery(newsTitle);
  logger.info({ query, newsTitle }, 'Highlight finder: searching for match highlights');

  // Step 2: Search YouTube
  const searchResults = await searchProxy(query, 3);
  if (searchResults.length === 0) {
    logger.info({ query }, 'Highlight finder: no search results');
    return { ...emptyResult, elapsedMs: Date.now() - startMs };
  }

  // Step 3: Pick best match
  const bestMatch = pickBestMatch(searchResults, newsTitle);
  if (!bestMatch) return { ...emptyResult, elapsedMs: Date.now() - startMs };

  logger.info(
    { videoId: bestMatch.videoId, title: bestMatch.title, query },
    'Highlight finder: best match selected',
  );

  // Step 4: Fetch captions
  const captions = await fetchCaptions(bestMatch.videoId);
  if (!captions || !captions.events || captions.events.length === 0) {
    logger.info({ videoId: bestMatch.videoId }, 'Highlight finder: no captions available — skipping');
    return { ...emptyResult, videoId: bestMatch.videoId, videoTitle: bestMatch.title, captionsAvailable: false, elapsedMs: Date.now() - startMs };
  }

  const transcript = captionsToTranscript(captions);
  if (transcript.length < 50) {
    logger.info({ videoId: bestMatch.videoId }, 'Highlight finder: transcript too short — skipping');
    return { ...emptyResult, videoId: bestMatch.videoId, videoTitle: bestMatch.title, captionsAvailable: false, elapsedMs: Date.now() - startMs };
  }

  logger.info(
    { videoId: bestMatch.videoId, transcriptLength: transcript.length },
    'Highlight finder: captions fetched, picking timestamps',
  );

  // Step 5: AI picks timestamps
  const pickResult = await pickTimestamps(transcript, scenes);
  if (pickResult.selections.length === 0) {
    logger.warn({ videoId: bestMatch.videoId }, 'Highlight finder: AI returned no timestamp selections');
    return {
      ...emptyResult,
      videoId: bestMatch.videoId,
      videoTitle: bestMatch.title,
      captionsAvailable: true,
      timestampPickerTokens: pickResult.tokenUsage,
      elapsedMs: Date.now() - startMs,
    };
  }

  // Step 6: Download + normalize each section
  const snippets: HighlightSnippet[] = [];

  for (const sel of pickResult.selections) {
    if (sel.start_sec < 0) continue; // AI skipped this scene

    const uid = randomUUID().slice(0, 8);
    const rawPath = resolve(workDir, `highlight_raw_s${sel.sceneIndex}_${uid}.mp4`);
    const normPath = resolve(workDir, `highlight_norm_s${sel.sceneIndex}_${uid}.mp4`);

    logger.debug(
      { sceneIndex: sel.sceneIndex, startSec: sel.start_sec, endSec: sel.end_sec },
      'Highlight finder: downloading section',
    );

    const downloaded = await downloadSection(
      bestMatch.videoId,
      sel.start_sec,
      SNIPPET_DURATION_SEC,
      rawPath,
    );

    if (!downloaded) {
      logger.warn({ sceneIndex: sel.sceneIndex, videoId: bestMatch.videoId }, 'Highlight section download failed');
      continue;
    }

    // Normalize to 720x1280
    const normalized = await normalizeSnippet(rawPath, normPath);
    await unlink(rawPath).catch(() => {});

    if (!normalized) {
      logger.warn({ sceneIndex: sel.sceneIndex }, 'Highlight section normalization failed');
      continue;
    }

    // Extract thumbnail for scoring
    const thumbPath = await extractThumbnail(normPath, workDir, `highlight_s${sel.sceneIndex}`);

    snippets.push({
      videoId: bestMatch.videoId,
      videoTitle: bestMatch.title,
      startSec: sel.start_sec,
      endSec: sel.end_sec,
      localPath: normPath,
      thumbnailPath: thumbPath,
      sceneIndex: sel.sceneIndex,
      reasoning: sel.reasoning,
    });
  }

  logger.info(
    { videoId: bestMatch.videoId, snippetCount: snippets.length, totalScenes: scenes.length },
    'Highlight finder: complete',
  );

  return {
    snippets,
    videoId: bestMatch.videoId,
    videoTitle: bestMatch.title,
    captionsAvailable: true,
    timestampPickerTokens: pickResult.tokenUsage,
    elapsedMs: Date.now() - startMs,
  };
}
