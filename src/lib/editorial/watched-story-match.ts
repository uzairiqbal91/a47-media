/**
 * ENG-643 (U5, step 1) — is this watch-list story one the pack already carries, judged by MEANING?
 *
 * ── The case ──
 *
 * Fintech Futures' first morning, 2026-09-14: eight @premierleague posts about the Manchester derby
 * — "The moment that won the derby 🤩🩵", "Don't mind us, @erling 😂", "A rare Old Trafford
 * occurrence 😮" — and, in the same pack, The Guardian's "Manchester United 0-1 Manchester City:
 * Premier League – as it happened". Every one of the eight stayed "Breaking on your watch list".
 * `applySocialOrigin` matches by `sameStory`, which counts shared words; a social caption is five
 * words and an emoji and shares none with a headline. That match will keep missing stories the
 * press has already proven, and a proven story is the most valuable thing this feature can surface.
 *
 * ── One call, one question, beside the beat judge ──
 *
 * The beat judge (`watched-story-beat.ts`) is safe because it is one small call asking one question
 * with a list of numbers for an answer — its docblock names the ENG-601 revert as what happens when
 * a call gets a second job. So this is a SIBLING with the same contract, not a second clause on the
 * first: the posts (with their accounts — "the moment that won the derby" is ambiguous without
 * @premierleague beside it) and the pack's headlines, and the answer is `{"same": {"1": "c12"}}`.
 * Run alongside the beat judge; only an ON-BEAT post's match counts.
 *
 * ── ⚠ It fails OPEN, and open here means "matched nothing" ──
 *
 * A judge that times out, errors or answers unusably matches nothing, and the morning is exactly
 * the morning before this shipped. A wrong match is worse than a missed one: it hands a candidate
 * the cluster's "N watched accounts had this first" line and a head-start credit for a story it is
 * not. So the answer is validated hard — an id not in the pack is ignored, a candidate two posts
 * claim goes to the first, a post that names two candidates keeps the first — and nothing is
 * inferred from an empty answer.
 */
import { callOpenRouter } from '@/lib/ai/openrouter'
import { SMALL_JOB_MODEL } from '@/lib/ai/text-models'
import { wrapUserContent } from '@/lib/ai/prompt-safety'

import type { MorningCandidate } from './morning-pack'
import type { UnreportedStory } from './social-origin'

/** Same allowance as the beat judge: a list of pairs is a small job, and it runs beside it. */
export const STORY_MATCH_TIMEOUT_MS = 20_000
/** Enough for a map of a few dozen pairs and nothing else. */
export const STORY_MATCH_MAX_TOKENS = 600
/** Beyond this the pack block would crowd the question; the read caps candidates at 80 anyway. */
export const STORY_MATCH_MAX_CANDIDATES = 80
/** Same shape guard as the beat judge — an order of magnitude more stories means something upstream broke. */
export const STORY_MATCH_MAX_STORIES = 120
/** Headlines only: ~80 × ~110 chars. Explicit, because `wrapUserContent` truncates at 10,000 by default. */
const PACK_BLOCK_MAX_CHARS = 16_000

const SYSTEM_PROMPT = [
  'You decide whether a social post and a news headline are about the SAME EVENT.',
  '',
  'You are given numbered POSTS from accounts a newsroom watches, and a list of HEADLINES in',
  'today\'s news pack, each with an id like c12. For each post that reports the same event as a',
  'headline, return the headline\'s id.',
  '',
  'SAME EVENT means the same thing happened to the same people at the same time: a match report',
  'and a fan\'s "the moment that won the derby" from the winning club\'s account are the same event;',
  'a funding round and a profile of the same company are not. The post may share no word with the',
  'headline — judge the event, never the vocabulary. The account that posted is a clue: a club',
  'posts about its own match, a publisher about its own scoop.',
  '',
  'WHEN IN DOUBT, LEAVE IT OUT. A post wrongly matched credits the wrong story to the wrong people;',
  'a post left unmatched is simply shown as unreported, which is true.',
  '',
  'Reply with a single JSON object and nothing else: {"same": {"1": "c12", "4": "c3"}}',
  'Keys are post numbers you were given; values are headline ids you were given. Omit a post that',
  'matches nothing. If nothing matches, reply {"same": {}}.',
].join('\n')

