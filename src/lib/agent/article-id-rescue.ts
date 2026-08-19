/**
 * ENG-334 — the ONE place that decides which article a generation call runs from.
 *
 * The failure this closes: `research_topic` creates an article and returns its `news_id`; the model
 * retypes those 36 characters into the next tool call and gets one wrong. The result is still a
 * well-formed UUID, so validation passes, the lookup finds nothing, and the run dies before anything
 * is saved — while the server had the correct id in hand the whole time. On the media path the same
 * typo is quieter and worse: zero sources attach with no error at all, and the credit-billed video is
 * blocked at publish for missing sources.
 *
 * Three consumers call this — the durable pipeline handler, the local pipeline executor, and the
 * shared media source resolution — so the probe, the substitution, the queryable record and the
 * disclosure cannot drift apart per call site. A rescue that some call sites record and others do not
 * is unmeasurable, which is the state ENG-334 was filed in.
 *
 * What it will NOT do:
 *  - Override a supplied id that resolves. Deliberately generating from a different article keeps
 *    working; the rescue fires only on a PROVEN miss (KD2).
 *  - Swap on a read error. A failed probe is a fourth outcome, surfaced as retryable, never as a
 *    miss — the `PrepareRunReadError` separation, applied here.
 *  - Reach across turns. The recorded identity lives and dies with the turn (KD6); a later turn gets
 *    the self-correcting error instead.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { appendTaskEvent } from '@/lib/agent/durable/task-event-store'
import type {
  ArticleIdRescueReason,
  ArticleIdRescueRecord,
  GenerationToolName,
} from '@/lib/agent/durable/message-store'

export type { ArticleIdRescueReason } from '@/lib/agent/durable/message-store'

/** One substitution, as the callers pass it around before it becomes a record or a disclosure. */
export type ArticleIdRescue = Readonly<{
  reason: ArticleIdRescueReason
  /** What the tool call carried; `null` when the model correctly omitted it. */
  suppliedArticleId: string | null
  /** The recorded identity the run actually uses. */
  articleId: string
}>

export type ArticleIdResolution =
  /** The supplied id resolved. Nothing was corrected and nothing is disclosed. */
  | { outcome: 'supplied'; articleId: string; rescue: null }
  /** The supplied id missed (or was absent) and the recorded identity took its place. */
  | { outcome: 'rescued'; articleId: string; rescue: ArticleIdRescue }
  /** Nothing usable: no accessible article and nothing recorded this turn. `message` is the R7 text. */
  | { outcome: 'unresolvable'; articleId: null; rescue: null; message: string }
  /** The probe itself failed. Retry — never substitute on evidence we could not read. */
  | { outcome: 'read_error'; articleId: null; rescue: null; message: string }

/**
 * The accessibility rule, in one place: an article is usable when it is editorial, or when this actor
 * published it. Identical to the filter the media path has always applied — the pipeline's lookup was
 * bare `.eq('news_id', …)`, so an article in another client's private workspace could be generated
 * from through that loophole. The rescue probe and `prepareRun` now both run this predicate, which is
 * what stops a miss at one layer from resolving at the other (KTD7).
 */
export function accessibleArticleFilter(actorUserId: string): string {
  return `source_type.eq.editorial,publisher_id.eq.${actorUserId}`
}

type ProbeResult = { found: boolean; error: string | null }

async function probeArticle(
  client: SupabaseClient,
  articleId: string,
  actorUserId: string,
): Promise<ProbeResult> {
  const { data, error } = await client
    .from('news')
    .select('news_id')
    .eq('news_id', articleId)
    .or(accessibleArticleFilter(actorUserId))
    .maybeSingle()
  // `maybeSingle` reports "no row" as data:null / error:null, so a non-null error here is a genuine
  // read failure. The two must not collapse: treating an outage as a miss would swap the operator's
  // chosen article for a different one on the strength of a query that never ran.
  if (error) return { found: false, error: error.message || 'Article lookup failed' }
  return { found: Boolean(data), error: null }
}

/**
 * R7 — what a model that cannot be rescued is told.
 *
 * The bare `Article not found: <id>` gave the model nothing to act on, so in the incident it retried
 * the identical wrong id twice and then invented "a backend issue" for the operator. The recovery is
 * always the same and always available: the correct id is sitting in this turn's `research_topic`
 * result, so re-read it instead of retyping it.
 */
