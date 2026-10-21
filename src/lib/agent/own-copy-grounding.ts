import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

import { accessibleArticleFilter } from '@/lib/agent/article-id-rescue'
import { hasNonSocialSource, OPERATOR_COPY_SOURCE_TYPE } from '@/lib/content/content-class'
import { loadOperatorWords, type OperatorBriefLoaded } from '@/lib/content/operator-brief'
import {
  OWN_COPY_MIN_SENTENCES,
  OWN_COPY_MIN_WORDS,
  buildOwnCopyArticle,
  isRevisionOf,
  operatorCopyIsOperatorsOwn,
  ownCopyAsk,
  ownCopyAskedFor,
  ownCopyDraftProblem,
  ownCopyExactAskedFor,
  readOwnCopyArticle,
  isClientIdeaArticle,
  CLIENT_IDEA_MODALITIES,
  researchIsAboutDraft,
  sharedDraftWords,
  asksForNewsPiece,
  opensAsARequest,
  type OwnCopyArticleFields,
  type OwnCopySupport,
} from '@/lib/content/own-copy'
import { normalizeSources } from '@/lib/content/sources'
import { readBrandClaimsIn } from '@/lib/content/brand-claims'
import { loadBrandClaimContext } from '@/lib/brand/brand-kit-claims'
import { loadConversationDocumentTexts } from '@/lib/agent/chat-documents'
import { canUseShelf } from '@/lib/knowledge/shelf-access-rule'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

/**
 * ENG-893 — does this `generate_full_pipeline` call make a carousel from the operator's own copy,
 * and on what grounding? Decided by the server BEFORE the ordinary article rescue, by both producers
 * (the durable handler production chat runs, and the inline executor), in two steps:
 *
 *  1. {@link decideOwnCopy} — reads only. It is an own-copy carousel when ALL of these hold:
 *     - the piece is a carousel carrying `operator_copy`;
 *     - the operator asked for their own story / opinion / experience, or (ENG-977) to use only their own
 *       copy or figures ("no research", "no web search", "only my figures") — read newest first across their
 *       turns since the last piece, their answers (never the agent's questions) and the message that
 *       carries the draft, each with the draft taken out — or chose an opinion reframe this turn, or the
 *       copy REVISES the own-copy piece this conversation already made;
 *     - the copy is a real draft (40+ words or 3+ sentences, not a request) …
 *     - … and the operator's own words, found in what THEY supplied in this conversation, read whole:
 *       their messages and their answers (never text the agent read out of an image), and (ENG-978) the
 *       text of a PDF or Word report they attached, extracted by the server at upload. Copy taken from
 *       such a report needs no separate ask: the operator handed us the material to make it from.
 *     When they did not ask, nothing here applies: ENG-890's path runs exactly as before.
 *     Review round 3, finding 3 — a read that fails here is `read_error`, and the producers then fail
 *     SOFT: an article the ordinary rescue resolves is ENG-890's path; only with none (own copy the only
 *     way) is it retried. A turn with no task row to read is `unverifiable`, never retried.
 *  2. {@link persistOwnCopyArticle} — after the call's free validations: ONE grounding `news` row per
 *     draft per conversation (`source_type = 'operator_copy'`), reused across turns with its support,
 *     updated when new research backs the same draft, a new row for a new (revised) draft.
 *
 * Support is the named article, THIS turn's latest verified research, or the support this
 * conversation's own-copy piece already had — only when it is ABOUT the draft (shared names and
 * terms), never for a reframed opinion (R12), and never the conversation's earlier ordinary article
 * (ENG-389 carry: how Aurum's retry became an IPO explainer).
 */

export type OwnCopyNotReason =
  /** No carousel `operator_copy`: the existing path, untouched. */
  | 'no_operator_copy'
  /** No agent task (or task row) to read the operator's words from: the existing path. */
  | 'unverifiable'
  /** They did not ask for their own story / opinion: ENG-890's path, untouched. */
  | 'not_asked'
  /** They asked, but the copy is not a draft / not their words: never grounded as own copy. */
  | 'not_a_draft'
  | 'not_operators_words'

export interface OwnCopyPlan {
  fields: OwnCopyArticleFields
  /** The supporting article's full persisted sources; `[]` when none. */
  sources: unknown
  supportingArticleId: string | null
  actorUserId: string
  workspaceId: string
}

