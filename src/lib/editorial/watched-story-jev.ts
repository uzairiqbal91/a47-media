/**
 * ENG-796 — the beat judge and the story-match judge, asked of Jev, in SHADOW.
 *
 * ── What "shadow" means here ──
 *
 * The OpenRouter judges in `watched-story-beat.ts` and `watched-story-match.ts` still decide the
 * card. These twins ask Jev the same two questions about the same stories, beside them, and the
 * run records both answers side by side in `editorial_routine_runs.summary.jev_shadow`. Nothing a
 * client sees changes. After a week the disagreements are read, a threshold is chosen on real
 * mornings, and either Jev takes over the decision or this file is deleted. Neither outcome is
 * assumed by anything below.
 *
 * ── Why these two ──
 *
 * They are the smallest judgment-shaped calls in the repo and the ones whose docblocks record the
 * failure this vendor exists to remove: a JSON answer that is fenced, cut off, or `[]` — which
 * `parseOnBeat` cannot tell apart from "nothing is on beat" and so treats as an outage. Jev's
 * answer is a probability per post, so "none" and "did not answer" are different values by
 * construction, and there is no parse.
 *
 * ── The questions, as Jev's docs say to write them ──
 *
 * One narrow question per post, each pointing at its own row of the state by backticked path, with
 * the ON/OFF definitions in the criteria rather than in a shared preamble (the model reads
 * literally; the criteria are the instruction's other half). The beat twin is a `noul` per post —
 * yes/no, absolute. The match twin is a `choice` per post over the pack's headline ids plus `none` —
 * relative, and `none` is a real option so a post with no counterpart has somewhere to land.
 * Headline ids are the labels and the headline TEXT lives in the state, which is the "line ids as
 * options" shape from the docs' semantic-find cookbook; it keeps each question a few hundred
 * tokens instead of repeating eighty headlines per post.
 *
 * ── ⚠ Nothing here is a threshold anyone acts on ──
 *
 * `agree` counts at the plain midpoint (noul ≥ 0.5 = on beat; the choice's argmax = the match)
 * so the week's report has one fixed reading. The OpenRouter judges' "when in doubt keep it" and
 * "when in doubt leave it out" biases are exactly what the week is meant to measure a threshold
 * for. When Jev decides, it will decide at a number this report justified, not at 0.5.
 */
import { askSystemOne, type SystemOneQuestion } from '@/lib/ai/typesafe'

import type { MorningCandidate } from './morning-pack'
import type { UnreportedStory } from './social-origin'
import type { BeatFilterResult } from './watched-story-beat'
import { BEAT_FILTER_MAX_STORIES } from './watched-story-beat'
import type { StoryMatchResult } from './watched-story-match'
import { STORY_MATCH_MAX_CANDIDATES, STORY_MATCH_MAX_STORIES } from './watched-story-match'

/**
 * Each twin's own allowance. The shadow runs inside the pack's `Promise.all` beside two 20 s
 * judges, so anything under that adds no time to the morning; a twin still waiting past this is
 * reported as `timeout` and the pack moves on without it. (The claim-check shadow measured Jev at
 * p50 1.3 s / max 2.3 s on ~9k input tokens; this is ~4× that worst case.)
 */
export const JEV_SHADOW_DEADLINE_MS = 10_000

/** Same slice the OpenRouter judges send, so the two answers are about the same text. */
const POST_MAX_CHARS = 300
const HEADLINE_MAX_CHARS = 200
/** A title in the report is for a human reading a disagreement, not the full caption. */
const REPORT_TITLE_CHARS = 120
/** Bound on the disagreement lists, so a bad morning cannot bloat the run row. */
const REPORT_MAX_DISAGREEMENTS = 25

export const JEV_BEAT_TAG = 'editorial.beat-filter.jev'
export const JEV_MATCH_TAG = 'editorial.story-match.jev'

/** Labels the match twin reserves; a candidate id that collides is a bug upstream, not a match. */
export const NO_MATCH_LABEL = 'none'

export type JevTwinStatus = 'answered' | 'no_key' | 'error' | 'timeout' | 'skipped' | 'nothing_to_ask'

interface JevTwinBase {
  status: JevTwinStatus
  durationMs?: number
  inputTokens?: number
  error?: string
}

export interface JevBeatTwin extends JevTwinBase {
  /** P(on beat) per story, in input order. Present only when `answered`. */
  onBeat?: number[]
}

export interface JevMatchTwin extends JevTwinBase {
  /** Per story, in input order: the argmax label (a candidate id or `none`), its probability, and the choice's confidence. */
  matches?: Array<{ choice: string; p: number; confidence: number }>
}