export interface StoryMatchResult {
  /** Post index → candidate id, for every post the judge matched and the pack admits. */
  matched: Map<number, string>
  /** True when the judge did not run or did not answer, so nothing was matched. */
  failedOpen: boolean
}

const NO_MATCH: StoryMatchResult = { matched: new Map(), failedOpen: true }

/**
 * Parse `{"same": {"1": "c12"}}` into post index → candidate id.
 *
 * Null when the answer is unusable (not JSON, no `same` object). An EMPTY map is a real answer —
 * "nothing here is the same story" — and is returned as such, unlike the beat judge's empty list,
 * because here the safe reading of silence and of "none" is the same: match nothing.
 */
export function parseSameStory(
  raw: string,
  storyCount: number,
  candidateIds: ReadonlySet<string>,
): Map<number, string> | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''))
  } catch {
    return null
  }
  const same = (parsed as { same?: unknown })?.same
  if (!same || typeof same !== 'object' || Array.isArray(same)) return null

  const matched = new Map<number, string>()
  const claimed = new Set<string>()
  // JSON object keys that look like integers come back in ascending order whatever the judge
  // wrote, so "first wins" is the lower post number — the higher-ranked story, since the list is
  // ordered by agreement.
  for (const [key, value] of Object.entries(same as Record<string, unknown>)) {
    const n = Number(key)
    if (!Number.isInteger(n) || n < 1 || n > storyCount) continue
    const id = typeof value === 'string' ? value.trim() : ''
    if (!candidateIds.has(id) || claimed.has(id) || matched.has(n - 1)) continue
    matched.set(n - 1, id)
    claimed.add(id)
  }
  return matched
}

/**
 * Which of these stories is the same event as a pack candidate.
 *
 * `stories` are the watch-list stories the word match left unreported; `candidates` the feed
 * articles in today's pack. Pure over its inputs apart from the one model call.
 */
export async function matchStoriesToPack(
  stories: readonly UnreportedStory[],
  candidates: readonly MorningCandidate[],
  deps?: { call?: typeof callOpenRouter },
): Promise<StoryMatchResult> {
  const call = deps?.call ?? callOpenRouter

  if (stories.length === 0 || candidates.length === 0) return { matched: new Map(), failedOpen: false }
  if (stories.length > STORY_MATCH_MAX_STORIES) {
    console.warn('[watched-story-match] skipped — too many stories', { count: stories.length })
    return NO_MATCH
  }

  const pack = candidates.slice(0, STORY_MATCH_MAX_CANDIDATES)
  const numbered = stories
    .map((story, index) => `${index + 1}. ${story.firstBy}: ${story.title.slice(0, 300)}`)
    .join('\n')
  const headlines = pack
    .map((candidate) => `[${candidate.id}] ${candidate.title.slice(0, 200)} — ${candidate.publisher}`)
    .join('\n')

  const userPrompt = [
    `## Posts (${stories.length})`,
    wrapUserContent('posts', numbered),
    '',
    `## Headlines in the pack (${pack.length})`,
    // Feed titles are third-party text like the captions; wrapped, with a cap sized for headlines.
    wrapUserContent('pack', headlines, PACK_BLOCK_MAX_CHARS),
  ].join('\n')

  let raw: string
  try {
    raw = await call(SYSTEM_PROMPT, userPrompt, {
      model: SMALL_JOB_MODEL,
      temperature: 0,
      maxTokens: STORY_MATCH_MAX_TOKENS,
      timeout: STORY_MATCH_TIMEOUT_MS,
      // ONE attempt in total — `maxRetries` counts attempts (0 used to send nothing; see the beat judge).
      maxRetries: 1,
      responseFormat: { type: 'json_object' },
      tag: 'editorial.story-match',
    })
  } catch (error) {
    console.warn('[watched-story-match] judge failed — matching nothing', {
      error: error instanceof Error ? error.message : String(error),
    })
    return NO_MATCH
  }

  const matched = parseSameStory(raw, stories.length, new Set(pack.map((candidate) => candidate.id)))
  if (!matched) {
    console.warn('[watched-story-match] unusable answer — matching nothing')
    return NO_MATCH
  }
  return { matched, failedOpen: false }
}