/** ENG-1528 — the shelf idea a plan was built from (`decideClientIdea`), else undefined. */
export function clientIdeaItemIdOf(plan: OwnCopyPlan | null | undefined): string | undefined {
  const origin = plan?.fields.article_detail_json.own_copy.origin
  return origin?.kind === 'knowledge_idea' ? origin.item_id : undefined
}

export type OwnCopyDecision =
  | { kind: 'not_own_copy'; reason: OwnCopyNotReason; operator: OperatorBriefLoaded | null }
  | { kind: 'own_copy'; plan: OwnCopyPlan; operator: OperatorBriefLoaded }
  | { kind: 'read_error'; message: string }

export interface OwnCopyGroundingInput {
  actorUserId: string
  workspaceId: string
  /** The turn's `agent_tasks.id`: where the operator's own words are read from. */
  taskId: string | null | undefined
  conversationId: string | null | undefined
  modality: string
  operatorCopy: string | undefined
  /** Server-side turn state: `reframe_as_opinion` ran with the operator's consent this turn. */
  opinionReframed: boolean
  suppliedArticleId: string | null
  /** The article this turn's LATEST research verified (`latestVerifiedResearchArticleId`), or null. */
  latestResearchArticleId: string | null
}

type NewsRow = {
  news_id: string
  title?: string | null
  summary?: string | null
  search_keyword?: string | null
  deep_research_article?: string | null
  sources?: unknown
  source_type?: string | null
  article_detail_json?: unknown
}

const NEWS_SUPPORT_COLUMNS = 'news_id, title, summary, search_keyword, deep_research_article, sources, source_type, article_detail_json'
/** This conversation's own-copy rows read back, newest first: the same draft's row and the latest one. */
const PRIOR_OWN_COPY_ROWS = 10

const readError = (what: string, message: string): OwnCopyDecision => ({
  kind: 'read_error',
  message: `${what} could not be read; retry the run (${message})`,
})

