/**
 * ENG-1526 (ENG-1505 piece 8, 3/5) — the knowledge brief: build it, keep every version, let a person
 * edit it, and turn the facts it found into Confirmed facts. SERVER ONLY; every function takes the
 * service client a route got from `authorizeShelf` and scopes every query to that workspace.
 *
 * ─── When it is rebuilt ───
 *
 * Every shelf change stamps `shelf_changed_at` and schedules a rebuild after {@link BRIEF_QUIET_MS}.
 * A rebuild that wakes to find a NEWER change leaves the work to that change's own rebuild, so a
 * burst — a pull of 18 posts, five files in a row — is one build, not one per item. Only one build
 * runs per workspace (`build_started_at`, claimed with a conditional update).
 *
 * A brief a PERSON edited is never replaced automatically: the shelf changing marks it "the shelf
 * changed since this was edited", and only someone pressing Rebuild replaces it. Their edit stays
 * in the history either way.
 *
 * ─── Facts to confirm ───
 *
 * A fact found in the material is background until a person confirms it (Andre, 21 Oct). Adding it
 * writes a Confirmed fact into the Rules document through the same saver the Rules editor uses, so
 * it is stamped with who vouched for it — and, like confirming any fact there, it is staff only.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { callOpenRouterWithFinishReason, parseAIResponse, type OpenRouterCompletion } from '@/lib/ai/openrouter'
import { recordOpenRouterCost } from '@/lib/ai/openrouter-cost-ledger'
import { RESEARCH_SYNTHESIS_SETTINGS } from '@/lib/ai/text-models'
import { readFacts, FACT_CONFIRMED, type CompanyFact, type CompanyFactFieldKey } from '@/lib/clients/company-facts'
import { getCurrentGuidelineVersion } from '@/lib/clients/editorial-guideline-persistence'
import { saveGuidelineInPlace } from '@/lib/clients/editorial-guideline-saver'
import type { EditorialGuidelinePayload } from '@/types/database'

import { buildBriefPrompt, checkBriefReply, type BriefFact, type BriefFactKind, type BriefSourceItem } from './knowledge-brief-prompt'
import { brandSetupHrefForKnowledge, type KnowledgeSection } from './knowledge-shelf'
import { ShelfError } from './shelf-store'

export const BRIEF_LEDGER_OPERATION = 'knowledge_brief'
export const BRIEF_TAG = 'knowledge.brief'
/** How long the shelf must stay still before a rebuild starts. */
export const BRIEF_QUIET_MS = 20_000
/**
 * A build claimed longer ago than this died (a crash, a timeout) and may be claimed again. Just past
 * the routes' 300 s `maxDuration`: no live build can be older.
 */
const BUILD_STALE_MS = 330_000
/** Builds after a change that landed DURING a build, while the slot is still held. */
const MAX_FOLLOW_UP_BUILDS = 2
/** The function's own limit (`maxDuration` on every route that builds), less a margin to save and release. */
export const BUILD_BUDGET_MS = 280_000
/** A round needs this much of the budget left to start: the model's 150 s timeout plus reading and saving. */
const ROUND_NEEDS_MS = 170_000
const LEFT_OVER_CHANGE = 'The shelf changed again during the rebuild. Press Rebuild to include the newest changes.'
/** Automatic rebuilds per workspace per hour; past this, a person presses Rebuild. Each is a paid call. */
export const AUTO_BUILDS_PER_HOUR = 15
const BRIEF_EDIT_MAX_CHARS = 20_000

const BRIEFS = 'workspace_knowledge_briefs'
const STATE = 'workspace_knowledge_brief_state'

export interface BriefVersionSummary {
  id: string
  versionNumber: number
  origin: 'generated' | 'edited'
  createdAt: string
  itemCount: number
}

export interface BriefView {
  current: (BriefVersionSummary & { bodyMd: string; facts: BriefFact[] }) | null
  versions: BriefVersionSummary[]
  /** A build is running now. */
  building: boolean
  /** The shelf changed after the current version was written. */
  outOfDate: boolean
  /** The last build failed, and why (a sentence). Null once a build succeeds. */
  error: string | null
}

interface BriefRow {
  id: string
  version_number: number
  origin: 'generated' | 'edited'
  created_at: string
  source_item_ids: string[] | null
  shelf_changed_at: string | null
  body_md?: string
  facts?: BriefFact[] | null
}

interface StateRow {
  shelf_changed_at: string | null
  build_started_at: string | null
  build_error: string | null
}

