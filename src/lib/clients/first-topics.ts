import type { SupabaseClient } from '@supabase/supabase-js'

import { callOpenRouter, parseAIResponse, wrapUserContent } from '@/lib/ai'
import {
  detectRecency,
  effectiveResearchPosture,
  nextLadderStep,
  resolveTimezone,
  resolveWindowDays,
  type WindowDays,
} from '@/lib/ai/recency-window'
import { tavilySearchWithStatus, type TavilySearchOutcome } from '@/lib/ai/research-topic'
import { RESEARCH_TAVILY_TIMEOUT_MS, writerSearchRung } from '@/lib/ai/writer-search-rung'
import { readConfirmedSourceMinimum } from '@/lib/brand/guideline-source-minimum'
import { countIndependentSources } from '@/lib/content/writing-rule-count'
import type { ResearchPosture } from '@/lib/lens/writer-constraints'
import { isSocialHost } from '@/lib/net/social-hosts'
import { composeFirstArticleInstruction } from './first-article-instruction'
import { getCurrentInterview } from './interview-persistence'
import { readWorkspaceResearchPosture } from './lens-writer-constraints'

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
 * ─── ENG-513: the check IS the writer's search ───
 *
 * The first version checked with the bare search — no date window, no quality floor — while the
 * writer searches the same topic with both, and the writing-rule report then holds the piece to the
 * client's minimum of independent outlets (seeded at two). Measured 2026-09-17 across 48 offers on
 * 16 live workspaces: 47 read "8" (the provider's result cap), one offer in four the writer would
 * refuse, and 0 of the 4 topics real operators had picked were written as offered. Andre's decision
 * 2026-09-18: converge.
 *
 * The check now runs the writer's own rung (`writerSearchRung` — index, floor, window, timeout,
 * spelled once for both), starting where the writer would start for this workspace's posture
 * (`readWorkspaceResearchPosture`, shared with the research handler) and the time words in the
 * message the pick becomes, climbing the same ladder while a rung has no independent outlet in it,
 * and stopping where the writer stops. It counts what the guideline's minimum is counted in —
 * distinct non-social outlets (`countIndependentSources`) — and holds the candidate to that
 * minimum at the rung the writer will stop at. It does NOT climb further looking for the minimum:
 * the writer would not, it writes from the first rung that verifies anything and the writing-rule
 * report flags the piece. The number on the card is the number the writer will find there — an
 * upper bound, because the writer still fetches and verifies each page. Fewer offers on a quiet
 * beat is the price, and `beat_is_quiet` is the honest answer for none.
 *
 * Two things the picker cannot know: the writer's model may pass an explicit `research_posture`
 * that overrides the lens (the picker follows the lens, which is what the writer does when the
 * model passes none — 262 evergreen research runs in the 30 days to 2026-09-18), and the writer
 * falls to a second provider after an exhausted ladder. Both are documented divergences, not
 * mirrored guesses.
 *
 * ─── The `empty` / `unavailable` distinction is the whole correctness argument ───
 *
 * `tavilySearchWithStatus` separates "the provider answered and matched nothing" from "the provider
 * did not answer". Collapsing them here would be a real bug, not a rough edge:
 *
 *   empty        → the provider looked and found nothing, at every window the writer would try.
 *                  Drop the candidate. Honest.
 *   unavailable  → we could not check. Dropping the candidate would tell the operator "this client
 *                  has no stories" when the truth is "our search is down", and it would do it
 *                  silently, on a sales call.
 *
 * So `unavailable` returns the candidates UNVERIFIED with the flag set, and the screen says so.
 * Never invent a fallback QUERY to fill the gap — ENG-176 settled that: a silent widening of the
 * question makes the run look successful while citing something nobody asked for. Widening the
 * date WINDOW on the same query is a different thing: it is what the writer does, and mirroring it
 * is the point of the check.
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
/** Naming five angles is a short reply; each of the two attempts gets this, then the box. */
const TOPIC_TIMEOUT_MS = 45_000
/** The longest one rung can take: the writer's ceiling, once, plus its single retry (ENG-704). */
const RUNG_WORST_CASE_MS = 2 * RESEARCH_TAVILY_TIMEOUT_MS
/** Backstop on the wrap. The interview sections are short; this is not the real gate. */
const WRAPPED_MAX_CHARS = 40_000