export async function decideOwnCopy(client: SupabaseClient, input: OwnCopyGroundingInput): Promise<OwnCopyDecision> {
  const copy = input.operatorCopy
  if (input.modality !== 'carousel' || !copy) return { kind: 'not_own_copy', reason: 'no_operator_copy', operator: null }
  const taskId = (input.taskId ?? '').trim()
  if (!taskId) return { kind: 'not_own_copy', reason: 'unverifiable', operator: null }

  const words = await loadOperatorWords(client, {
    taskId,
    workspaceId: input.workspaceId,
    conversationId: input.conversationId,
  })
  // Review round 3, finding 3 — a turn row that does not exist is not retried (the existing path); a
  // transient failure is never read as "the operator never wrote this".
  if (!words) return { kind: 'not_own_copy', reason: 'unverifiable', operator: null }
  if (words.readFailed) {
    return { kind: 'read_error', message: "The operator's messages could not be read to check their copy; retry the run" }
  }
  const operator: OperatorBriefLoaded = { brief: words.brief, context: words.context, plannedHeadline: words.plannedHeadline }
  // ENG-978 — the reports the operator attached in this conversation, as the server read them at upload.
  // Read only when they could change the answer (no ask, or copy not found in their messages), so a
  // request settled by their messages costs no storage reads. A failed read counts as no report: the
  // ordinary path runs, as it did before reports could be attached.
  let documentTexts: string[] | null = null
  const documents = async (): Promise<string[]> => {
    if (documentTexts) return documentTexts
    const loaded = await loadConversationDocumentTexts(client, {
      workspaceId: input.workspaceId,
      taskId,
      conversationId: input.conversationId,
    }).catch(() => null)
    if (!loaded) console.error('[own-copy] attached documents could not be read; treating as none')
    documentTexts = (loaded ?? []).map((document) => document.text)
    return documentTexts
  }

  const conversation = input.conversationId?.trim() || `task:${taskId}`
  const { data: priorData, error: priorError } = await client
    .from('news')
    .select(NEWS_SUPPORT_COLUMNS)
    .eq('source_type', OPERATOR_COPY_SOURCE_TYPE)
    .eq('publisher_id', input.actorUserId)
    .eq('article_detail_json->own_copy->>conversation', conversation)
    .order('created_at', { ascending: false })
    .limit(PRIOR_OWN_COPY_ROWS)
  if (priorError) return readError('The own-copy articles', priorError.message)
  // ENG-1528 — a client idea's row is the shelf's words, not the operator's: it is never a draft their
  // copy could be a revision of, and never support for it.
  const priorRows = ((priorData ?? []) as NewsRow[]).filter((row) => !isClientIdeaArticle(readOwnCopyArticle(row)))
  const latestPriorDraft = readOwnCopyArticle(priorRows[0])?.draft ?? ''

  // The ask, from the operator's own words only.
  const messages = [words.message, ...words.earlierMessages].filter(Boolean)
  const carrier = [...messages, ...words.conversationAnswers].reduce(
    (best, text) => (sharedDraftWords(copy, text) > sharedDraftWords(copy, best) ? text : best),
    messages[0] ?? '',
  )
  const newestFirst = [
    ...[...words.requestAnswers].reverse(),
    words.message,
    ...[...words.requestMessages].reverse(),
    carrier,
  ]
  const revision = Boolean(latestPriorDraft) && isRevisionOf(copy, latestPriorDraft)
  // ENG-978 — copy taken from a report the operator attached is their material: like a revision, it
  // needs no story / "only my figures" ask (their newest explicit ask for a report still governs).
  const fromDocument = async () => (await documents()).some((text) => operatorCopyIsOperatorsOwn(copy, text))
  // Only a real draft is taken out of their words: a one-line request passed as "copy" is still their
  // ask, and is then refused below as not a draft.
  const draftProblem = ownCopyDraftProblem(copy)
  const ask = ownCopyAskedFor(newestFirst, draftProblem ? null : copy)
  const suppliedWords = [...messages, ...words.conversationAnswers].join('\n')
  // ENG-980 — what the operator's own words say about the brand: its claims (labelled, not judged
  // against the news) and the sentences that stay checked. From the messages they TYPED only: never an
  // answer (review round 1 — a clicked option is the agent's wording), an attached report or a page.
  const brand = await loadBrandClaimContext(client, input.workspaceId)
  const typedWords = messages.join('\n')
  // ENG-980 PR 3 — or on the Brand Kit's approved list ("What we can say about ourselves").
  const brandClaims = readBrandClaimsIn(copy, { operatorWords: typedWords, kitClaims: brand.kitClaims, brandNames: brand.names, regulated: brand.regulated })
  // ENG-980 — a short statement the operator wrote about their own brand ("say we make the best coffee
  // in Dubai") is their copy: it needs no story ask and no 40 words. Never for a regulated client (all
  // of whose claims are checked as before), never a request passed as copy, never copy they did not write.
  const brandStatement = draftProblem === 'too_short'
    && !brand.regulated
    && !opensAsARequest(copy)
    && brandClaims.claims.length + brandClaims.checked.length > 0
    && operatorCopyIsOperatorsOwn(copy, typedWords)
  // Review round 3, finding 5 — a revision of this conversation's own-copy piece needs no new ask, but
  // their newest explicit ask for a report still overrides it, same draft or not.
  // ENG-978 — with copy from their attached report, only an explicit NEWS ask is a report ask: "here's our
  // report on Q3" names the document. A story ask negated ("not storytelling") is no news ask either.
  const draftOrNull = draftProblem ? null : copy
  const decidingText = newestFirst.find((text) => ownCopyAsk(text, draftOrNull) !== null) ?? ''
  const reportAsk = ask === 'report' && !((await fromDocument()) && !asksForNewsPiece(decidingText, draftOrNull))
  if (!input.opinionReframed && (reportAsk || (ask === null && !revision && !brandStatement && !(await fromDocument())))) {
    return { kind: 'not_own_copy', reason: 'not_asked', operator }
  }
  if (draftProblem && !brandStatement) return { kind: 'not_own_copy', reason: 'not_a_draft', operator }
  // ENG-978 — a draft may join their message and their report ("open with my line, then the report's figures").
  if (
    !operatorCopyIsOperatorsOwn(copy, suppliedWords)
    && !operatorCopyIsOperatorsOwn(copy, [suppliedWords, ...(await documents())].join('\n'))
  ) {
    return { kind: 'not_own_copy', reason: 'not_operators_words', operator }
  }

  // ENG-975 — "exact copy, do not change anything": the deck is their copy word for word. Never for a
  // reframed opinion, which is written from their words, not as them.
  const exact = !input.opinionReframed && ownCopyExactAskedFor(newestFirst, copy)
  // ONE row per draft per conversation (and per mode: a reframed opinion carries no sources, R12; an
  // exact-copy piece is its own row, so asking for it exactly after a first piece takes effect).
  const mode = input.opinionReframed ? 'reframed_opinion' : exact ? 'own_copy_exact' : 'own_copy'
  const key = createHash('sha256').update([conversation, mode, copy].join('\n')).digest('hex')
  const sameDraftRow = priorRows.find((row) => ownCopyKey(row) === key) ?? null

  let support: OwnCopySupport | null = null
  if (!input.opinionReframed) {
    const found = await findSupport(client, input, copy, priorRows.filter((row) => row !== sameDraftRow))
    if (found.kind === 'read_error') return found
    // No new support this turn: the draft keeps what backed it ("Retry the carousel").
    support = found.support ?? (sameDraftRow ? storedSupport(sameDraftRow) : null)
  }
  return {
    kind: 'own_copy',
    operator,
    plan: {
      fields: buildOwnCopyArticle(copy, support, { key, conversation, ...(exact ? { exact } : {}), brandClaims }),
      sources: support?.sources ?? [],
      supportingArticleId: support?.articleId ?? null,
      actorUserId: input.actorUserId,
      workspaceId: input.workspaceId,
    },
  }
}

