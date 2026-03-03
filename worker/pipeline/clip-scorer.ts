/**
 * Clip Scorer Module
 *
 * Uses Claude Haiku vision to score candidate B-roll clips against scene dialogue.
 * Extracts thumbnails from video clips, sends to Haiku, returns scores + visual categories.
 * Falls back gracefully if scoring fails — returns first candidate.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { logger } from '../logger.js';
import type { SceneVisualBrief } from '../types.js';

const execFilePromise = promisify(execFile);

const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || '';
const HAIKU_MODEL = 'anthropic/claude-haiku-4.5';

// Visual categories for continuity tracking
export type VisualCategory =
  | 'aerial' | 'indoor' | 'outdoor' | 'close-up'
  | 'wide-shot' | 'graphic' | 'archival';

export interface ClipScore {
  index: number;
  score: number;         // 0.0 - 1.0
  category: VisualCategory;
  reasoning: string;     // 1-sentence explanation
}

export interface ScoringResult {
  scores: ClipScore[];
  selectedIndex: number;
  fallback: boolean;     // true if scoring failed and first clip was used
  tokenUsage?: { inputTokens: number; outputTokens: number };
}

/**
 * Score candidate clip thumbnails against scene dialogue using Claude Haiku vision.
 *
 * Sends all thumbnails in a single batched request to minimize cost.
 * Returns scores + visual categories for each candidate.
 *
 * Falls back gracefully: if scoring fails, returns index 0 with score 1.0.
 */