/**
 * How many angles to ask for. More than we show, because the source check removes some. Also the
 * concurrency bound on the check: one ladder per candidate, rungs serial within it, so at most this
 * many searches are in flight — the route's budget is derived from it.
 */
const CANDIDATES_REQUESTED = 5
/** How many survivors to offer. Three cards is the design; fewer is fine, padding is not. */
export const MAX_FIRST_TOPICS = 3
/**
 * A candidate needs at least this many INDEPENDENT sources — distinct non-social outlets — to be
 * worth putting in front of a client. It is the guideline's §9 seed, the number every workspace is
 * held to in the morning routine's writing-rule report unless a person confirmed another; when one
 * has (`readConfirmedSourceMinimum`), THAT number is used here, so the picker never offers a story
 * the client's own rule would flag.
 */
const MIN_SOURCES = 2

export interface FirstTopicCandidate {
  /** The story, as a headline-shaped phrase the operator reads aloud. */
  topic: string
  /** One line on why THIS client. Never generic — it cites what they told us. */
  reason: string
  /** How many INDEPENDENT sources the writer's own search found. Zero only when `verified` is false. */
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

/**
 * What the writer's turn will carry that the picker must match. `workspaceName` is interpolated into
 * the chat message the pick becomes, and the writer reads time words off that whole message
 * ("Berita Terkini" carries one); `actorUserId` is whose `publishers.timezone` the writer anchors
 * the window on (the operator sending the message — the same person clicking here); `deadlineAt`
 * is the route's own budget, so a slow provider degrades to "not checked" instead of a killed
 * function and a blank screen.
 */
export interface FirstTopicsTurn {
  workspaceName: string
  actorUserId: string
  deadlineAt: number
}

export async function suggestFirstTopics(
  client: SupabaseClient,
  workspaceId: string,
  turn: FirstTopicsTurn,
): Promise<FirstTopicsResult> {
  const interview = await getCurrentInterview(client, workspaceId).catch(() => null)

  const answers = (interview?.captured_answers ?? {}) as Record<string, unknown>
  const topicsCovered = typeof answers.topics_covered === 'string' ? answers.topics_covered.trim() : ''

  // The empty cupboard. `topics_covered` is one of the six sections and is confirmed by this point
  // in onboarding — but an interview that skipped it leaves nothing to reason from, and guessing
  // from the workspace name would produce exactly the generic suggestion KD9 forbids.
  if (!topicsCovered) return { status: 'no_topics_covered' }

  // The reads are independent of the model call and cheaper than it; they run alongside it.
  const [candidates, writer] = await Promise.all([
    proposeCandidates(topicsCovered),
    readWriterSettings(client, workspaceId, turn),
  ])
  if (!candidates.length) return { status: 'unavailable' }

  return await keepTheSourceable(candidates, writer)
}

/** What the writer will run with for this workspace and this operator. See `readWriterSettings`. */
interface WriterSettings {
  /** `null` when the read failed: the picker does not know which search the writer will run. */
  posture: ResearchPosture | null
  minSources: number
  timezone: string
  workspaceName: string
  deadlineAt: number
}

/** The operator's `publishers.timezone`, resolved as the writer's turn resolves it. Never throws. */
async function readOperatorTimezone(client: SupabaseClient, actorUserId: string): Promise<string> {
  try {
    const { data } = await client.from('publishers').select('timezone').eq('id', actorUserId).maybeSingle()
    return resolveTimezone((data as { timezone?: string | null } | null)?.timezone)
  } catch {
    return resolveTimezone(null)
  }
}

/**
 * ENG-513 — the writer's posture, timezone and the client's source minimum, read the way the writer
 * reads them. Posture is `readWorkspaceResearchPosture`, the same function the research handler
 * calls; the handler 503s on a failed read because a wrong posture there changes what ships. Here a
 * failed read is `null` — not "news": guessing the index would let a lens outage end in a confident
 * "nothing on their beat" for an evergreen client, the outage-built claim the module header forbids,
 * so the caller offers the candidates unchecked instead. The timezone is the operator's
 * `publishers.timezone`, which is what the writer's turn state stamps (`workspace-context`). The
 * minimum is the confirmed §9 number or null; null keeps `MIN_SOURCES`. Never throws.
 */
async function readWriterSettings(
  client: SupabaseClient,
  workspaceId: string,
  turn: FirstTopicsTurn,
): Promise<WriterSettings> {
  const [posture, confirmed, timezone] = await Promise.all([
    readWorkspaceResearchPosture(client, workspaceId)
      .then((read) => (read.ok ? read.posture : null))
      .catch((): null => null),
    readConfirmedSourceMinimum(workspaceId, client),
    readOperatorTimezone(client, turn.actorUserId),
  ])
  return {
    posture,
    minSources: confirmed ?? MIN_SOURCES,
    timezone,
    workspaceName: turn.workspaceName,
    deadlineAt: turn.deadlineAt,
  }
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
        // Two bounded attempts (`maxRetries` counts attempts), not the client's 180 s × 3 default,
        // which alone could outlive the route. The ladders' deadline absorbs whatever this spends.
        timeout: TOPIC_TIMEOUT_MS,
        maxRetries: 2,
      },
    )

    // `parseAIResponse` returns null rather than throwing, including for the null-content case a
    // reasoning model can produce. Both land on the same silent fallback.
    const parsed = parseAIResponse<{ topics?: unknown }>(raw)
    if (!parsed || !Array.isArray(parsed.topics)) return []

    return parsed.topics
      .flatMap((entry) => {
        const row = entry as { topic?: unknown; reason?: unknown }
        if (typeof row?.topic !== 'string' || typeof row?.reason !== 'string') return []
        const topic = row.topic.trim()
        const reason = row.reason.trim()
        if (!topic || !reason) return []
        return [{ topic, reason }]
      })
      // The model was asked for five; a reply that offers more does not get more searches.
      .slice(0, CANDIDATES_REQUESTED)
  } catch {
    // Deliberately swallowed. Every caller's next move is the plain "type a topic" box, and there
    // is nothing here worth logging that would not be the client's own words.
    return []
  }
}