export type ClientIdeaDecision =
  | { kind: 'own_copy'; plan: OwnCopyPlan; operator: OperatorBriefLoaded | null }
  | { kind: 'refused'; message: string }
  | { kind: 'read_error'; message: string }

/**
 * ENG-1528 — "turn this idea into a script": the draft is a client idea the SERVER reads off the
 * knowledge shelf by its id, never text the model passes. That is why the own-copy ask, the 40-word
 * minimum and the operator's-own-words check do not apply here: the idea was put on the shelf by the
 * client's owner or the A47 team (`shelf-access.ts`; no agent tool writes the shelf), so the model
 * cannot launder its own words through it.
 *
 * Re-checks the turn's actor exactly as the shelf routes do — owner or staff, never a review-only guest
 * — because the durable handler's context carries no capability. No news search: the row has no
 * support, so every figure in the idea is flagged, and the piece's class comes from the check on the
 * WRITTEN piece (`pipeline.ts`), failing closed to `own_copy_unsupported`.
 */
export async function decideClientIdea(
  client: SupabaseClient,
  input: { actorUserId: string; workspaceId: string; conversationId: string | null | undefined; taskId: string | null | undefined; ideaId: string; modality: string },
): Promise<ClientIdeaDecision> {
  if (!CLIENT_IDEA_MODALITIES.has(input.modality)) {
    return { kind: 'refused', message: 'An idea from the knowledge shelf can be turned into a script or an article (modality "text") for now. Ask for that, or write the carousel from the idea in your own words.' }
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.ideaId)) {
    return { kind: 'refused', message: 'That idea_id is not an idea on this client\'s knowledge shelf. Use an id from the ideas listed in your context.' }
  }
  const actor = await resolveWorkspaceActor(input.workspaceId, input.actorUserId, client)
  if (!actor.ok) {
    return actor.reason === 'infra_error'
      ? { kind: 'read_error', message: 'Who may use the knowledge shelf could not be checked; retry the run' }
      : { kind: 'refused', message: 'The knowledge shelf is private to the client\'s owner and the A47 team.' }
  }
  if (!(await canUseShelf(client, input.actorUserId, actor.via))) {
    return { kind: 'refused', message: 'The knowledge shelf is private to the client\'s owner and the A47 team.' }
  }
  const { data, error } = await client
    .from('workspace_knowledge_items')
    .select('id, kind, title, sections, is_enabled, updated_at')
    .eq('id', input.ideaId)
    .eq('client_workspace_id', input.workspaceId)
    .maybeSingle()
  if (error) return { kind: 'read_error', message: `The idea could not be read; retry the run (${error.message})` }
  const item = data as { id: string; kind: string; sections: Array<{ text?: unknown }> | null; is_enabled: boolean; updated_at: string } | null
  if (!item || item.kind !== 'idea') {
    return { kind: 'refused', message: 'That idea_id is not an idea on this client\'s knowledge shelf. Use an id from the ideas listed in your context.' }
  }
  if (!item.is_enabled) return { kind: 'refused', message: 'That idea is switched off on the knowledge shelf. Ask the operator to switch it on first.' }
  const idea = (item.sections ?? []).map((section) => (typeof section.text === 'string' ? section.text : '')).join('\n').trim()
  if (!idea) return { kind: 'refused', message: 'That idea on the knowledge shelf is empty.' }

  // The operator's request around the idea ("a 60-second script, for parents") still reaches the writer
  // as their brief, exactly as for any other piece. A failed read is no brief, never a failed run.
  const taskId = (input.taskId ?? '').trim()
  const words = taskId
    ? await loadOperatorWords(client, { taskId, workspaceId: input.workspaceId, conversationId: input.conversationId }).catch(() => null)
    : null
  const operator: OperatorBriefLoaded | null = words && !words.readFailed
    ? { brief: words.brief, context: words.context, plannedHeadline: words.plannedHeadline }
    : null

  const conversation = input.conversationId?.trim() || `task:${taskId || 'none'}`
  // One row per idea per conversation, and a new one when the idea is edited on the shelf.
  const key = createHash('sha256').update([conversation, 'client_idea', item.id, item.updated_at].join('\n')).digest('hex')
  return {
    kind: 'own_copy',
    plan: {
      fields: buildOwnCopyArticle(idea, null, { key, conversation, origin: { kind: 'knowledge_idea', item_id: item.id } }),
      sources: [],
      supportingArticleId: null,
      actorUserId: input.actorUserId,
      workspaceId: input.workspaceId,
    },
    operator,
  }
}

