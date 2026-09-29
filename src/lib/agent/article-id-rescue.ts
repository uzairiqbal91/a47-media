/**
 * ENG-334 — the ONE place that decides which article a generation call runs from.
 *
 * What it will NOT do:
 *  - Override a supplied id that resolves (KD2).
 *  - Swap on a read error — failed probes are retryable, never treated as a miss.
 *  - Reach across turns without ENG-389 conversation carry (KD6).
 *
 * ENG-389 carry includes the prior-task research.articleId fallback when this conversation
 * has no runs row — still workspace-scoped; conversation id alone is not a tenant bound.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'

import { appendTaskEvent } from '@/lib/agent/durable/task-event-store'
import type {
  ArticleIdRescueReason,
  ArticleIdRescueRecord,
  GenerationToolName,
} from '@/lib/agent/durable/message-store'

export type { ArticleIdRescueReason } from '@/lib/agent/durable/message-store'

export type ArticleIdRescue = Readonly<{
  reason: ArticleIdRescueReason
  suppliedArticleId: string | null
  articleId: string
}>

export type ArticleIdResolution =
  | { outcome: 'supplied'; articleId: string; rescue: null }
  | { outcome: 'rescued'; articleId: string; rescue: ArticleIdRescue }
  | { outcome: 'unresolvable'; articleId: null; rescue: null; message: string }
  | { outcome: 'read_error'; articleId: null; rescue: null; message: string }

/** Editorial, or published by this actor — same predicate as prepareRun (KTD7). */
export function accessibleArticleFilter(actorUserId: string): string {
  return `source_type.eq.editorial,publisher_id.eq.${actorUserId}`
}

type ProbeResult = { found: boolean; error: string | null }