function summary(row: BriefRow): BriefVersionSummary {
  return { id: row.id, versionNumber: row.version_number, origin: row.origin, createdAt: row.created_at, itemCount: row.source_item_ids?.length ?? 0 }
}

async function readState(client: SupabaseClient, workspaceId: string): Promise<StateRow | null> {
  const { data, error } = await client.from(STATE).select('shelf_changed_at, build_started_at, build_error').eq('client_workspace_id', workspaceId).maybeSingle()
  if (error) throw new ShelfError(`The brief's status could not be read: ${error.message}`, 500)
  return (data as StateRow | null) ?? null
}

async function readCurrent(client: SupabaseClient, workspaceId: string): Promise<BriefRow | null> {
  const { data, error } = await client
    .from(BRIEFS)
    .select('id, version_number, origin, created_at, source_item_ids, shelf_changed_at, body_md, facts')
    .eq('client_workspace_id', workspaceId)
    .eq('is_current', true)
    .maybeSingle()
  if (error) throw new ShelfError(`The brief could not be read: ${error.message}`, 500)
  return (data as BriefRow | null) ?? null
}

const isLive = (startedAt: string | null, now = Date.now()) => Boolean(startedAt) && now - Date.parse(startedAt!) < BUILD_STALE_MS

export async function loadBriefView(client: SupabaseClient, workspaceId: string): Promise<BriefView> {
  const [current, state, history] = await Promise.all([
    readCurrent(client, workspaceId),
    readState(client, workspaceId),
    client
      .from(BRIEFS)
      .select('id, version_number, origin, created_at, source_item_ids, shelf_changed_at')
      .eq('client_workspace_id', workspaceId)
      .order('version_number', { ascending: false })
      .limit(30),
  ])
  if (history.error) throw new ShelfError(`The brief's history could not be read: ${history.error.message}`, 500)
  const changed = state?.shelf_changed_at ? Date.parse(state.shelf_changed_at) : null
  const writtenFrom = current?.shelf_changed_at ? Date.parse(current.shelf_changed_at) : null
  return {
    current: current ? { ...summary(current), bodyMd: current.body_md ?? '', facts: current.facts ?? [] } : null,
    versions: ((history.data ?? []) as BriefRow[]).map(summary),
    building: isLive(state?.build_started_at ?? null),
    outOfDate: changed !== null && (writtenFrom === null || changed > writtenFrom),
    error: state?.build_error ?? null,
  }
}

/** One version's text, for the history view. */
export async function loadBriefVersion(client: SupabaseClient, workspaceId: string, versionId: string): Promise<{ bodyMd: string; versionNumber: number } | null> {
  const { data, error } = await client.from(BRIEFS).select('body_md, version_number').eq('client_workspace_id', workspaceId).eq('id', versionId).maybeSingle()
  if (error) throw new ShelfError(`That version could not be read: ${error.message}`, 500)
  const row = data as { body_md: string; version_number: number } | null
  return row ? { bodyMd: row.body_md, versionNumber: row.version_number } : null
}

/** Stamp a shelf change. Returns the stamp, which the rebuild it schedules compares against. */
export async function markShelfChanged(client: SupabaseClient, workspaceId: string, now = new Date()): Promise<string> {
  const at = now.toISOString()
  // A new change also clears an old failure: the rebuild it schedules is the next attempt.
  const { error } = await client.from(STATE).upsert({ client_workspace_id: workspaceId, shelf_changed_at: at, build_error: null, updated_at: at }, { onConflict: 'client_workspace_id' })
  if (error) console.error('[knowledge-brief] could not stamp a shelf change', { workspaceId, error: error.message })
  return at
}

/** Claim the one build slot for this workspace. False when a live build already holds it. */
async function claimBuild(client: SupabaseClient, workspaceId: string, now = Date.now()): Promise<boolean> {
  const at = new Date(now).toISOString()
  await client.from(STATE).upsert({ client_workspace_id: workspaceId, updated_at: at }, { onConflict: 'client_workspace_id', ignoreDuplicates: true })
  const staleBefore = new Date(now - BUILD_STALE_MS).toISOString()
  const { data, error } = await client
    .from(STATE)
    .update({ build_started_at: at, build_error: null, updated_at: at })
    .eq('client_workspace_id', workspaceId)
    .or(`build_started_at.is.null,build_started_at.lt.${staleBefore}`)
    .select('client_workspace_id')
  if (error) throw new ShelfError(`The brief could not start: ${error.message}`, 500)
  return (data ?? []).length > 0
}