function ownCopyDetail(row: NewsRow | null | undefined): Record<string, unknown> {
  const detail = row?.article_detail_json && typeof row.article_detail_json === 'object'
    ? (row.article_detail_json as { own_copy?: unknown }).own_copy
    : null
  return detail && typeof detail === 'object' && !Array.isArray(detail) ? detail as Record<string, unknown> : {}
}

const ownCopyKey = (row: NewsRow): string | null => {
  const key = ownCopyDetail(row).key
  return typeof key === 'string' ? key : null
}

/** An own-copy row's own support, as it was stored. */
function storedSupport(row: NewsRow): OwnCopySupport | null {
  const stored = readOwnCopyArticle(row)
  if (!stored || !hasNonSocialSource(normalizeSources(row.sources))) return null
  const articleId = ownCopyDetail(row).supporting_article_id
  return { articleId: typeof articleId === 'string' ? articleId : null, research: stored.supportingResearch, sources: row.sources }
}

/**
 * The research that backs THIS draft: the named article, this turn's latest verified research, or the
 * support this conversation's own-copy piece already had — each only when it is about the draft and
 * cites a non-social source.
 */
async function findSupport(
  client: SupabaseClient,
  input: OwnCopyGroundingInput,
  draft: string,
  priorRows: readonly NewsRow[],
): Promise<{ kind: 'ok'; support: OwnCopySupport | null } | { kind: 'read_error'; message: string }> {
  const candidates = [...new Set([input.suppliedArticleId, input.latestResearchArticleId]
    .map((id) => (id ?? '').trim())
    .filter(Boolean))]
  const rows: NewsRow[] = []
  for (const articleId of candidates) {
    const { data, error } = await client
      .from('news')
      .select(NEWS_SUPPORT_COLUMNS)
      .eq('news_id', articleId)
      .or(accessibleArticleFilter(input.actorUserId))
      .maybeSingle()
    if (error) return { kind: 'read_error', message: `Article could not be read; retry the run (${error.message})` }
    if (data) rows.push(data as NewsRow)
  }
  for (const row of [...rows, ...priorRows]) {
    // A set with no source, or only social posts, backs nothing (ENG-176 U8's rule).
    if (!hasNonSocialSource(normalizeSources(row.sources))) continue
    const earlierOwnCopy = readOwnCopyArticle(row)
    const support: OwnCopySupport = earlierOwnCopy
      // An own-copy row is backed by what backed it, never by its own draft.
      ? { articleId: (ownCopyDetail(row).supporting_article_id as string | null) ?? null, research: earlierOwnCopy.supportingResearch, sources: row.sources }
      : { articleId: row.news_id, research: row.deep_research_article || row.summary || '', sources: row.sources }
    const about = earlierOwnCopy
      ? [earlierOwnCopy.supportingResearch, ...normalizeSources(row.sources).map((source) => source.title ?? '')].join('\n')
      : [row.title, row.summary, row.search_keyword].filter(Boolean).join('\n')
    if (researchIsAboutDraft(draft, about)) return { kind: 'ok', support }
  }
  return { kind: 'ok', support: null }
}