/**
 * ENG-513 — the writer's search, for one candidate.
 *
 * The writer (`research_topic` → `findVerifiedResearchSources`) starts at the window the topic's
 * own time words ask for, else the posture's default — 7 days for news, open for evergreen — and
 * climbs `nextLadderStep` only while a rung verified nothing. The picker cannot verify, so its
 * proxy is the count the writer's verify step is bounded by: distinct non-social outlets among the
 * rung's results. A rung with none of those is what the writer would climb past (its verifier
 * rejects social hosts), so the ladder climbs; a rung with one or more stops it, and that count is
 * the card's number. An `unavailable` answer at any rung is reported as such: the ladder must not
 * turn "the provider did not answer" into "the beat is quiet".
 *
 * Time words are read off the SAME message the writer will read them off: the chat message the
 * pick becomes (`composeFirstArticleInstruction`), which interpolates the workspace's name. That
 * matters — "Berita Terkini" carries a time word ("terkini" is "latest"), and the writer's detection
 * would start that workspace at two days for every topic; the picker must start there too.
 *
 * A rung is only started when the route can afford its worst case (ceiling plus one retry); past
 * that the candidate is reported `unavailable` — "we could not check" — rather than the function
 * being killed under the operator.
 */
async function searchAsTheWriterWould(
  topic: string,
  writer: WriterSettings & { posture: ResearchPosture },
  now: Date,
): Promise<TavilySearchOutcome & { independentSources: number }> {
  const detection = detectRecency(
    composeFirstArticleInstruction({ topic, workspaceName: writer.workspaceName }),
    now,
  )
  const posture = effectiveResearchPosture(detection, writer.posture)
  let days: WindowDays = resolveWindowDays(detection, posture)
  for (;;) {
    // Both stops below are logged without the topic (client words) so a route starving its own
    // ladder, or a provider that never answers, shows up somewhere other than "Not checked yet" cards.
    const remainingMs = writer.deadlineAt - Date.now()
    if (remainingMs < RUNG_WORST_CASE_MS) {
      console.warn('[first-topics] rung not started: route budget', { days, remainingMs })
      return { sources: null, status: 'unavailable', independentSources: 0 }
    }
    const rung = writerSearchRung(posture, days, writer.timezone, now)
    const outcome = await tavilySearchWithStatus(topic, rung.topic, rung.options)
    if (outcome.status === 'unavailable') {
      console.warn('[first-topics] rung unavailable: provider did not answer', { days, index: rung.topic })
      return { ...outcome, independentSources: 0 }
    }
    const independentSources = countIndependentSources(
      (outcome.sources ?? []).filter((source) => !isSocialHost(source.url)),
    )
    if (independentSources > 0) return { ...outcome, independentSources }
    const next = nextLadderStep(days)
    if (next === undefined) return { ...outcome, independentSources: 0 }
    days = next
  }
}

