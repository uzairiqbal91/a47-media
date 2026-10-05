import { callOpenRouter } from '@/lib/ai/openrouter'
import { SMALL_JOB_MODEL } from '@/lib/ai/text-models'
import { wrapUserContent } from '@/lib/ai/prompt-safety'

import type { UnreportedStory } from './social-origin'

/**
 * ENG-1025 — "is this news?", asked once per morning over the watch list's stories.
 *
 * A watched account posts sales, giveaways, ads and mood posts as often as it posts news, and once
 * the watch list LEADS the morning every one of those would be searched for two outlets and could
 * reach the card. This screen drops them before ranking. Same shape as `watched-story-beat.ts`: one
 * small-model call, numbered list in, numbers out.
 *
 * It FAILS OPEN — a failed or unusable answer keeps everything — because what follows it is the
 * stricter gate: a promo nobody reported cannot find two reputable outlets and never becomes a
 * candidate. A screen that failed closed would empty the morning on a vendor blip.
 */

export const NEWS_SCREEN_TIMEOUT_MS = 20_000
export const NEWS_SCREEN_MAX_TOKENS = 600
export const NEWS_SCREEN_MAX_STORIES = 120

const SYSTEM_PROMPT = [
  'You decide whether a social media post is about NEWS.',
  '',
  'NEWS is a real event, change, decision, result or announcement that happened or was made public:',
  'a new rule, a price change, an opening or closure, a launch, a deal, an appointment, an incident,',
  'a match result, a weather warning, an official statement.',
  '',
  'NOT NEWS: a sale, discount or promo code; a giveaway or competition; an advert or sponsored',
  'post; a product plug; a mood, quote, meme or motivational post; a "good morning"; a throwback;',
  'a lifestyle photo with no event behind it; an invitation to follow, like or comment.',
  '',
  'Judge what the post REPORTS, not how it is written: a news outlet\'s promo for its own app is not',
  'news; a brand announcing a store closure is.',
  '',
  'Reply with a single JSON object and nothing else: {"news": [1, 4, 5]}',
  'Every number must be one you were given. Return [] only if none of them is news.',
].join('\n')

export interface NewsScreenResult {
  kept: UnreportedStory[]
  droppedCount: number
  failedOpen: boolean
}

/** The 0-based indices the model called news, or null when the answer is unusable. */
export function parseNewsIndices(raw: string, count: number): Set<number> | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''))
  } catch {
    return null
  }
  const list = (parsed as { news?: unknown })?.news
  if (!Array.isArray(list)) return null
  const keep = new Set<number>()
  for (const entry of list) {
    const n = typeof entry === 'number' ? entry : Number(entry)
    if (Number.isInteger(n) && n >= 1 && n <= count) keep.add(n - 1)
  }
  return keep
}

export async function screenWatchListForNews(
  stories: readonly UnreportedStory[],
  deps?: { call?: typeof callOpenRouter },
): Promise<NewsScreenResult> {
  const call = deps?.call ?? callOpenRouter
  if (stories.length === 0) return { kept: [], droppedCount: 0, failedOpen: false }
  if (stories.length > NEWS_SCREEN_MAX_STORIES) {
    console.warn('[watch-list-news-screen] skipped — too many stories', { count: stories.length })
    return { kept: [...stories], droppedCount: 0, failedOpen: true }
  }

  const numbered = stories.map((story, index) => `${index + 1}. ${story.title.slice(0, 300)}`).join('\n')
  let raw: string
  try {
    raw = await call(SYSTEM_PROMPT, `## Posts (${stories.length})\n${wrapUserContent('posts', numbered)}`, {
      model: SMALL_JOB_MODEL,
      temperature: 0,
      maxTokens: NEWS_SCREEN_MAX_TOKENS,
      timeout: NEWS_SCREEN_TIMEOUT_MS,
      // A TOTAL attempt count (see watched-story-beat.ts): one attempt, keep everything on failure.
      maxRetries: 1,
      responseFormat: { type: 'json_object' },
      tag: 'editorial.news-screen',
    })
  } catch (error) {
    console.warn('[watch-list-news-screen] judge failed — keeping everything', {
      error: error instanceof Error ? error.message : String(error),
    })
    return { kept: [...stories], droppedCount: 0, failedOpen: true }
  }

  const keep = parseNewsIndices(raw, stories.length)
  if (!keep) {
    console.warn('[watch-list-news-screen] unusable answer — keeping everything')
    return { kept: [...stories], droppedCount: 0, failedOpen: true }
  }
  const kept = stories.filter((_, index) => keep.has(index))
  return { kept, droppedCount: stories.length - kept.length, failedOpen: false }
}