/**
 * The grounding row, after the call's free validations. ONE row per draft per conversation: a retry
 * reuses it with its support; new research that backs the same draft updates its support; a revised
 * draft is a new row. Kept out of every article pool (`isArticlePoolRow`, `editor_approved` false);
 * `research_cacheable` stays false and `search_news` reads editorial rows only.
 */
export async function persistOwnCopyArticle(
  client: SupabaseClient,
  plan: OwnCopyPlan,
): Promise<{ ok: true; articleNewsId: string } | { ok: false; message: string }> {
  const detail = plan.fields.article_detail_json.own_copy
  const { data: existing, error: lookupError } = await client
    .from('news')
    .select('news_id, article_detail_json')
    .eq('source_type', OPERATOR_COPY_SOURCE_TYPE)
    .eq('publisher_id', plan.actorUserId)
    .eq('article_detail_json->own_copy->>key', detail.key)
    // Review round 3, finding 10 — the same row every time, should two ever share the key.
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (lookupError) return { ok: false, message: `The own-copy article could not be read; retry the run (${lookupError.message})` }
  const row = existing as NewsRow | null
  if (row?.news_id) {
    // Review round 3, finding 10 — support is only ever REPLACED by new support, never wiped: a turn
    // that found none keeps what already backs the draft.
    if (!plan.supportingArticleId || ownCopyDetail(row).supporting_article_id === plan.supportingArticleId) {
      return { ok: true, articleNewsId: row.news_id }
    }
    const { error: updateError } = await client
      .from('news')
      .update({
        sources: plan.sources,
        deep_research_article: plan.fields.deep_research_article,
        article_detail_json: plan.fields.article_detail_json,
      })
      .eq('news_id', row.news_id)
    if (updateError) return { ok: false, message: `The own-copy article could not be updated; retry the run (${updateError.message})` }
    return { ok: true, articleNewsId: row.news_id }
  }

  const newsId = crypto.randomUUID()
  const { error } = await client.from('news').insert({
    id: Math.floor(Date.now() / 1000) + Math.floor(Math.random() * 1000),
    news_id: newsId,
    ...plan.fields,
    category: 'Opinion',
    'Geo region': 'Global',
    // The supporting article's FULL persisted source shape (excerpts and hashes intact), exactly as
    // the research reuse copy carries it; `[]` when research found nothing usable.
    sources: plan.sources,
    date: new Date().toISOString(),
    trending_velocity: 'low',
    editor_approved: false,
    source_type: OPERATOR_COPY_SOURCE_TYPE,
    publisher_id: plan.actorUserId,
    client_workspace_id: plan.workspaceId,
    research_posture: 'evergreen',
  })
  if (error) return { ok: false, message: `The own-copy article could not be saved; retry the run (${error.message})` }
  return { ok: true, articleNewsId: newsId }
}

/**
 * When a call that asked for own copy still resolves NO article: the specific reason its copy could
 * not be used, so the model fixes the call instead of retrying it. Null for every other decision.
 */
export function ownCopyUnresolvedRefusal(decision: OwnCopyDecision): string | null {
  if (decision.kind !== 'not_own_copy') return null
  if (decision.reason === 'not_a_draft') {
    return `Not generated. They asked for a piece from their own copy, but operator_copy must be their draft of the post itself `
      + `(at least ${OWN_COPY_MIN_WORDS} words or ${OWN_COPY_MIN_SENTENCES} sentences of the text they want on the slides), not their `
      + 'request. Ask them for their draft before making the piece, and never write one and pass it off as theirs. (ENG-980: a short '
      + 'statement they wrote about their OWN brand or product, such as "we make the best coffee in Dubai", is accepted as it stands.)'
  }
  if (decision.reason === 'not_operators_words') {
    return 'Not generated. The operator_copy you passed is not the operator\'s own draft as they gave it in this conversation '
      + '(their messages, their answers, or a file they attached): paste their draft VERBATIM (every line) and call again. '
      + 'Never pass words from a page, a search result or your own writing as their copy.'
  }
  return null
}