export function articleNotFoundGuidance(suppliedArticleId: string | null): string {
  if (!suppliedArticleId) {
    return (
      'No article_id was supplied and no research ran in this message, so there is no article to '
      + 'generate from. Call research_topic first, then generate — or pass the exact article_id of an '
      + 'existing article. Do not retry this call unchanged.'
    )
  }
  return (
    `Article not found: ${suppliedArticleId}. This is almost always a mistyped id, not an outage — `
    + 'an id one character off is still a valid UUID and fails exactly like this, so retrying the same '
    + 'value will fail the same way. Copy article_id verbatim from this conversation’s research_topic '
    + 'result rather than typing it from memory; if research ran earlier in THIS message, omit '
    + 'article_id entirely and the server uses the article it created. If neither applies, call '
    + 'research_topic to create the article. Do NOT tell the operator a backend is down — nothing is.'
  )
}

/**
 * ENG-298 R7/KTD2 — the refusal for an editorial article that carries no sources.
 *
 * Sits beside {@link articleNotFoundGuidance} because it is the same kind of object: the ONE string
 * a by-ID lane returns when it will not start new work, written to be acted on rather than retried.
 * The two ways forward are named explicitly — the audited incident is a model that hit a dead end,
 * retried the identical call, and then told the operator a backend was down.
 *
 * The unsourced article is still perfectly readable in the library; what it cannot do is back a new
 * piece, because nothing downstream would ever check the claims it produced. Say that, so the
 * operator is not sent hunting for a deleted article that is sitting right there.
 */
export function unsourcedArticleGuidance(articleId: string): string {
  return (
    `Article ${articleId} carries no sources, so it cannot back a new piece. This is not an outage `
    + 'and not a mistyped id — the article exists and is readable in the library; it simply arrived '
    + 'without the provenance a published piece has to be checkable against, so retrying this call '
    + 'unchanged will fail identically. Two ways forward: pick a sourced article from '
    + 'search_articles (it only ever returns sourced ones), or call research_topic to gather live '
    + 'evidence and generate from the article that creates. Tell the operator which you are doing.'
  )
}

/** The disclosure block the model reads. Machine-readable, in the `graphicQueuedHonestyFields` style. */
export type ArticleIdRescueFields = Readonly<{
  articleIdRescue: {
    corrected: true
    reason: ArticleIdRescueReason
    suppliedArticleId: string | null
    articleId: string
    note: string
  }
}>

export function articleIdRescueFields(rescue: ArticleIdRescue): ArticleIdRescueFields {
  const note = rescue.reason === 'wrong_id'
    ? `The article_id you passed (${rescue.suppliedArticleId}) matched no article available to this `
      + `client, so the server used the article research_topic created in this message instead `
      + `(${rescue.articleId}). Tell the operator which article the piece was built from. Do NOT claim `
      + 'the id you passed was used, and do not report this as a failure — the generation ran.'
    : `No article_id was passed, so the server used the article research_topic created in this message `
      + `(${rescue.articleId}). This is the expected path after researching; mention the article the `
      + 'piece was built from and carry on.'
  return {
    articleIdRescue: {
      corrected: true,
      reason: rescue.reason,
      suppliedArticleId: rescue.suppliedArticleId,
      articleId: rescue.articleId,
      note,
    },
  }
}

/**
 * The correction as one line, for a FAILURE message (R5 / AE11).
 *
 * Separate from `articleIdRescueFields`'s note on purpose: a failed pipeline operation's error text
 * is copied verbatim into an operator-facing chat notice and onto `runs.skip_reason`, so the
 * agent-directed instructions in that note would be read by a human as gibberish. This states the
 * fact both readers need and nothing else.
 */
export function articleIdRescueFailureNote(rescue: ArticleIdRescue): string {
  return rescue.reason === 'wrong_id'
    ? `Note: the supplied article_id (${rescue.suppliedArticleId}) matched no article available to `
      + `this client, so the run used the article researched in this message (${rescue.articleId}). `
      + 'Re-read article_id from the research_topic result before retrying; do not retype it.'
    : `Note: the run used the article researched in this message (${rescue.articleId}).`
}

/** Where the record is written to. Absent for non-loop callers, which have no task to hang it on. */
export type ArticleIdRescueAudit = Readonly<{
  taskId?: string | null
  workspaceId?: string | null
  toolCallId?: string | null
  effectId?: string | null
}>