/** Loose parse — extra keys on prior tasks must not suppress a real articleId. */
const taskInputArticleIdSchema = z
  .object({
    turnState: z
      .object({
        research: z
          .object({
            articleId: z.string().optional(),
          })
          .passthrough()
          .optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough()

function articleIdFromTaskInput(input: unknown): string | null {
  const parsed = taskInputArticleIdSchema.safeParse(input)
  if (!parsed.success) return null
  const articleId = parsed.data.turnState?.research?.articleId
  if (typeof articleId !== 'string') return null
  const trimmed = articleId.trim()
  return trimmed || null
}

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
      + 'existing article. Do not retry this call unchanged. Holding a style reference from earlier in '
      + 'the conversation does not substitute for research: a reference says how the piece should LOOK, '
      + 'never what it is about. '
      // ENG-577 — the case this refusal did not cover, and the one that put it in front of an operator
      // again. "Watch this reel, then make a carousel about it" has an article-shaped route
      // (ENG-568: a pasted video is citable through research_topic's `source_urls`), but a model
      // holding only a watch result read "call research_topic" as advice about a topic it did not
      // have, retried unchanged, and blamed a backend — the exact ENG-334 R7 incident, repeated.
      + 'IF THE SUBJECT IS A VIDEO THE OPERATOR PASTED, a watch result is not the article and never '
      + 'becomes one: call research_topic with that video URL in `source_urls`, which reads it as a '
      + 'citable source and returns the article_id to pass back here. '
      + 'Do NOT tell the operator this is a backend fault or that the error has '
      + 'no details — the cause is stated here and the fix is yours to make.'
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
  // A switch, not a ternary. Both notes below assert WHERE the identity came from, so a new reason
  // falling into an `else` would state something false to the model — `conversation_carry` did not
  // come from research in this message, and saying so would have the agent tell the operator it
  // researched when it did not.
  let note: string
  switch (rescue.reason) {
    case 'wrong_id':
      note =
        `The article_id you passed (${rescue.suppliedArticleId}) matched no article available to this `
        + `client, so the server used the article research_topic created in this message instead `
        + `(${rescue.articleId}). Tell the operator which article the piece was built from. Do NOT claim `
        + 'the id you passed was used, and do not report this as a failure — the generation ran.'
      break
    case 'conversation_carry':
      note =
        `No research ran in this message, so the server used the last article this conversation `
        + `produced (${rescue.articleId}) — the piece the operator is referring to. Say which piece `
        + 'you changed so they can confirm it is the one they meant. Do NOT claim you researched '
        + 'anything in this message, and do not report this as a failure — the generation ran.'
      break
    default:
      // ENG-890 follow-up — "the article research created" read as "the research" to a model that had
      // researched twice: staging run ffaf47da told the operator its carousel was built from the origin
      // research AND the results research, when only the last article reached it.
      note =
        `No article_id was passed, so the server used the article the LAST research_topic call in this `
        + `message created (${rescue.articleId}). This is the expected path after researching; mention the `
        + 'article the piece was built from and carry on. If research ran more than once in this message, '
        + 'ONLY that last article is in the piece — never tell the operator the piece used the earlier research.'
  }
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
  switch (rescue.reason) {
    case 'wrong_id':
      return (
        `Note: the supplied article_id (${rescue.suppliedArticleId}) matched no article available to `
        + `this client, so the run used the article researched in this message (${rescue.articleId}). `
        + 'Re-read article_id from the research_topic result before retrying; do not retype it.'
      )
    case 'conversation_carry':
      // This string is copied verbatim into an operator-facing notice and onto `runs.skip_reason`,
      // so it says which piece was acted on in terms a human reads, and claims no research.
      return `Note: the run used the last article this conversation produced (${rescue.articleId}).`
    default:
      return `Note: the run used the article researched in this message (${rescue.articleId}).`
  }
}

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

/** R6 — best-effort, idempotent rescue telemetry; failure must never block generation. */
async function recordRescue(
  rescue: ArticleIdRescue,
  toolName: GenerationToolName,
  audit: ArticleIdRescueAudit,
): Promise<void> {
  const taskId = audit.taskId ?? null
  const workspaceId = audit.workspaceId ?? null
  if (!taskId || !workspaceId) {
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

/**
 * ENG-389 — last article this conversation produced. Runs first; falls back to prior agent_tasks
 * (workspace-scoped, exclude current task, limit 20) when research created no runs row yet.
 * Caller probes the result for actor access before use.
 */
async function lastConversationArticleId(
  client: SupabaseClient,
  conversationId: string,
  currentTaskId?: string | null,
  workspaceId?: string | null,
): Promise<string | null> {
  const { data, error } = await client
    .from('runs')
    .select('news_id')
    .eq('conversation_id', conversationId)
    .not('news_id', 'is', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  // A read failure is NOT a miss. Returning null on an outage is correct here — the caller falls
  // through to `unresolvable` and tells the operator, rather than substituting an article chosen by
  // a query that never ran. Do NOT fall through to agent_tasks on a runs read error.
  if (error) return null
  if (data) {
    const newsId = (data as { news_id?: unknown }).news_id
    if (typeof newsId === 'string' && newsId.trim()) return newsId.trim()
  }

  // Workspace-scoped: service client bypasses RLS; conversation_id alone is not a tenant bound.
  const trimmedWorkspaceId = (workspaceId ?? '').trim()
  if (!trimmedWorkspaceId) return null

  let tasksQuery = client
    .from('agent_tasks')
    .select('id, created_at, input')
    .eq('conversation_id', conversationId)
    .eq('workspace_id', trimmedWorkspaceId)
  tasksQuery = tasksQuery
    .order('created_at', { ascending: false })
    .limit(20)

  const trimmedCurrentTaskId = (currentTaskId ?? '').trim()
  if (trimmedCurrentTaskId) {
    tasksQuery = tasksQuery.neq('id', trimmedCurrentTaskId)
  }

  const { data: tasks, error: tasksError } = await tasksQuery
  if (tasksError) return null

  for (const row of tasks ?? []) {
    const input = (row as { input?: unknown }).input
    const articleId = articleIdFromTaskInput(input)
    if (articleId) return articleId
  }

  return null
}

export type ResolveArticleIdInput = Readonly<{
  client: SupabaseClient
  suppliedArticleId?: string | null
  recordedArticleId?: string | null
  /** ENG-389 — enables conversation carry when this turn recorded nothing. */
  conversationId?: string | null
  actorUserId: string
  toolName: GenerationToolName
  audit?: ArticleIdRescueAudit
}>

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
    // KD2 — a resolved supplied id is always honored, even when research recorded a different article.
    if (probe.found) return { outcome: 'supplied', articleId: supplied, rescue: null }
  }

  // Same id that just missed cannot rescue — would disclose a correction that never happened.
  const usableRecorded = recorded && recorded !== supplied ? recorded : ''

  if (usableRecorded) {
    const rescue: ArticleIdRescue = {
      reason: supplied ? 'wrong_id' : 'omitted_id',
      suppliedArticleId: supplied || null,
      articleId: usableRecorded,
    }
    await recordRescue(rescue, input.toolName, input.audit ?? {})
    return { outcome: 'rescued', articleId: usableRecorded, rescue }
  }

  const conversationId = (input.conversationId ?? '').trim()
  if (conversationId) {
    const carried = await lastConversationArticleId(
      input.client,
      conversationId,
      input.audit?.taskId,
      input.audit?.workspaceId,
    )
    // Conversation id is not authorization — probe under the same actor filter as a supplied id.
    if (carried && carried !== supplied) {
      const probe = await probeArticle(input.client, carried, input.actorUserId)
      if (probe.found) {
        const rescue: ArticleIdRescue = {
          reason: 'conversation_carry',
          suppliedArticleId: supplied || null,
          articleId: carried,
        }
        await recordRescue(rescue, input.toolName, input.audit ?? {})
        return { outcome: 'rescued', articleId: carried, rescue }
      }
    }
  }

  return {
    outcome: 'unresolvable',
    articleId: null,
    rescue: null,
    message: articleNotFoundGuidance(supplied || null),
  }
}