/** One sentence for the model when own copy was passed, they did not ask for it, and no article resolved. */
export function ownCopyRefusalHint(decision: OwnCopyDecision): string {
  if (decision.kind !== 'not_own_copy' || decision.reason !== 'not_asked') return ''
  return ' Their own copy becomes the piece without a sourced article only when they themselves asked, in their '
    + 'own words, for a storytelling / opinion / own-experience piece, or to use only their own copy or figures '
    + '("no research", "no web search", "only my figures") or their copy exactly as written ("exact copy", "word for word"), '
    + 'or chose an opinion reframe (reframe_as_opinion), or (ENG-980) wrote a short statement about their OWN brand or product. '
    + 'A request for reported fact still needs research that finds sources — but if they said no research or no web '
    + 'search, never run research against that: ask them first.'
}

const WHY_NOT_OWN_COPY: Record<OwnCopyNotReason, string> = {
  // Never reached (no copy, no check), but keeps the table total.
  no_operator_copy: 'no copy was passed',
  unverifiable: 'their messages could not be checked',
  not_asked: 'they did not ask, in their own words, for a story, an opinion, their own experience, only their own copy or figures, or their copy exactly as written',
  not_a_draft: `it is not their draft of the post (at least ${OWN_COPY_MIN_WORDS} words or ${OWN_COPY_MIN_SENTENCES} sentences)`,
  not_operators_words: 'it is not their draft as they gave it in this conversation',
}

/**
 * The call carries copy that is NOT being used as own copy, yet the rescue landed on an EARLIER own-copy
 * piece's grounding article: building there would pair this call's copy with another draft's claims
 * and class. Refused — pointing FORWARD (their newest draft, verbatim), never back to the old one. A
 * read failure is its own, retryable outcome — and so is landing there when the own-copy check itself
 * could not read (review round 3, finding 3): only the own-copy decision may build on that row.
 */
export async function ownCopyFallbackRefusal(
  client: SupabaseClient,
  decision: OwnCopyDecision,
  articleId: string,
  actorUserId: string,
): Promise<{ kind: 'refuse'; message: string } | { kind: 'read_error'; message: string } | null> {
  if (decision.kind === 'own_copy' || (decision.kind === 'not_own_copy' && decision.reason === 'no_operator_copy')) return null
  const { data, error } = await client
    .from('news')
    .select('source_type')
    .eq('news_id', articleId)
    .or(accessibleArticleFilter(actorUserId))
    .maybeSingle()
  if (error) return { kind: 'read_error', message: `Article could not be read; retry the run (${error.message})` }
  if ((data as { source_type?: unknown } | null)?.source_type !== OPERATOR_COPY_SOURCE_TYPE) return null
  if (decision.kind === 'read_error') return decision
  return {
    kind: 'refuse',
    message: 'Not generated. This would be built on the earlier piece made from the operator\'s own copy, but the '
      + `operator_copy you passed cannot be used as their own copy: ${WHY_NOT_OWN_COPY[decision.reason]}. If they gave a new `
      + 'or revised draft, pass it VERBATIM in operator_copy and it is made from that. If they asked for a report, research '
      + 'the topic and generate from that article.',
  }
}

/**
 * ENG-893 — only a PERSON approves the client's own copy while a claim in it no source supports is
 * flagged (`own_copy_unsupported`): in the workspace (the review route, the panel). The agent never
 * records that approval, on any turn, whoever asks; a reject stays allowed. Null otherwise.
 */
export function ownCopyApprovalRefusal(contentClass: unknown): string | null {
  if (contentClass !== 'own_copy_unsupported') return null
  return 'Not approved. This piece is the client\'s own copy and makes claims no source backs, so only a person may '
    + 'approve it, in the workspace. Leave it pending review and tell the operator to check the flagged claims and '
    + 'approve it there.'
}
