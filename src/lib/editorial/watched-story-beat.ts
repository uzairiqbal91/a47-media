/**
 * ENG-599 (ENG-594 U5, the deferred half) — is this watch-list story on the client's beat?
 *
 * MEASURED on THR's real leads, 2026-09-11: 4 of 17 distinct stories were off-beat — Dolly Parton's
 * cancer, Jennifer Lawrence joining Instagram, a red-carpet crying photo, a Harry Styles tour —
 * against a watch list of three FILM TRADE accounts and a film/TV beat. That is the tightest
 * possible case and it still carries 24% noise. A broader watch list carries much more.
 *
 * ── ⛔ NO KEYWORD PRE-FILTER. It was measured and it guts the card ──
 *
 * The ticket proposes "a keyword/embedding pass against the beat before the model sees anything".
 * Tested against 334 real posts and A47's live beat, a token-overlap pre-filter keeps 39% at one
 * shared word and 8% at two — and what it drops includes *"Wizz Air is set to return to both Dubai
 * and Abu Dhabi"* against a beat of "UAE expat life · daily logistics", because the caption says
 * Dubai and the beat says UAE.
 *
 * A beat is a set of topic LABELS; a caption is a specific INSTANCE of one. Lexical overlap cannot
 * cross that gap, and widening the word list to city names then admits every restaurant opening.
 * The batch is already small enough without it — see below.
 *
 * ── Why this is a separate call, and why that is safe here ──
 *
 * ENG-606 exists because these stories must never reach the editorial model: as candidates they
 * met gate G2, which refused every one. Adding them back to that call re-opens the failure, and
 * adding a rule to it caused four unparseable answers and a revert.
 *
 * This is a different shape. One small call, one question — which of these are on this beat — no
 * gates, no picking, no scores, and an answer that is a list of numbers. On {@link SMALL_JOB_MODEL},
 * chosen because it was measured to do NO silent thinking, which is the exact failure that made the
 * big call truncate.
 *
 * ── ⚠ It fails OPEN ──
 *
 * A judge that times out, errors or answers unparseably keeps EVERYTHING. Dropping a client's
 * stories because our classifier broke would be the same lie the rest of this epic exists to
 * prevent: silence that is really an outage. The count reported alongside is what makes the
 * difference visible — "your accounts were busy, just about other things".
 */
import { callOpenRouter } from '@/lib/ai/openrouter'
import { SMALL_JOB_MODEL } from '@/lib/ai/text-models'
import { wrapUserContent } from '@/lib/ai/prompt-safety'

import type { UnreportedStory } from './social-origin'

/**
 * How long the judge gets.
 *
 * Bounded tightly because it runs INSIDE the pack's own allowance, after a watched-account step
 * that may already have taken 85 s. A classification over a few dozen short captions returning a
 * list of numbers is a small job; if it cannot answer in this, keeping everything is the right
 * outcome and costs the client nothing.
 */
export const BEAT_FILTER_TIMEOUT_MS = 20_000

/** Enough for a list of indices and nothing else. The answer is numbers. */
export const BEAT_FILTER_MAX_TOKENS = 600

/**
 * Above this many stories the judge is skipped and everything is kept.
 *
 * Not a cost guard — a shape guard. The measured morning is 16–36 stories; an order of magnitude
 * more means something upstream is wrong (a de-duplication failure, a runaway watch list), and
 * feeding that to a classifier turns one broken morning into one broken AND expensive morning.
 */
export const BEAT_FILTER_MAX_STORIES = 120

const SYSTEM_PROMPT = [
  'You decide whether a social post belongs to a newsroom\'s beat.',
  '',
  'You are given a BEAT and a numbered list of POSTS. Return the numbers of the posts that belong',
  'to that beat.',
  '',
  'ON BEAT means the post is about the SUBJECT this newsroom covers. A post can be on beat without',
  'sharing any word with the beat description — "Wizz Air returns to Dubai" is on a beat of "UAE',
  'daily logistics". Judge the subject, never the vocabulary.',
  '',
  'OFF BEAT is a post about something this newsroom does not cover: a celebrity\'s private life on a',
  'business beat, a music tour on a film beat, a sports result on a fintech beat.',
  '',
  'WHEN IN DOUBT, KEEP IT. A story wrongly dropped is invisible to the client and they will never',
  'know it existed. A story wrongly kept costs them one line they can ignore.',
  '',
  'Reply with a single JSON object and nothing else: {"on_beat": [1, 4, 5]}',
  'Every number must be one you were given. Return every number if they all belong.',
].join('\n')