async function releaseBuild(client: SupabaseClient, workspaceId: string, buildError: string | null) {
  const { error } = await client
    .from(STATE)
    .update({ build_started_at: null, build_error: buildError, updated_at: new Date().toISOString() })
    .eq('client_workspace_id', workspaceId)
  if (error) console.error('[knowledge-brief] could not release the build slot', { workspaceId, error: error.message })
}

export type BuildOutcome =
  | { status: 'built'; versionNumber: number; facts: number; costUsd: number | null }
  | { status: 'busy' }
  | { status: 'superseded' }
  | { status: 'kept_edit' }
  /** {@link AUTO_BUILDS_PER_HOUR} automatic rebuilds already ran this hour. */
  | { status: 'capped' }
  | { status: 'failed'; reason: string }

export interface BuildDeps {
  callModel?: typeof callOpenRouterWithFinishReason
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  /** When this invocation must be done (epoch ms). Defaults to {@link BUILD_BUDGET_MS} from the call. */
  deadline?: number
}

/**
 * The rebuild a shelf change schedules (inside `after()`): wait for the shelf to settle, then build —
 * unless a newer change will, or a person's edit is current.
 */
export async function rebuildWhenSettled(
  client: SupabaseClient,
  params: { workspaceId: string; actorUserId: string; changedAt: string; clientName: string },
  deps: BuildDeps = {},
): Promise<BuildOutcome> {
  const deadline = deps.deadline ?? (deps.now?.() ?? Date.now()) + BUILD_BUDGET_MS
  await (deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))))(BRIEF_QUIET_MS)
  const state = await readState(client, params.workspaceId)
  if (state?.shelf_changed_at && Date.parse(state.shelf_changed_at) > Date.parse(params.changedAt)) return { status: 'superseded' }
  const current = await readCurrent(client, params.workspaceId)
  if (current?.origin === 'edited') return { status: 'kept_edit' }
  if (await autoBuildsCapped(client, params.workspaceId, deps.now?.() ?? Date.now())) {
    // Only the error line: the build slot may belong to someone else's build.
    await client
      .from(STATE)
      .update({ build_error: `The brief was rebuilt ${AUTO_BUILDS_PER_HOUR} times in the last hour, so it waits now. Press Rebuild when the shelf is ready.`, updated_at: new Date().toISOString() })
      .eq('client_workspace_id', params.workspaceId)
    return { status: 'capped' }
  }
  return buildBrief(client, { ...params, manual: false }, { ...deps, deadline })
}

/**
 * True when this hour already paid for {@link AUTO_BUILDS_PER_HOUR} brief calls. Counted from the cost
 * ledger, so a call whose reply could not be used counts too: it was paid for all the same.
 */
async function autoBuildsCapped(client: SupabaseClient, workspaceId: string, now: number): Promise<boolean> {
  const { count, error } = await client
    .from('workspace_cost_ledger')
    .select('id', { count: 'exact', head: true })
    .eq('client_workspace_id', workspaceId)
    .eq('operation', BRIEF_LEDGER_OPERATION)
    .gte('created_at', new Date(now - 60 * 60 * 1000).toISOString())
  // A count we cannot read does not stop a build: the slot already bounds it to one at a time.
  return !error && (count ?? 0) >= AUTO_BUILDS_PER_HOUR
}

/**
 * Build a new version from everything switched on. Never throws: a failure is recorded on the state row.
 *
 * While it holds the slot, a change that lands DURING a build is built too (up to
 * {@link MAX_FOLLOW_UP_BUILDS} more rounds): that change's own rebuild found the slot busy and
 * stood down, so nobody else will. `manual` (a person pressed Rebuild) may replace a person's edit;
 * an automatic round never does, even one that started before the edit was saved.
 */