/**
 * Stage two: keep only the angles a search can actually back.
 *
 * Runs the candidates in parallel — they are independent, and this sits behind the verdict screen
 * (R24) where the operator is reading rather than waiting, but a serial loop over five candidates
 * would still be the slowest thing in the chapter for no reason. Within a candidate the rungs are
 * serial: the next window is only asked for when the narrower one had nothing.
 */
async function keepTheSourceable(
  candidates: Array<{ topic: string; reason: string }>,
  writer: WriterSettings,
): Promise<FirstTopicsResult> {
  // Without the posture the picker does not know which index, floor or window the writer will use,
  // so it has not checked anything — say so, rather than check the wrong search and call the beat
  // quiet on the strength of it.
  const { posture } = writer
  if (posture === null) {
    console.warn('[first-topics] posture unreadable; offering unchecked')
    return {
      status: 'ok',
      verified: false,
      topics: candidates.slice(0, MAX_FIRST_TOPICS).map((candidate) => ({ ...candidate, sourceCount: 0 })),
    }
  }
  const settings = { ...writer, posture }
  const now = new Date()
  const checked = await Promise.all(
    candidates.map(async (candidate) => {
      const outcome = await searchAsTheWriterWould(candidate.topic, settings, now).catch(() => ({
        sources: null,
        status: 'unavailable' as const,
        independentSources: 0,
      }))
      return { candidate, outcome }
    }),
  )

  const survivors = checked
    .filter((c) => c.outcome.status === 'ok' && c.outcome.independentSources >= writer.minSources)
    .map(({ candidate, outcome }) => ({
      ...candidate,
      sourceCount: outcome.independentSources,
    }))

  /**
   * "Their beat is quiet" may only be said when the search actually ANSWERED.
   *
   * This used to require EVERY check to have failed before it would admit uncertainty. The checks
   * are up to five ladders of `search_depth: 'advanced'` calls running side by side, so a
   * rate-limit or timeout on some of them is ordinary rather than exceptional — and four failures
   * plus one thin result left `survivors` empty with `everyCheckFailed` false. The screen then told
   * the operator, in front of the client at the end of onboarding, that nothing was running on
   * their beat: a confident claim about the world built on a provider outage.
   *
   * With nothing surviving, ANY failed check is enough to make the quiet claim unsafe. The
   * unverified path already exists for exactly this and offers the topics without asserting they
   * are sourced — but only the topics that were NOT checked. A candidate whose ladder answered at
   * every rung and found nothing (or too little) has been checked, and now, with the open rung
   * behind it, checked as hard as the picker can; "not checked yet" on that card would be false.
   */
  const unchecked = checked.filter((c) => c.outcome.status === 'unavailable')
  if (!survivors.length && unchecked.length) {
    return {
      status: 'ok',
      verified: false,
      topics: unchecked
        .slice(0, MAX_FIRST_TOPICS)
        .map(({ candidate }) => ({ ...candidate, sourceCount: 0 })),
    }
  }

  // Angles were proposed and the search ANSWERED for every one of them; none had enough behind it
  // at any window the writer would try. That is a real, sayable answer — "nothing on their beat the
  // writer could source" — and it is NOT a reason to widen the QUERY to something nobody asked for
  // (R15 / ENG-176); the window was already widened as far as the writer's ladder goes.
  if (!survivors.length) return { status: 'beat_is_quiet' }

  // Never padded up to three. Two good stories beat three with a filler.
  return { status: 'ok', verified: true, topics: survivors.slice(0, MAX_FIRST_TOPICS) }
}
