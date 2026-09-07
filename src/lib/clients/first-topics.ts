import type { SupabaseClient } from '@supabase/supabase-js'

import { callOpenRouter, parseAIResponse, wrapUserContent } from '@/lib/ai'
import { tavilySearchWithStatus } from '@/lib/ai/research-topic'
import { getCurrentInterview } from './interview-persistence'

/**
 * ENG-477 U6 (R8, R15, R24; KD9, KTD3) — what to write first, for this client.
 *
 * ─── Modelled on `transcript-extractor.ts`, deliberately ───
 *
 * Auth-gated at the route, `callOpenRouter` + `parseAIResponse` + `wrapUserContent`, returns
 * structured JSON, **writes nothing**. That endpoint is the template for "ask a model something
 * during onboarding" and already runs before go-live, which is what lets this run there too: it is
 * a stateless question, not a workspace being DRIVEN, so the O6 gate is not in play. Nothing here
 * may ever start acquiring side effects without revisiting that.
 *
 * ─── "Relevant to the client" has two halves, and only doing the first is how this fails ───
 *
 * Andre, 2026-09-01: the suggestions must be relevant. A topic can sit squarely on a client's beat
 * and still have no live story behind it — and the failure mode there is the worst one available:
 * the operator picks it **in front of the client, at the end of onboarding**, and the writer then
 * finds nothing to cite.
 *
 * So there are two stages. Propose angles from `topics_covered`, then check each one against the
 * existing search path and keep only those that came back with something citable. The operator is
 * choosing between stories that are already known to be writable.
 *
 * ─── The `empty` / `unavailable` distinction is the whole correctness argument ───
 *
 * `tavilySearchWithStatus` separates "the provider answered and matched nothing" from "the provider
 * did not answer". Collapsing them here would be a real bug, not a rough edge:
 *
 *   empty        → this beat genuinely has no live story today. Drop the candidate. Honest.
 *   unavailable  → we could not check. Dropping the candidate would tell the operator "this client
 *                  has no stories" when the truth is "our search is down", and it would do it
 *                  silently, on a sales call.
 *
 * So `unavailable` returns the candidates UNVERIFIED with the flag set, and the screen says so.
 * Never invent a fallback query to fill the gap — ENG-176 settled that: a silent widening makes the
 * run look successful while citing something nobody asked for.
 *
 * ─── It must not throw, and must not 500 ───
 *
 * The route this backs is rendered with a client watching. Every failure is a *status* the UI can
 * render, and the caller's fallback is always the same: the plain "type a topic" box. A strict
 * parser on this path would end a sales call badly — cf. the transcript route, which correctly
 * 500s because an AM asked for that extraction and nobody else is watching.
 *
 * **Privacy:** the interview answers are client PII. Never log them. Inherited from the transcript
 * path's explicit no-log rule.
 */

/** Opus-class reasoning is not needed to name three angles; this is a cheap, fast call. */
const TOPIC_MODEL = 'anthropic/claude-sonnet-4.5'
const TOPIC_TEMPERATURE = 0.4
const TOPIC_MAX_TOKENS = 1200
/** Backstop on the wrap. The interview sections are short; this is not the real gate. */
const WRAPPED_MAX_CHARS = 40_000

/** How many angles to ask for. More than we show, because the source check removes some. */
const CANDIDATES_REQUESTED = 5
/** How many survivors to offer. Three cards is the design; fewer is fine, padding is not. */
export const MAX_FIRST_TOPICS = 3
/** A candidate needs at least this many citable sources to be worth putting in front of a client. */
const MIN_SOURCES = 2

export interface FirstTopicCandidate {
  /** The story, as a headline-shaped phrase the operator reads aloud. */
  topic: string
  /** One line on why THIS client. Never generic — it cites what they told us. */
  reason: string
  /** How many citable sources the check found. Zero only when `verified` is false. */
  sourceCount: number
}

export type FirstTopicsResult =
  /** Offer these. `verified` false means the source check could not run — say so on screen. */
  | { status: 'ok'; topics: FirstTopicCandidate[]; verified: boolean }
  /** The interview never captured what they cover. Fall through to the plain box. */
  | { status: 'no_topics_covered' }
  /** Angles were proposed and none could be sourced. An honest, sayable answer. */
  | { status: 'beat_is_quiet' }
  /** The model failed or returned a shape we do not recognise. Fall through, silently. */
  | { status: 'unavailable' }

const SYSTEM_PROMPT = `You are an editor at a news publisher, choosing what a new client's first article should be about.

You will be given what the client said they cover, in their own words from an onboarding interview.

Propose ${CANDIDATES_REQUESTED} specific, current story angles that this publisher would credibly run.

Rules:
- Each angle must be a SPECIFIC story, not a subject area. "Fintech licensing under the new CMA rules" — not "fintech".
- Each angle must be something a news search would find sources for right now.
- The reason must cite what THIS client told us. Never a generic justification.
- Do not invent facts, figures, dates or events. You are naming a subject to research, not reporting it.
- Sentence case. No emoji. No exclamation marks.

Return ONLY valid JSON:
{"topics":[{"topic":"...","reason":"..."}]}`