export async function scoreClips(
  thumbnailPaths: string[],
  sceneDialogue: string,
  usedCategories: VisualCategory[],  // categories of recent clips (for continuity)
  usedClipIds: Set<string>,          // IDs of clips used in previous scenes
  candidateIds: (string | null)[],   // YouTube/Pexels IDs per candidate
  visualBrief?: SceneVisualBrief,    // from orchestrator: improves scoring context
  candidateTitles?: (string | null)[], // clip titles for title-match relevance bonus
): Promise<ScoringResult> {
  if (thumbnailPaths.length === 0) {
    return { scores: [], selectedIndex: -1, fallback: true };
  }

  if (thumbnailPaths.length === 1) {
    // Only one candidate — skip scoring, assign default
    return {
      scores: [{ index: 0, score: 1.0, category: 'outdoor', reasoning: 'Single candidate' }],
      selectedIndex: 0,
      fallback: true,
    };
  }

  if (!OPENROUTER_API_KEY) {
    logger.warn('OPENROUTER_API_KEY not set — skipping clip scoring');
    return fallbackResult(thumbnailPaths.length);
  }

  try {
    // Build multimodal message with thumbnails as base64
    const imageContent: Array<{ type: string; text?: string; image_url?: { url: string } }> = [];
    for (let i = 0; i < thumbnailPaths.length; i++) {
      const imgBuffer = readFileSync(thumbnailPaths[i]);
      const base64 = imgBuffer.toString('base64');
      const titleLabel = candidateTitles?.[i] ? ` (title: "${candidateTitles[i]}")` : '';
      imageContent.push({ type: 'text', text: `Clip ${i + 1}${titleLabel}:` });
      imageContent.push({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64}` } });
    }

    const recentCategories = usedCategories.slice(-2).join(', ') || 'none';

    // Use orchestrator's primary_concept as scoring context when available (more precise than raw dialogue)
    const scoringContext = visualBrief?.primary_concept
      ? `The clip should show: ${visualBrief.primary_concept}. Emotional tone: ${visualBrief.emotional_tone}`
      : sceneDialogue.slice(0, 500);

    const forbiddenNote = visualBrief?.forbidden_subjects?.length
      ? `\nDo NOT score highly clips that show: ${visualBrief.forbidden_subjects.join(', ')}`
      : '';

    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'X-Title': 'A47 Video Worker - Clip Scorer',
      },
      body: JSON.stringify({
        model: HAIKU_MODEL,
        messages: [
          {
            role: 'system',
            content: 'You score B-roll video clips for relevance to the scene topic. Consider both visual content and clip titles. Return JSON only.',
          },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: `Score these ${thumbnailPaths.length} clip thumbnails for how well they match this scene. Clips with titles directly about the topic should score higher than generic stock footage:

"${scoringContext}"

Recent clip categories used (avoid repeating): ${recentCategories}${forbiddenNote}

For each clip, return:
- score: 0.0-1.0 (relevance to scene -- consider both visual content and title)
- category: one of [aerial, indoor, outdoor, close-up, wide-shot, graphic, archival]
- reasoning: 1 sentence describing what the clip shows

Return JSON: { "clips": [{ "score": 0.85, "category": "aerial", "reasoning": "Shows cityscape matching urban development topic" }] }`,
              },
              ...imageContent,
            ],
          },
        ],
        temperature: 0,
        max_tokens: 600,
        response_format: { type: 'json_object' },
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
      logger.warn({ status: response.status }, 'Clip scoring API failed — using fallback');
      return fallbackResult(thumbnailPaths.length);
    }

    const result = await response.json() as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const tokenUsage = {
      inputTokens: result.usage?.prompt_tokens ?? 0,
      outputTokens: result.usage?.completion_tokens ?? 0,
    };
    const rawContent = result.choices?.[0]?.message?.content;
    if (!rawContent) return fallbackResult(thumbnailPaths.length);

    // Strip markdown code fences if present (Haiku sometimes wraps JSON in ```json ... ```)
    const content = rawContent.replace(/^```(?:json)?\s*\n?/i, '').replace(/\n?```\s*$/i, '').trim();

    const parsed = JSON.parse(content) as {
      clips?: Array<{ score?: number; category?: string; reasoning?: string }>;
    };
    const clips = parsed.clips;
    if (!Array.isArray(clips) || clips.length === 0) return fallbackResult(thumbnailPaths.length);

    // Build scores with dedup + continuity penalties
    const scores: ClipScore[] = clips.map((clip, i: number) => {
      let score = Math.max(0, Math.min(1, clip.score ?? 0.5));
      const category = (clip.category || 'outdoor') as VisualCategory;

      // Dedup penalty: -0.15 if this clip ID was used in a previous scene
      const clipId = candidateIds[i];
      if (clipId && usedClipIds.has(clipId)) {
        score = Math.max(0, score - 0.15);
      }

      // Continuity penalty: -0.10 if same category as last clip (unless score > 0.90)
      if (score <= 0.90 && usedCategories.length > 0 && category === usedCategories[usedCategories.length - 1]) {
        score = Math.max(0, score - 0.10);
      }

      return {
        index: i,
        score,
        category,
        reasoning: clip.reasoning || '',
      };
    });

    // Title-match relevance bonus: boost clips whose title shares keywords with the scene
    if (candidateTitles && candidateTitles.some(Boolean)) {
      const contextText = sceneDialogue + ' ' + (visualBrief?.primary_concept || '') + ' ' + (visualBrief?.narrative_moment || '');
      const keywords = extractKeywords(contextText);
      for (const clipScore of scores) {
        const title = candidateTitles[clipScore.index];
        if (!title) continue;
        const titleWords = extractKeywords(title);
        let matchCount = 0;
        for (const tw of titleWords) {
          if (keywords.has(tw)) matchCount++;
        }
        if (matchCount > 0) {
          const bonus = matchCount >= 2 ? 0.15 : 0.10;
          clipScore.score = Math.min(1, clipScore.score + bonus);
          logger.info(
            { clipIndex: clipScore.index, matchCount, bonus, title: title.slice(0, 80) },
            'Title-match bonus applied',
          );
        }
      }
    }

    // Apply forbidden subjects score floor (score ≤ 0.1 if clip shows a forbidden subject)
    if (visualBrief?.forbidden_subjects?.length) {
      const forbidden = visualBrief.forbidden_subjects.map(s => s.toLowerCase());
      for (const clipScore of scores) {
        const reasoning = clipScore.reasoning?.toLowerCase() ?? '';
        if (forbidden.some(f => reasoning.includes(f))) {
          clipScore.score = Math.min(clipScore.score, 0.1);
        }
      }
    }

    // Select highest scoring clip
    scores.sort((a, b) => b.score - a.score);
    const selectedIndex = scores[0].index;

    logger.info(
      { scores: scores.map(s => ({ i: s.index, score: s.score.toFixed(2), cat: s.category })), selected: selectedIndex },
      'Clip scoring complete',
    );

    return { scores, selectedIndex, fallback: false, tokenUsage };
  } catch (err) {
    logger.warn({ error: (err as Error).message }, 'Clip scoring failed — using fallback');
    return fallbackResult(thumbnailPaths.length);
  }
}

function fallbackResult(count: number): ScoringResult {
  return {
    scores: Array.from({ length: count }, (_, i) => ({
      index: i,
      score: i === 0 ? 1.0 : 0.5,
      category: 'outdoor' as VisualCategory,
      reasoning: 'Fallback — scoring unavailable',
    })),
    selectedIndex: 0,
    fallback: true,
  };
}

/** Extract meaningful keywords from text for title matching (filters stop words, short words). */
function extractKeywords(text: string): Set<string> {
  const STOP_WORDS = new Set([
    'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for',
    'of', 'with', 'by', 'from', 'as', 'is', 'was', 'are', 'were', 'be',
    'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will',
    'would', 'could', 'should', 'may', 'might', 'must', 'shall', 'can',
    'this', 'that', 'these', 'those', 'it', 'its', 'he', 'she', 'they',
    'we', 'you', 'who', 'which', 'what', 'how', 'when', 'where', 'why',
    'not', 'no', 'nor', 'so', 'if', 'then', 'than', 'too', 'very',
    'just', 'about', 'also', 'more', 'most', 'some', 'any', 'all',
    'each', 'every', 'both', 'few', 'many', 'much', 'own', 'other',
    'into', 'over', 'after', 'before', 'between', 'under', 'again',
    'out', 'up', 'down', 'new', 'old', 'first', 'last', 'long',
    'video', 'clip', 'footage', 'watch', 'full', 'official', 'news',
    'stock', 'free', 'hd', 'uhd', 'royalty', 'signs', 'tips', 'top',
  ]);

  return new Set(
    text.toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(w => w.length >= 3 && !STOP_WORDS.has(w))
  );
}

/**
 * Extract a thumbnail frame at 2s from a video clip using FFmpeg.
 * Returns the path to the extracted JPEG, or null on failure.
 */
export async function extractThumbnail(
  videoPath: string,
  outputDir: string,
  label: string,
): Promise<string | null> {
  const thumbPath = resolve(outputDir, `thumb_${label}.jpg`);

  try {
    await execFilePromise('ffmpeg', [
      '-i', videoPath,
      '-ss', '2',
      '-vframes', '1',
      '-q:v', '3',
      '-y',
      thumbPath,
    ], { timeout: 10_000 });

    return thumbPath;
  } catch {
    return null;
  }
}