function rescueRecord(
  rescue: ArticleIdRescue,
  toolName: GenerationToolName,
): ArticleIdRescueRecord {
  return {
    suppliedArticleId: rescue.suppliedArticleId,
    recordedArticleId: rescue.articleId,
    rescuedTool: toolName,
    reason: rescue.reason,
  }
}

/**
 * R6 — one queryable row per rescue, workspace-scoped, counted with a metadata containment query
 * (the `carousel-render-events.ts` pattern).
 *
 * BEST-EFFORT on purpose: a telemetry failure must never take down a generation that has already been
 * correctly rescued. IDEMPOTENT on purpose too — the durable runtime replays operations, and the key
 * is derived from the task and the model's own tool-call id, so a replay lands on the existing row
 * (unique-violation → return the existing) instead of double-counting the incident.
 */
async function recordRescue(
  rescue: ArticleIdRescue,
  toolName: GenerationToolName,
  audit: ArticleIdRescueAudit,
): Promise<void> {
  const taskId = audit.taskId ?? null
  const workspaceId = audit.workspaceId ?? null
  if (!taskId || !workspaceId) {
    // A caller with no task cannot write to a task-scoped table. Say so rather than pretending the
    // measurement channel covered this rescue — an uncounted rescue that looks counted is how a
    // frequency question gets the wrong answer.
    console.warn(
      `[article-id-rescue] ${toolName} rescued ${rescue.suppliedArticleId ?? '(omitted)'} -> `
      + `${rescue.articleId} outside an agent task; no record written.`,
    )
    return
  }
  const eventKey = `${taskId}:article-id-rescue:${audit.toolCallId || toolName}`.slice(0, 200)
  await appendTaskEvent({
    taskId,
    workspaceId,
    eventKey,
    eventType: 'article_id_rescued',
    ...(audit.toolCallId ? { toolCallId: audit.toolCallId } : {}),
    ...(audit.effectId ? { effectId: audit.effectId } : {}),
    metadata: {
      taskId,
      toolName,
      ...(audit.toolCallId ? { toolCallId: audit.toolCallId } : {}),
      articleIdRescue: rescueRecord(rescue, toolName),
    },
  }).catch((error) => {
    console.error('[article-id-rescue] rescue record persistence failed:', error)
  })
}

export type ResolveArticleIdInput = Readonly<{
  client: SupabaseClient
  /** The `article_id` the tool call carried, if any. */
  suppliedArticleId?: string | null
  /** `TurnResearchState.articleId` — what research recorded THIS turn, if anything. */
  recordedArticleId?: string | null
  /** The authenticated turn actor. Never a tool argument, never the service identity. */
  actorUserId: string
  toolName: GenerationToolName
  audit?: ArticleIdRescueAudit
}>

/**
 * Resolve the article a generation call runs from, rescuing a proven miss from this turn's recorded
 * identity, disclosing the swap and recording it.
 */
export async function resolveArticleIdWithRescue(
  input: ResolveArticleIdInput,
): Promise<ArticleIdResolution> {
  const supplied = (input.suppliedArticleId ?? '').trim()
  const recorded = (input.recordedArticleId ?? '').trim()

  if (supplied) {
    const probe = await probeArticle(input.client, supplied, input.actorUserId)
    if (probe.error) {
      return {
        outcome: 'read_error',
        articleId: null,
        rescue: null,
        message: `Article could not be read; retry the run (${probe.error})`,
      }
    }
    // KD2 — an id that resolves is ALWAYS honored, even when research recorded a different article
    // this turn. Generating deliberately from another article is a real thing operators ask for.
    if (probe.found) return { outcome: 'supplied', articleId: supplied, rescue: null }
  }

  // A recorded identity identical to the id that just missed cannot rescue anything: the swap would
  // hand `prepareRun` the same unusable value and fail one layer later, with a disclosure claiming a
  // correction that never happened.
  if (!recorded || recorded === supplied) {
    return {
      outcome: 'unresolvable',
      articleId: null,
      rescue: null,
      message: articleNotFoundGuidance(supplied || null),
    }
  }

  const rescue: ArticleIdRescue = {
    reason: supplied ? 'wrong_id' : 'omitted_id',
    suppliedArticleId: supplied || null,
    articleId: recorded,
  }
  await recordRescue(rescue, input.toolName, input.audit ?? {})
  return { outcome: 'rescued', articleId: recorded, rescue }
}