export async function buildBrief(
  client: SupabaseClient,
  params: { workspaceId: string; actorUserId: string | null; clientName: string; manual?: boolean },
  deps: BuildDeps = {},
): Promise<BuildOutcome> {
  const { workspaceId } = params
  const now = deps.now ?? Date.now
  const deadline = deps.deadline ?? now() + BUILD_BUDGET_MS
  try {
    if (!(await claimBuild(client, workspaceId, now()))) return { status: 'busy' }
  } catch (e) {
    return { status: 'failed', reason: (e as Error).message }
  }
  try {
    let outcome: BuildOutcome = { status: 'superseded' }
    // Left set when the loop stops with a change still unbuilt, so the panel says so instead of
    // "rebuilding in a moment" for a rebuild nobody will run.
    let leftOver: string | null = null
    for (let round = 0; ; round++) {
      const once = await buildOnce(client, { ...params, manual: round === 0 && params.manual === true }, now, deps)
      outcome = once.outcome
      leftOver = null
      if (outcome.status !== 'built') break
      const state = await readState(client, workspaceId)
      const changedSince = state?.shelf_changed_at && Date.parse(state.shelf_changed_at) > Date.parse(once.builtFrom)
      if (!changedSince) break
      if (round >= MAX_FOLLOW_UP_BUILDS || deadline - now() < ROUND_NEEDS_MS) { leftOver = LEFT_OVER_CHANGE; break }
      if (await autoBuildsCapped(client, workspaceId, now())) {
        leftOver = `The brief was rebuilt ${AUTO_BUILDS_PER_HOUR} times in the last hour, so it waits now. Press Rebuild when the shelf is ready.`
        break
      }
    }
    await releaseBuild(client, workspaceId, leftOver)
    return outcome
  } catch (e) {
    const reason = (e as Error).message
    console.error('[knowledge-brief] build failed', { workspaceId, reason })
    await releaseBuild(client, workspaceId, `The brief could not be rebuilt: ${reason}. Try Rebuild again.`)
    return { status: 'failed', reason }
  }
}

/** One round: read the shelf, ask the model, check the reply, save. Throws on failure; the caller records it. */
async function buildOnce(
  client: SupabaseClient,
  params: { workspaceId: string; actorUserId: string | null; clientName: string; manual: boolean },
  now: () => number,
  deps: BuildDeps,
): Promise<{ outcome: BuildOutcome; builtFrom: string }> {
  const { workspaceId, actorUserId, clientName } = params
  // The change this round answers to: read AFTER claiming, so a change during the round marks it out of date.
  const state = await readState(client, workspaceId)
  const builtFrom = state?.shelf_changed_at ?? new Date(now()).toISOString()
  const { data, error } = await client
    .from('workspace_knowledge_items')
    .select('id, kind, title, sections')
    .eq('client_workspace_id', workspaceId)
    .eq('is_enabled', true)
    .order('created_at', { ascending: true })
  if (error) throw new Error(`the shelf could not be read: ${error.message}`)
  const items = ((data ?? []) as Array<{ id: string; kind: BriefSourceItem['kind']; title: string; sections: KnowledgeSection[] | null }>)
    .map((row) => ({ ...row, sections: row.sections ?? [] }))
    .filter((item) => item.sections.some((s) => s.text.trim()))
  const previous = await readCurrent(client, workspaceId)
  // An automatic round never replaces a person's edit (`rebuildWhenSettled` checked before the
  // wait; this catches one saved since).
  if (previous?.origin === 'edited' && !params.manual) return { outcome: { status: 'kept_edit' }, builtFrom }

  let bodyMd = ''
  let facts: BriefFact[] = []
  let completion: OpenRouterCompletion | null = null
  if (items.length > 0) {
    const prompt = buildBriefPrompt(clientName, items)
    completion = await (deps.callModel ?? callOpenRouterWithFinishReason)(prompt.system, prompt.user, {
      model: RESEARCH_SYNTHESIS_SETTINGS.model,
      reasoning: RESEARCH_SYNTHESIS_SETTINGS.reasoning,
      temperature: 0.3,
      maxTokens: 6_000,
      responseFormat: { type: 'json_object' },
      timeout: 150_000,
      maxRetries: 1,
      tag: BRIEF_TAG,
      workspaceId,
    })
    // Charged before the reply is judged: a reply we cannot use still cost money.
    await recordOpenRouterCost(client, { workspaceId, actorUserId, operation: BRIEF_LEDGER_OPERATION, completion })
    if (completion.finishReason !== 'stop') throw new Error('the reply was cut off before it finished')
    const checked = checkBriefReply(parseAIResponse(completion.content), items, prompt.labels, previous?.facts ?? [], await confirmedFactValues(client, workspaceId))
    if (!checked) throw new Error('the reply could not be read')
    bodyMd = checked.bodyMd
    facts = checked.facts
  }

  const { data: saved, error: saveError } = await client.rpc('save_knowledge_brief_version', {
    p_workspace_id: workspaceId,
    p_body_md: bodyMd,
    p_facts: facts,
    p_origin: 'generated',
    p_source_item_ids: items.map((item) => item.id),
    p_shelf_changed_at: builtFrom,
    p_model: items.length > 0 ? RESEARCH_SYNTHESIS_SETTINGS.model : null,
    p_cost_usd: completion?.costUsd ?? null,
    p_created_by: actorUserId,
    // The version this round started from: a person's edit saved during the round wins.
    p_expected_version: previous?.version_number ?? 0,
  })
  if (saveError) throw new Error(`the brief could not be saved: ${saveError.message}`)
  const row = (saved as Array<{ version_number: number; stale: boolean }> | null)?.[0]
  if (row && !row.stale) await carryDecisionsMadeDuringBuild(client, workspaceId, previous, facts)
  if (row?.stale) return { outcome: { status: 'kept_edit' }, builtFrom }
  return { outcome: { status: 'built', versionNumber: row?.version_number ?? 0, facts: facts.length, costUsd: completion?.costUsd ?? null }, builtFrom }
}