/** What the run row keeps. Small on purpose: counts, and the disagreements a person will read. */
export interface JevShadowReport {
  /** ISO time the shadow finished, so a week of rows can be ordered without joining the run. */
  at: string
  beat: {
    status: JevTwinStatus
    stories: number
    /** True when the OpenRouter judge failed open, so its "answer" was not one and nothing is compared. */
    openrouterFailedOpen: boolean
    agree?: number
    disagree?: Array<{ i: number; title: string; openrouter: 'kept' | 'dropped'; jev: number }>
    durationMs?: number
    inputTokens?: number
    error?: string
  }
  match: {
    status: JevTwinStatus
    stories: number
    candidates: number
    openrouterFailedOpen: boolean
    agree?: number
    disagree?: Array<{ i: number; title: string; openrouter: string | null; jev: string; p: number; confidence: number }>
    durationMs?: number
    inputTokens?: number
    error?: string
  }
}

/** Test seam, the same shape as the OpenRouter judges' `deps.call`. */
export interface JevDeps {
  ask?: typeof askSystemOne
  /** Per-twin timeout; defaults to {@link JEV_SHADOW_DEADLINE_MS}. */
  timeoutMs?: number
}

function hasKey(): boolean {
  return Boolean(process.env.TYPESAFE_API_KEY?.trim())
}

/**
 * One twin's call, with every way it can fail turned into a status. `askSystemOne` throws on a
 * missing key, a timeout, a non-2xx and a malformed body; none of those may reach the pack.
 */