export interface BeatFilterResult {
  kept: UnreportedStory[]
  /** How many were dropped as off-beat. The card says this rather than hiding it. */
  droppedCount: number
  /** True when the judge did not run or did not answer, so nothing was dropped. */
  failedOpen: boolean
}

/** Parse `{"on_beat":[…]}` into the set of indices to keep. Null when the answer is unusable. */
export function parseOnBeat(raw: string, count: number): Set<number> | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''))
  } catch {
    return null
  }
  const list = (parsed as { on_beat?: unknown })?.on_beat
  if (!Array.isArray(list)) return null

  const keep = new Set<number>()
  for (const entry of list) {
    // 1-based in the prompt, because a numbered list a human can read is what the model is shown.
    const n = typeof entry === 'number' ? entry : Number(entry)
    if (!Number.isInteger(n) || n < 1 || n > count) continue
    keep.add(n - 1)
  }
  // An empty answer is NOT "drop everything". A model that returns [] on a list of real stories has
  // failed to answer, and acting on it would empty a client's section on a silent fault.
  return keep.size > 0 ? keep : null
}

export async function filterStoriesToBeat(
  stories: readonly UnreportedStory[],
  beat: string | null,
  deps?: { call?: typeof callOpenRouter },
): Promise<BeatFilterResult> {
  const call = deps?.call ?? callOpenRouter

  // No beat means no question to ask. A workspace whose lens has not been built yet must not have
  // its watch list silently emptied against a beat of ''.
  if (!beat?.trim() || stories.length === 0) {
    return { kept: [...stories], droppedCount: 0, failedOpen: false }
  }
  if (stories.length > BEAT_FILTER_MAX_STORIES) {
    console.warn('[watched-story-beat] skipped — too many stories', { count: stories.length })
    return { kept: [...stories], droppedCount: 0, failedOpen: true }
  }

  const numbered = stories
    .map((story, index) => `${index + 1}. ${story.title.slice(0, 300)}`)
    .join('\n')

  const userPrompt = [
    '## The beat',
    wrapUserContent('beat', beat.trim()),
    '',
    `## Posts (${stories.length})`,
    wrapUserContent('posts', numbered),
  ].join('\n')

  let raw: string
  try {
    raw = await call(SYSTEM_PROMPT, userPrompt, {
      model: SMALL_JOB_MODEL,
      temperature: 0,
      maxTokens: BEAT_FILTER_MAX_TOKENS,
      timeout: BEAT_FILTER_TIMEOUT_MS,
      /**
       * ⚠ ONE, not zero. `maxRetries` is a TOTAL ATTEMPT COUNT here, not a count of retries:
       * `callOpenRouterBase` loops `for (attempt = 0; attempt < maxRetries; attempt++)`, so 0
       * never called the model at all (since ENG-892 the client clamps a value below 1 to one
       * attempt, with a warning — but say what you mean: 1).
       *
       * Shipped as 0 and caught on the first production run — `Failed API after 0 attempts` — by
       * the fail-open path, which kept all 16 stories rather than emptying the section. The safety
       * property did its job on its author.
       *
       * One attempt is still the intent: a retry doubles the wall clock inside a budget already
       * spent, and keeping everything is a correct outcome.
       */
      maxRetries: 1,
      responseFormat: { type: 'json_object' },
      tag: 'editorial.beat-filter',
    })
  } catch (error) {
    console.warn('[watched-story-beat] judge failed — keeping everything', {
      error: error instanceof Error ? error.message : String(error),
    })
    return { kept: [...stories], droppedCount: 0, failedOpen: true }
  }

  const keep = parseOnBeat(raw, stories.length)
  if (!keep) {
    console.warn('[watched-story-beat] unusable answer — keeping everything')
    return { kept: [...stories], droppedCount: 0, failedOpen: true }
  }

  const kept = stories.filter((_, index) => keep.has(index))
  return { kept, droppedCount: stories.length - kept.length, failedOpen: false }
}