/** A person's own wording, saved as a new version. Refused when the brief moved since they opened it. */
export async function saveEditedBrief(
  client: SupabaseClient,
  params: { workspaceId: string; actorUserId: string; bodyMd: unknown; basedOnVersion: unknown },
): Promise<{ versionNumber: number }> {
  const body = typeof params.bodyMd === 'string' ? params.bodyMd.replace(/\r\n?/g, '\n').trim() : ''
  if (body.length > BRIEF_EDIT_MAX_CHARS) throw new ShelfError(`The brief is ${body.length.toLocaleString('en-US')} characters — keep it under ${BRIEF_EDIT_MAX_CHARS.toLocaleString('en-US')}.`, 400)
  const based = typeof params.basedOnVersion === 'number' && Number.isInteger(params.basedOnVersion) ? params.basedOnVersion : null
  if (based === null) throw new ShelfError('Say which version you edited.', 400)
  const current = await readCurrent(client, params.workspaceId)
  const state = await readState(client, params.workspaceId)
  const { data, error } = await client.rpc('save_knowledge_brief_version', {
    p_workspace_id: params.workspaceId,
    p_body_md: body,
    // The facts belong to what the shelf says, not to the wording: they carry over unchanged.
    p_facts: current?.facts ?? [],
    p_origin: 'edited',
    p_source_item_ids: current?.source_item_ids ?? [],
    p_shelf_changed_at: current?.shelf_changed_at ?? state?.shelf_changed_at ?? null,
    p_model: null,
    p_cost_usd: null,
    p_created_by: params.actorUserId,
    p_expected_version: based,
  })
  if (error) throw new ShelfError(`The brief could not be saved: ${error.message}`, 500)
  const row = (data as Array<{ version_number: number; stale: boolean }> | null)?.[0]
  if (!row || row.stale) throw new ShelfError('The brief changed while you were editing it. Copy your wording, reload, and edit the newest version.', 409)
  return { versionNumber: row.version_number }
}

const FACT_FIELD: Record<BriefFactKind, CompanyFactFieldKey> = {
  product: 'section_20.products',
  person: 'section_20.key_people',
  history: 'section_20.history',
  milestone: 'section_20.milestones',
}

/** The company-fact fields of a Rules document, however the payload is shaped. */
function factFields(payload: unknown): Record<string, { value?: unknown }> | undefined {
  const section = (payload as EditorialGuidelinePayload | undefined)?.sections?.section_20 as { fields?: Record<string, { value?: unknown }> } | undefined
  return section?.fields
}

/** Every Confirmed fact's wording, so a rebuild does not ask again about one already confirmed. */
async function confirmedFactValues(client: SupabaseClient, workspaceId: string): Promise<string[]> {
  const version = await getCurrentGuidelineVersion(client, { workspaceId }).catch(() => null)
  const fields = factFields(version?.json_payload)
  return Object.values(FACT_FIELD).flatMap((key) => readFacts(fields?.[key]?.value).map((fact) => fact.value))
}

/**
 * One fact's decision, on the CURRENT version, by id, in one statement (`set_knowledge_brief_fact_status`):
 * a decision about a fact is state, not a new version of the wording, and two decisions at once must both stand.
 * Null back means the fact is not on the current version (a rebuild replaced it): said, not swallowed.
 */