async function askTwin<T extends object>(
  deps: JevDeps | undefined,
  request: { state: Record<string, unknown>; questions: Record<string, SystemOneQuestion>; tag: string },
  read: (result: Awaited<ReturnType<typeof askSystemOne>>) => T,
): Promise<JevTwinBase | (JevTwinBase & T)> {
  if (!deps?.ask && !hasKey()) return { status: 'no_key' }
  const ask = deps?.ask ?? askSystemOne
  try {
    const result = await ask({ ...request, timeoutMs: deps?.timeoutMs ?? JEV_SHADOW_DEADLINE_MS })
    return {
      status: 'answered',
      durationMs: Math.round(result.durationMs),
      inputTokens: result.inputTokens,
      ...read(result),
    }
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError'
    return {
      status: timedOut ? 'timeout' : 'error',
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

function postsState(stories: readonly UnreportedStory[]): Array<{ account: string; text: string }> {
  return stories.map((story) => ({ account: story.firstBy, text: story.title.slice(0, POST_MAX_CHARS) }))
}

/** Is `posts[i]` on the beat? One `noul` per post over `{ beat, posts }`. */
export async function jevBeatTwin(
  stories: readonly UnreportedStory[],
  beat: string | null,
  deps?: JevDeps,
): Promise<JevBeatTwin> {
  if (!beat?.trim() || stories.length === 0) return { status: 'nothing_to_ask' }
  if (stories.length > BEAT_FILTER_MAX_STORIES) return { status: 'skipped', error: `too many stories: ${stories.length}` }

  const questions: Record<string, SystemOneQuestion> = Object.fromEntries(stories.map((_, i) => [
    `post_${i}`,
    {
      type: 'noul',
      instructions: `Is \`posts[${i}].text\` about the subject described in \`beat\`?`,
      criteria: {
        true: 'The post is about the subject this newsroom covers. It can be about that subject without sharing any word with the beat description: a post about an airline returning to Dubai is about a beat of "UAE daily logistics".',
        false: 'The post is about something this newsroom does not cover: a celebrity\'s private life on a business beat, a music tour on a film beat, a sports result on a fintech beat.',
      },
    },
  ]))

  return askTwin(deps, {
    state: { beat: beat.trim(), posts: postsState(stories) },
    questions,
    tag: JEV_BEAT_TAG,
  }, (result) => ({
    onBeat: stories.map((_, i) => result.noul(`post_${i}`)),
  }))
}

/**
 * Which headline reports the same event as `posts[i]`? One `choice` per post over the pack's
 * candidate ids plus `none`, over `{ posts, headlines }`.
 */
export async function jevMatchTwin(
  stories: readonly UnreportedStory[],
  candidates: readonly MorningCandidate[],
  deps?: JevDeps,
): Promise<JevMatchTwin> {
  if (stories.length === 0 || candidates.length === 0) return { status: 'nothing_to_ask' }
  if (stories.length > STORY_MATCH_MAX_STORIES) return { status: 'skipped', error: `too many stories: ${stories.length}` }

  const pack = candidates.slice(0, STORY_MATCH_MAX_CANDIDATES).filter((candidate) => candidate.id !== NO_MATCH_LABEL)
  const labels: Record<string, string | null> = Object.fromEntries(pack.map((candidate) => [candidate.id, null]))
  labels[NO_MATCH_LABEL] = 'No headline in `headlines` reports the same event as this post.'

  const questions: Record<string, SystemOneQuestion> = Object.fromEntries(stories.map((_, i) => [
    `post_${i}`,
    {
      type: 'choice',
      instructions: {
        question: `Which entry in \`headlines\` reports the SAME EVENT as \`posts[${i}].text\`, which was posted by \`posts[${i}].account\`? Answer with that entry's id, or \`none\`.`,
        same_event: 'The same thing happened to the same people at the same time. A match report and a fan\'s "the moment that won the derby" from the winning club\'s account are the same event; a funding round and a profile of the same company are not. The post may share no word with the headline. The account that posted is a clue: a club posts about its own match, a publisher about its own scoop.',
      },
      criteria: labels,
    },
  ]))

  return askTwin(deps, {
    state: {
      posts: postsState(stories),
      headlines: pack.map((candidate) => ({
        id: candidate.id,
        title: candidate.title.slice(0, HEADLINE_MAX_CHARS),
        publisher: candidate.publisher,
      })),
    },
    questions,
    tag: JEV_MATCH_TAG,
  }, (result) => ({
    matches: stories.map((_, i) => {
      const answer = result.choice(`post_${i}`)
      return { choice: answer.choice, p: answer.probabilities[answer.choice] ?? 0, confidence: answer.confidence }
    }),
  }))
}

/**
 * Both twins, bounded by one deadline, never throwing. The pack calls this beside its two judges
 * and attaches the report afterwards; a shadow that is not configured costs one `if`.
 */
export async function runJevShadow(input: {
  stories: readonly UnreportedStory[]
  beat: string | null
  candidates: readonly MorningCandidate[]
  deps?: JevDeps
}): Promise<{ beat: JevBeatTwin; match: JevMatchTwin }> {
  const [beat, match] = await Promise.all([
    jevBeatTwin(input.stories, input.beat, input.deps),
    jevMatchTwin(input.stories, input.candidates, input.deps),
  ])
  return { beat, match }
}

/**
 * The two answers, side by side, as the run row keeps them.
 *
 * `openrouter` is what decided the card. Agreement is counted only when the OpenRouter judge
 * actually answered — a judge that failed open kept everything or matched nothing, and agreeing
 * with a non-answer would flatter both.
 */
export function buildJevShadowReport(input: {
  stories: readonly UnreportedStory[]
  candidates: readonly MorningCandidate[]
  openrouterBeat: BeatFilterResult
  openrouterMatch: StoryMatchResult
  jev: { beat: JevBeatTwin; match: JevMatchTwin }
  now?: Date
}): JevShadowReport {
  const { stories, openrouterBeat, openrouterMatch, jev } = input
  const title = (story: UnreportedStory): string => story.title.slice(0, REPORT_TITLE_CHARS)

  const beat: JevShadowReport['beat'] = {
    status: jev.beat.status,
    stories: stories.length,
    openrouterFailedOpen: openrouterBeat.failedOpen,
    ...(jev.beat.durationMs !== undefined && { durationMs: jev.beat.durationMs }),
    ...(jev.beat.inputTokens !== undefined && { inputTokens: jev.beat.inputTokens }),
    ...(jev.beat.error && { error: jev.beat.error }),
  }
  if (jev.beat.status === 'answered' && jev.beat.onBeat && !openrouterBeat.failedOpen) {
    const kept = new Set(openrouterBeat.kept)
    let agree = 0
    const disagree: NonNullable<JevShadowReport['beat']['disagree']> = []
    stories.forEach((story, i) => {
      const p = jev.beat.onBeat![i]
      const openrouterKept = kept.has(story)
      if (openrouterKept === p >= 0.5) agree += 1
      else if (disagree.length < REPORT_MAX_DISAGREEMENTS) {
        disagree.push({ i, title: title(story), openrouter: openrouterKept ? 'kept' : 'dropped', jev: Number(p.toFixed(3)) })
      }
    })
    beat.agree = agree
    beat.disagree = disagree
  }

  const match: JevShadowReport['match'] = {
    status: jev.match.status,
    stories: stories.length,
    candidates: Math.min(input.candidates.length, STORY_MATCH_MAX_CANDIDATES),
    openrouterFailedOpen: openrouterMatch.failedOpen,
    ...(jev.match.durationMs !== undefined && { durationMs: jev.match.durationMs }),
    ...(jev.match.inputTokens !== undefined && { inputTokens: jev.match.inputTokens }),
    ...(jev.match.error && { error: jev.match.error }),
  }
  if (jev.match.status === 'answered' && jev.match.matches && !openrouterMatch.failedOpen) {
    let agree = 0
    const disagree: NonNullable<JevShadowReport['match']['disagree']> = []
    stories.forEach((story, i) => {
      const answer = jev.match.matches![i]
      const openrouter = openrouterMatch.matched.get(i) ?? null
      const jevId = answer.choice === NO_MATCH_LABEL ? null : answer.choice
      if (openrouter === jevId) agree += 1
      else if (disagree.length < REPORT_MAX_DISAGREEMENTS) {
        disagree.push({
          i,
          title: title(story),
          openrouter,
          jev: answer.choice,
          p: Number(answer.p.toFixed(3)),
          confidence: Number(answer.confidence.toFixed(3)),
        })
      }
    })
    match.agree = agree
    match.disagree = disagree
  }

  return { at: (input.now ?? new Date()).toISOString(), beat, match }
}