export async function suggestFirstTopics(
  client: SupabaseClient,
  workspaceId: string,
): Promise<FirstTopicsResult> {
  const interview = await getCurrentInterview(client, workspaceId).catch(() => null)

  const answers = (interview?.captured_answers ?? {}) as Record<string, unknown>
  const topicsCovered = typeof answers.topics_covered === 'string' ? answers.topics_covered.trim() : ''

  // The empty cupboard. `topics_covered` is one of the six sections and is confirmed by this point
  // in onboarding — but an interview that skipped it leaves nothing to reason from, and guessing
  // from the workspace name would produce exactly the generic suggestion KD9 forbids.
  if (!topicsCovered) return { status: 'no_topics_covered' }

  const candidates = await proposeCandidates(topicsCovered)
  if (!candidates.length) return { status: 'unavailable' }

  return await keepTheSourceable(candidates)
}

/** Stage one: ask for angles. Any failure is `[]`, never a throw. */
async function proposeCandidates(
  topicsCovered: string,
): Promise<Array<{ topic: string; reason: string }>> {
  try {
    const raw = await callOpenRouter(
      SYSTEM_PROMPT,
      // `<topics_covered>` is REGISTERED in `STRIPPED_TAG_NAMES`. That registration is the half
      // that stops the client's own interview answer closing its own wrapper and escaping into the
      // instructions — the wrap alone is not a guard. See `prompt-safety.ts`'s call-site audit,
      // which this call is listed in.
      wrapUserContent('topics_covered', topicsCovered, WRAPPED_MAX_CHARS),
      {
        model: TOPIC_MODEL,
        temperature: TOPIC_TEMPERATURE,
        maxTokens: TOPIC_MAX_TOKENS,
        responseFormat: { type: 'json_object' },
        tag: 'onboarding.first-topics',
      },
    )

    // `parseAIResponse` returns null rather than throwing, including for the null-content case a
    // reasoning model can produce. Both land on the same silent fallback.
    const parsed = parseAIResponse<{ topics?: unknown }>(raw)
    if (!parsed || !Array.isArray(parsed.topics)) return []

    return parsed.topics.flatMap((entry) => {
      const row = entry as { topic?: unknown; reason?: unknown }
      if (typeof row?.topic !== 'string' || typeof row?.reason !== 'string') return []
      const topic = row.topic.trim()
      const reason = row.reason.trim()
      if (!topic || !reason) return []
      return [{ topic, reason }]
    })
  } catch {
    // Deliberately swallowed. Every caller's next move is the plain "type a topic" box, and there
    // is nothing here worth logging that would not be the client's own words.
    return []
  }
}

/**
 * Stage two: keep only the angles a search can actually back.
 *
 * Runs the checks in parallel — they are independent, and this sits behind the verdict screen
 * (R24) where the operator is reading rather than waiting, but a serial loop over five candidates
 * would still be the slowest thing in the chapter for no reason.
 */
async function keepTheSourceable(
  candidates: Array<{ topic: string; reason: string }>,
): Promise<FirstTopicsResult> {
  const checked = await Promise.all(
    candidates.map(async (candidate) => {
      const outcome = await tavilySearchWithStatus(candidate.topic, 'news').catch(() => ({
        sources: null,
        status: 'unavailable' as const,
      }))
      return { candidate, outcome }
    }),
  )

  const survivors = checked
    .filter((c) => c.outcome.status === 'ok' && (c.outcome.sources?.length ?? 0) >= MIN_SOURCES)
    .map(({ candidate, outcome }) => ({
      ...candidate,
      sourceCount: outcome.sources?.length ?? 0,
    }))

  /**
   * "Their beat is quiet" may only be said when the search actually ANSWERED.
   *
   * This used to require EVERY check to have failed before it would admit uncertainty. The checks
   * are five `search_depth: 'advanced'` calls fired in parallel, so a rate-limit or timeout on some
   * of them is ordinary rather than exceptional — and four failures plus one thin result left
   * `survivors` empty with `everyCheckFailed` false. The screen then told the operator, in front of
   * the client at the end of onboarding, that nothing was running on their beat: a confident claim
   * about the world built on a provider outage.
   *
   * With nothing surviving, ANY failed check is enough to make the quiet claim unsafe. The
   * unverified path already exists for exactly this and offers the topics without asserting they
   * are sourced.
   */
  const anyCheckFailed = checked.some((c) => c.outcome.status === 'unavailable')
  if (!survivors.length && anyCheckFailed) {
    return {
      status: 'ok',
      verified: false,
      topics: checked
        .slice(0, MAX_FIRST_TOPICS)
        .map(({ candidate }) => ({ ...candidate, sourceCount: 0 })),
    }
  }

  // Angles were proposed and the search ANSWERED for every one of them; none had a story behind it.
  // That is a real, sayable answer — "their beat is quiet today" — and it is NOT a reason to widen
  // the search to something nobody asked for (R15 / ENG-176).
  if (!survivors.length) return { status: 'beat_is_quiet' }

  // Never padded up to three. Two good stories beat three with a filler.
  return { status: 'ok', verified: true, topics: survivors.slice(0, MAX_FIRST_TOPICS) }
}