async function setFactStatus(client: SupabaseClient, workspaceId: string, factId: string, status: BriefFact['status']) {
  const { data, error } = await client.rpc('set_knowledge_brief_fact_status', { p_workspace_id: workspaceId, p_fact_id: factId, p_status: status })
  if (error) throw new ShelfError(`That fact could not be updated: ${error.message}`, 500)
  if (data === null) throw new ShelfError('The brief was rebuilt just now. Reload to see the newest facts.', 409)
}

/**
 * A decision someone made WHILE the model was writing landed on the version this build replaced.
 * Re-read that version and put each decision onto the matching fact of the new one.
 */
async function carryDecisionsMadeDuringBuild(client: SupabaseClient, workspaceId: string, previous: BriefRow | null, built: readonly BriefFact[]) {
  if (!previous) return
  const { data } = await client.from(BRIEFS).select('facts').eq('id', previous.id).eq('client_workspace_id', workspaceId).maybeSingle()
  const before = new Map((previous.facts ?? []).map((f) => [f.id, f.status]))
  const now = ((data as { facts?: BriefFact[] | null } | null)?.facts ?? []).filter((f) => f.status !== 'open' && before.get(f.id) !== f.status)
  for (const decided of now) {
    if (built.some((f) => f.id === decided.id && f.status !== decided.status)) {
      await client.rpc('set_knowledge_brief_fact_status', { p_workspace_id: workspaceId, p_fact_id: decided.id, p_status: decided.status })
    }
  }
}

/**
 * Decide one fact to confirm. `dismiss` marks it not-a-fact (it stays dismissed across rebuilds).
 * `confirm` writes it into Confirmed facts, stamped with who vouched — staff only, as in the Rules editor.
 */
export async function decideBriefFact(
  client: SupabaseClient,
  params: { workspaceId: string; factId: string; decision: unknown; actor: { userId: string; displayName: string | null; isStaff: boolean } },
): Promise<BriefFact> {
  const current = await readCurrent(client, params.workspaceId)
  const fact = current?.facts?.find((f) => f.id === params.factId)
  if (!current || !fact) throw new ShelfError('That fact is no longer in the brief. Reload to see the newest list.', 404)
  if (params.decision === 'dismiss') {
    await setFactStatus(client, params.workspaceId, fact.id, 'dismissed')
    return { ...fact, status: 'dismissed' }
  }
  if (params.decision !== 'confirm') throw new ShelfError('Choose to add the fact or dismiss it.', 400)
  if (!params.actor.isStaff) throw new ShelfError('Your account manager confirms facts before the writers may state them.', 403)
  if (fact.status === 'added') return fact

  const { data: item } = await client.from('workspace_knowledge_items').select('source_url').eq('id', fact.itemId).eq('client_workspace_id', params.workspaceId).maybeSingle()
  const sourceUrl = (item as { source_url?: string | null } | null)?.source_url || brandSetupHrefForKnowledge(params.workspaceId)

  // The Rules document moves under other editors too: re-read and retry once on a stale save.
  for (let attempt = 0; attempt < 2; attempt++) {
    const version = await getCurrentGuidelineVersion(client, { workspaceId: params.workspaceId })
    if (!version) throw new ShelfError('This client has no Rules document yet, so there is nowhere to confirm a fact. Set up Rules first.', 409)
    const field = FACT_FIELD[fact.kind]
    const fields = factFields(version.json_payload)
    const existing: CompanyFact[] = readFacts(fields?.[field]?.value)
    const added: CompanyFact = { id: `shelf-${fact.id}`, value: fact.claim, sourceUrl, marker: FACT_CONFIRMED }
    const next = existing.some((f) => f.id === added.id) ? existing : [...existing, added]
    const result = await saveGuidelineInPlace(client, {
      versionId: version.id,
      jsonPayloadPatch: { sections: { section_20: { fields: { [field]: { value: next } } } } } as never,
      expectedVersion: (version as { version: number }).version,
      editSource: 'am_inline',
      actor: { userId: params.actor.userId, displayName: params.actor.displayName },
    })
    if (result.status === 'stale' || result.status === 'not_current') continue
    if (result.status !== 'ok') throw new ShelfError(`The fact could not be added to Confirmed facts (${result.status}).`, 500)
    if (result.droppedKeys.some((dropped) => dropped.key.includes(field))) {
      throw new ShelfError('The Rules document did not take the fact. Add it in Rules › Company facts instead.', 500)
    }
    await setFactStatus(client, params.workspaceId, fact.id, 'added')
    return { ...fact, status: 'added' }
  }
  throw new ShelfError('The Rules document kept changing while the fact was added. Try again.', 409)
}
