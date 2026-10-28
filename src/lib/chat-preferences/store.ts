import type { SupabaseClient } from '@supabase/supabase-js'
import { HABIT_REVIEW, parseHabitReviewStatus, unansweredReviewCutoff } from './review'
import type { ChatPreferenceRow, ChatPreferenceSource, HabitReviewStatus } from './types'

export const PROMPT_LIMIT = 8
const PROMPT_MAX_CHARS = 1200

const REMOVED_AT_MIGRATION =
  'supabase/migrations/20261020_02_chat_preference_removed_at.sql'

/** True when this database has not had `removed_at` added yet. */
export function missingRemovedAtColumn(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  return /removed_at/i.test(error?.message ?? '')
}

/** True when a query failed because `hint` is not on this database yet. */
export function preferenceSchemaGap(
  error: { code?: string; message?: string } | null | undefined,
  hint: string,
): boolean {
  const message = error?.message ?? ''
  if (!message.toLowerCase().includes(hint.toLowerCase())) return false
  const code = error?.code ?? ''
  return (
    code === '42P01' ||
    code === '42703' ||
    code === 'PGRST204' ||
    code === 'PGRST205' ||
    /schema cache|does not exist/i.test(message)
  )
}

/**
 * A removed habit may return only when a chat after `removed_at` states it again.
 * The same older chats the dream already read must not put it back.
 */
export function habitMayRevive(
  removedAt: string,
  evidenceAt: string | null | undefined,
): boolean {
  if (!evidenceAt) return false
  const removedMs = Date.parse(removedAt)
  const evidenceMs = Date.parse(evidenceAt)
  if (!Number.isFinite(removedMs) || !Number.isFinite(evidenceMs)) return false
  return evidenceMs > removedMs
}

function parseSource(value: unknown): ChatPreferenceSource {
  switch (value) {
    case 'explicit':
    case 'dreamed':
    case 'elicited':
    case 'passive':
      return value
    default:
      return 'explicit'
  }
}

export function preferExplicitChatPreferences<T extends { source: ChatPreferenceSource }>(
  rows: T[],
  limit: number,
): T[] {
  const explicit = rows.filter((row) => row.source === 'explicit')
  const rest = rows.filter((row) => row.source !== 'explicit')
  return [...explicit, ...rest].slice(0, limit)
}

type PreferenceQueryError = { code?: string; message: string }

const REVIEW_COLUMNS = new Set(['review_status', 'decided_at', 'decided_by'])

function stripReviewColumns(columns: string): string {
  return columns
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && !REVIEW_COLUMNS.has(part))
    .join(', ')
}

/**
 * Active rows for one workspace. `removed_at` is a filter, not a selected column:
 * a missing column retries without the filter so the prompt does not go blank
 * before the migration is applied. `review_status` is the same kind of filter:
 * pending and kept stay in the prompt, removed does not. Any other error is
 * returned to the caller.
 */
async function selectWorkspacePreferences(
  client: SupabaseClient,
  workspaceId: string,
  columns: string,
  limit: number,
): Promise<{ data: Array<Record<string, unknown>> | null; error: PreferenceQueryError | null }> {
  const run = async (hideRemoved: boolean, filterReview: boolean, selected: string) => {
    let query = client
      .from('workspace_chat_preferences')
      .select(selected)
      .eq('client_workspace_id', workspaceId)
    if (hideRemoved) query = query.is('removed_at', null)
    if (filterReview) query = query.in('review_status', ['pending', 'kept'])
    // This table is not in the generated Database type, so the client types the
    // row as an error string. The columns are the ones this file has always read.
    return await query.order('created_at', { ascending: false }).limit(limit) as {
      data: Array<Record<string, unknown>> | null
      error: PreferenceQueryError | null
    }
  }

  let filtered = await run(true, true, columns)
  if (filtered.error && preferenceSchemaGap(filtered.error, 'review_status')) {
    filtered = await run(true, false, stripReviewColumns(columns))
  }
  if (filtered.error && missingRemovedAtColumn(filtered.error)) {
    return run(false, false, stripReviewColumns(columns))
  }
  return filtered
}

/**
 * ENG-1527 — {@link loadChatPreferences} that says whether the read worked. The writer's record must
 * tell "no desk habits" from "could not read them"; `loadChatPreferences` folds both into `[]`.
 */
export async function loadChatPreferencesWithStatus(
  client: SupabaseClient,
  workspaceId: string,
): Promise<{ ok: boolean; preferences: Awaited<ReturnType<typeof loadChatPreferences>> }> {
  const { data, error } = await selectWorkspacePreferences(client, workspaceId, 'id, rule_text, signature, source', Math.max(PROMPT_LIMIT * 4, 32))
  if (error || !data) return { ok: false, preferences: [] }
  return {
    ok: true,
    preferences: preferExplicitChatPreferences(
      data.map((row) => ({ id: String(row.id), rule_text: String(row.rule_text), signature: String(row.signature), source: parseSource(row.source) })),
      PROMPT_LIMIT,
    ),
  }
}

export async function loadChatPreferences(
  client: SupabaseClient,
  workspaceId: string,
  limit = PROMPT_LIMIT,
): Promise<Array<{ id: string; rule_text: string; signature: string; source: ChatPreferenceSource }>> {
  const queryLimit = limit <= PROMPT_LIMIT ? Math.max(limit * 4, 32) : limit
  // Do not add columns to this select. Any error, including a missing column,
  // returns [] and would drop every desk habit from the agent prompt.
  // `removed_at` and `review_status` are filters in selectWorkspacePreferences,
  // each retried without the filter when that column is not on the table yet.
  // Pending and kept habits stay. Removed habits do not.
  const { data, error } = await selectWorkspacePreferences(
    client,
    workspaceId,
    'id, rule_text, signature, source',
    queryLimit,
  )

  if (error || !data) return []

  return preferExplicitChatPreferences(
    data.map((row) => ({
      id: String(row.id),
      rule_text: String(row.rule_text),
      signature: String(row.signature),
      source: parseSource(row.source),
    })),
    limit,
  )
}

/** One preference occupies at most one line of the prompt. */
const RULE_MAX_CHARS = 200

/**
 * `rule_text` is the only operator-authored string this repo interpolates into the agent's SYSTEM
 * prompt, and it gets there without a human ever approving it: an operator types a sentence, Haiku
 * reshapes it, and the result is injected on every later turn in that workspace. The in-prompt
 * sentence asking the agent to respect safety rules is a request, not a constraint — so the shape of
 * what can be injected is constrained HERE, structurally, at the single formatter every read passes
 * through:
 *   - angle brackets removed, so a rule cannot close `</workspace_chat_preferences>` and continue
 *     outside the block, or open a tag of its own
 *   - newlines and control characters collapsed, so one rule stays one bullet and cannot forge a
 *     section header or a second list
 *   - hard length cap, so no single rule can crowd out the instructions above it
 * This does not make an adversarial preference harmless — no formatter can — but it stops the rule
 * from escaping its container, which is the difference between "a line the agent weighs" and "a line
 * the agent reads as the system talking".
 */
function sanitizeRuleText(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, RULE_MAX_CHARS)
}

export function selectPromptChatPreferences<T extends { rule_text: string }>(
  prefs: T[],
  maxChars = PROMPT_MAX_CHARS,
): T[] {
  const selected: T[] = []
  let used = 0
  for (const pref of prefs) {
    const safeText = sanitizeRuleText(pref.rule_text)
    if (!safeText) continue
    const line = `- ${safeText}`
    if (used + line.length + 1 > maxChars) break
    selected.push(pref)
    used += line.length + 1
  }
  return selected
}

export function formatChatPreferencesForPrompt(
  prefs: Array<{ rule_text: string; signature: string }>,
  maxChars = PROMPT_MAX_CHARS,
): string | null {
  const selected = selectPromptChatPreferences(prefs, maxChars)
  if (selected.length === 0) return null
  return selected.map((pref) => `- ${sanitizeRuleText(pref.rule_text)}`).join('\n')
}

function mapPreferenceRow(row: Record<string, unknown>): ChatPreferenceRow {
  return {
    id: String(row.id),
    client_workspace_id: String(row.client_workspace_id),
    conversation_id: row.conversation_id ? String(row.conversation_id) : null,
    rule_text: String(row.rule_text),
    signature: String(row.signature),
    source: parseSource(row.source),
    created_by: row.created_by ? String(row.created_by) : null,
    created_at: String(row.created_at),
    review_status: parseHabitReviewStatus(row.review_status),
    decided_at: typeof row.decided_at === 'string' ? row.decided_at : null,
    decided_by: typeof row.decided_by === 'string' ? row.decided_by : null,
  }
}

export async function listChatPreferences(
  client: SupabaseClient,
  workspaceId: string,
): Promise<ChatPreferenceRow[]> {
  const { data, error } = await selectWorkspacePreferences(
    client,
    workspaceId,
    'id, client_workspace_id, conversation_id, rule_text, signature, source, created_by, created_at, review_status, decided_at, decided_by',
    50,
  )

  if (error) throw error
  return (data ?? []).map((row) => mapPreferenceRow(row))
}

export interface LearnedHabit extends ChatPreferenceRow {
  /** True when this row is one of the lines `formatChatPreferencesForPrompt` would inject. */
  in_prompt: boolean
}

/** Desk view. Same 8-line / 1,200-character cut the agent prompt uses. */
export async function listLearnedHabits(
  client: SupabaseClient,
  workspaceId: string,
): Promise<LearnedHabit[]> {
  const [rows, promptRows] = await Promise.all([
    listChatPreferences(client, workspaceId),
    loadChatPreferences(client, workspaceId, PROMPT_LIMIT),
  ])
  const inPrompt = new Set(selectPromptChatPreferences(promptRows).map((row) => row.id))
  return rows.map((row) => ({ ...row, in_prompt: inPrompt.has(row.id) }))
}

function passiveSourceRejected(error: { code?: string; message?: string }): boolean {
  if (error.code === '23514') return true
  const message = error.message ?? ''
  return /source/i.test(message) && /check/i.test(message)
}

async function findPreferenceBySignature(
  client: SupabaseClient,
  workspaceId: string,
  signature: string,
): Promise<{ id: string; removedAt: string | null } | null> {
  const lookup = await client
    .from('workspace_chat_preferences')
    .select('id, removed_at')
    .eq('client_workspace_id', workspaceId)
    .eq('signature', signature)
    .maybeSingle()

  if (lookup.error && missingRemovedAtColumn(lookup.error)) {
    const legacy = await client
      .from('workspace_chat_preferences')
      .select('id')
      .eq('client_workspace_id', workspaceId)
      .eq('signature', signature)
      .maybeSingle()
    if (legacy.error) throw legacy.error
    if (!legacy.data?.id) return null
    return { id: String(legacy.data.id), removedAt: null }
  }
  if (lookup.error) throw lookup.error
  if (!lookup.data?.id) return null
  return {
    id: String(lookup.data.id),
    removedAt: lookup.data.removed_at ? String(lookup.data.removed_at) : null,
  }
}

/**
 * Same signature seen again. The counter is how consolidation tells a repeated
 * habit from a one-off. Missing column: leave the row alone.
 */
async function notePreferenceReinforced(
  client: SupabaseClient,
  workspaceId: string,
  preferenceId: string,
): Promise<void> {
  try {
    const read = await client
      .from('workspace_chat_preferences')
      .select('reinforced_count')
      .eq('id', preferenceId)
      .eq('client_workspace_id', workspaceId)
      .maybeSingle()
    if (read.error) {
      if (!preferenceSchemaGap(read.error, 'reinforced_count')) {
        console.error('[chat-preferences] reinforce read:', read.error.message)
      }
      return
    }
    const current =
      typeof read.data?.reinforced_count === 'number' ? read.data.reinforced_count : 1
    const write = await client
      .from('workspace_chat_preferences')
      .update({
        reinforced_count: current + 1,
        last_reinforced_at: new Date().toISOString(),
      })
      .eq('id', preferenceId)
      .eq('client_workspace_id', workspaceId)
    if (write.error && !preferenceSchemaGap(write.error, 'reinforced_count')) {
      console.error('[chat-preferences] reinforce write:', write.error.message)
    }
  } catch (err) {
    console.error(
      '[chat-preferences] reinforce failed:',
      err instanceof Error ? err.message : err,
    )
  }
}

async function insertPreference(
  client: SupabaseClient,
  params: {
    workspaceId: string
    actorUserId: string
    conversationId: string | null
    ruleText: string
    signature: string
    source: ChatPreferenceSource
    /** When the chat that stated this habit was written. Omitted means "not new". */
    evidenceAt?: string | null
  },
): Promise<'recorded' | 'duplicate'> {
  const existing = await findPreferenceBySignature(client, params.workspaceId, params.signature)
  if (existing?.removedAt) {
    if (!habitMayRevive(existing.removedAt, params.evidenceAt)) return 'duplicate'
    const revive = (source: ChatPreferenceSource, withReview: boolean) =>
      client
        .from('workspace_chat_preferences')
        .update({
          removed_at: null,
          rule_text: params.ruleText,
          source,
          conversation_id: params.conversationId,
          created_by: params.actorUserId,
          ...(withReview
            ? { review_status: 'pending', decided_at: null, decided_by: null }
            : {}),
        })
        .eq('id', existing.id)
        .eq('client_workspace_id', params.workspaceId)
    let { error } = await revive(params.source, true)
    if (error && preferenceSchemaGap(error, 'review_status')) {
      const withoutReview = await revive(params.source, false)
      error = withoutReview.error
    }
    if (error && params.source === 'passive' && passiveSourceRejected(error)) {
      const fallback = await revive('dreamed', false)
      error = fallback.error
    }
    if (error) throw error
    await notePreferenceReinforced(client, params.workspaceId, existing.id)
    return 'recorded'
  }
  if (existing) {
    await notePreferenceReinforced(client, params.workspaceId, existing.id)
    return 'duplicate'
  }

  const write = (source: ChatPreferenceSource) =>
    client
      .from('workspace_chat_preferences')
      .upsert(
        {
          client_workspace_id: params.workspaceId,
          conversation_id: params.conversationId,
          rule_text: params.ruleText,
          signature: params.signature,
          source,
          created_by: params.actorUserId,
        },
        { onConflict: 'client_workspace_id,signature', ignoreDuplicates: true },
      )
      .select('id')

  let { error, data } = await write(params.source)
  // Migration 20261020_01 adds 'passive'. Until it is applied, store the nap as dreamed.
  if (error && params.source === 'passive' && passiveSourceRejected(error)) {
    const fallback = await write('dreamed')
    error = fallback.error
    data = fallback.data
  }

  if (error) throw error
  return data?.[0]?.id ? 'recorded' : 'duplicate'
}

export async function upsertExplicitPreference(
  client: SupabaseClient,
  params: {
    workspaceId: string
    actorUserId: string
    conversationId: string | null
    ruleText: string
    signature: string
    /** Defaults to now: the operator just said it, which is after any earlier removal. */
    evidenceAt?: string | null
  },
): Promise<'recorded' | 'duplicate'> {
  return insertPreference(client, {
    ...params,
    source: 'explicit',
    evidenceAt: params.evidenceAt ?? new Date().toISOString(),
  })
}

/**
 * Insert a dreamed or passive habit. An active row with the same signature is left
 * as it is. A removed row is restored only when `evidenceAt` is after `removed_at`.
 */
export async function insertDreamedPreference(
  client: SupabaseClient,
  params: {
    workspaceId: string
    actorUserId: string
    conversationId: string | null
    ruleText: string
    signature: string
    source?: 'dreamed' | 'passive'
    /** Newest user message in the window. Older than `removed_at` does not revive. */
    evidenceAt?: string | null
  },
): Promise<'recorded' | 'duplicate'> {
  return insertPreference(client, {
    ...params,
    source: params.source ?? 'dreamed',
    evidenceAt: params.evidenceAt ?? null,
  })
}

export async function countConversationUserMessages(
  client: SupabaseClient,
  conversationId: string,
): Promise<number> {
  const { count, error } = await client
    .from('agent_messages')
    .select('id', { count: 'exact', head: true })
    .eq('conversation_id', conversationId)
    .eq('role', 'user')
    .eq('message_type', 'text')

  if (error || typeof count !== 'number') return 0
  return count
}

/** Last user texts the dream and the passive nap distill. Keep in step with the fingerprint SQL. */
export const DREAM_MESSAGE_WINDOW = 4

export async function loadRecentUserMessageWindow(
  client: SupabaseClient,
  conversationId: string,
  limit = DREAM_MESSAGE_WINDOW,
): Promise<Array<{ id: string; content: string; createdAt: string }>> {
  const { data, error } = await client
    .from('agent_messages')
    .select('id, content, created_at')
    .eq('conversation_id', conversationId)
    .eq('role', 'user')
    .eq('message_type', 'text')
    .order('created_at', { ascending: false })
    .limit(limit * 2)

  if (error || !data) return []
  const ascending = [...data].sort((a, b) => {
    const time = String(a.created_at).localeCompare(String(b.created_at))
    if (time !== 0) return time
    return String(a.id).localeCompare(String(b.id))
  })
  const nonEmpty = ascending.flatMap((row) => {
    const content = typeof row.content === 'string' ? row.content.trim() : ''
    if (!content) return []
    return [{ id: String(row.id), content, createdAt: String(row.created_at ?? '') }]
  })
  return nonEmpty.slice(-limit)
}

export async function loadRecentUserMessages(
  client: SupabaseClient,
  conversationId: string,
  limit = DREAM_MESSAGE_WINDOW,
): Promise<string[]> {
  const window = await loadRecentUserMessageWindow(client, conversationId, limit)
  return window.map((row) => row.content)
}

/** Newest-created open threads. Caps Haiku calls on the Config scan. */
export const WORKSPACE_PASSIVE_SCAN_CAP = 20
/** Overnight dream: one query per desk, newest first. */
export const DREAM_CONVERSATION_HARD_CAP = 200

export async function loadWorkspaceConversationsForNap(
  client: SupabaseClient,
  workspaceId: string,
  limit = WORKSPACE_PASSIVE_SCAN_CAP,
): Promise<Array<{ id: string; title: string | null }>> {
  const { data, error } = await client
    .from('agent_conversations')
    .select('id, title')
    .eq('workspace_id', workspaceId)
    .is('archived_at', null)
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) throw error
  return (data ?? []).map((row) => ({
    id: String(row.id),
    title: row.title ? String(row.title) : null,
  }))
}

export async function loadLatestWorkspaceConversationId(
  client: SupabaseClient,
  workspaceId: string,
): Promise<string | null> {
  try {
    const rows = await loadWorkspaceConversationsForNap(client, workspaceId, 1)
    return rows[0]?.id ?? null
  } catch {
    return null
  }
}

const WORKSPACE_PAGE = 1000

/** Every live desk. Archived workspaces are skipped. */
export async function loadUnarchivedWorkspaceOwners(
  client: SupabaseClient,
): Promise<Array<{ id: string; created_by: string }>> {
  const out: Array<{ id: string; created_by: string }> = []
  let offset = 0
  while (out.length < 20_000) {
    const { data, error } = await client
      .from('client_workspaces')
      .select('id, created_by')
      .eq('workspace_kind', 'standard')
      .is('archived_at', null)
      .order('id', { ascending: true })
      .range(offset, offset + WORKSPACE_PAGE - 1)
    if (error) throw error
    if (!data || data.length === 0) break
    for (const row of data) {
      out.push({ id: String(row.id), created_by: String(row.created_by) })
    }
    if (data.length < WORKSPACE_PAGE) break
    offset += WORKSPACE_PAGE
  }
  return out
}

export async function conversationBelongsToWorkspace(
  client: SupabaseClient,
  params: { workspaceId: string; conversationId: string },
): Promise<boolean> {
  const { data, error } = await client
    .from('agent_conversations')
    .select('id')
    .eq('id', params.conversationId)
    .eq('workspace_id', params.workspaceId)
    .maybeSingle()
  return !error && Boolean(data?.id)
}

const REVIEW_MIGRATION = 'supabase/migrations/20261028_01_chat_preference_review.sql'

export async function removeChatPreference(
  client: SupabaseClient,
  params: { workspaceId: string; preferenceId: string; actorUserId?: string | null },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const removedAt = new Date().toISOString()
  const write = (withReview: boolean) =>
    client
      .from('workspace_chat_preferences')
      .update(withReview
        ? {
            removed_at: removedAt,
            review_status: 'removed',
            decided_at: removedAt,
            decided_by: params.actorUserId ?? null,
          }
        : { removed_at: removedAt })
      .eq('id', params.preferenceId)
      .eq('client_workspace_id', params.workspaceId)
      .is('removed_at', null)
      .select('id')
      .maybeSingle()

  let { data, error } = await write(true)
  if (error && preferenceSchemaGap(error, 'review_status')) {
    const fallback = await write(false)
    data = fallback.data
    error = fallback.error
  }

  if (error && missingRemovedAtColumn(error)) {
    return {
      ok: false,
      error: `Desk habit removal needs the removed_at column. Apply ${REMOVED_AT_MIGRATION}`,
    }
  }
  if (error) return { ok: false, error: error.message }
  if (!data) return { ok: false, error: 'Preference not found' }
  return { ok: true }
}

export async function restoreChatPreference(
  client: SupabaseClient,
  params: { workspaceId: string; preferenceId: string; reviewStatus?: 'pending' | 'kept' },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const reviewStatus = params.reviewStatus === 'pending' ? 'pending' : 'kept'
  const write = (withReview: boolean) =>
    client
      .from('workspace_chat_preferences')
      .update(withReview
        ? reviewStatus === 'pending'
          ? { removed_at: null, review_status: 'pending', decided_at: null, decided_by: null }
          : { removed_at: null, review_status: 'kept' }
        : { removed_at: null })
      .eq('id', params.preferenceId)
      .eq('client_workspace_id', params.workspaceId)
      .not('removed_at', 'is', null)
      .select('id')
      .maybeSingle()

  let { data, error } = await write(true)
  if (error && preferenceSchemaGap(error, 'review_status')) {
    const fallback = await write(false)
    data = fallback.data
    error = fallback.error
  }

  if (error && missingRemovedAtColumn(error)) {
    return {
      ok: false,
      error: `Desk habit removal needs the removed_at column. Apply ${REMOVED_AT_MIGRATION}`,
    }
  }
  if (error) return { ok: false, error: error.message }
  if (!data) return { ok: false, error: 'Preference not found' }
  return { ok: true }
}

/** Person chose to keep these pending habits. Omitted ids keeps every pending row on the desk. */
export async function keepChatPreferences(
  client: SupabaseClient,
  params: { workspaceId: string; actorUserId: string; ids?: string[] },
): Promise<{ ok: true; ids: string[] } | { ok: false; error: string }> {
  const now = new Date().toISOString()
  let query = client
    .from('workspace_chat_preferences')
    .update({
      review_status: 'kept' satisfies HabitReviewStatus,
      decided_at: now,
      decided_by: params.actorUserId,
    })
    .eq('client_workspace_id', params.workspaceId)
    .is('removed_at', null)
    .eq('review_status', 'pending')
  if (params.ids) query = query.in('id', params.ids)
  const write = await query.select('id')
  if (write.error && preferenceSchemaGap(write.error, 'review_status')) {
    return { ok: false, error: `Desk habit review needs ${REVIEW_MIGRATION}` }
  }
  if (write.error) return { ok: false, error: write.error.message }
  const ids = Array.isArray(write.data)
    ? write.data.flatMap((row) => (row && typeof row === 'object' && 'id' in row && row.id ? [String(row.id)] : []))
    : []
  return { ok: true, ids }
}

/**
 * Pending habits older than the review window are kept. A person did not choose,
 * so decided_by stays empty and the 24h card can still name them.
 */
export async function applyUnansweredHabitReview(
  client: SupabaseClient,
  workspaceId: string,
  now = new Date(),
): Promise<void> {
  const cutoff = unansweredReviewCutoff(now.toISOString())
  if (!cutoff) return
  const write = await client
    .from('workspace_chat_preferences')
    .update({
      review_status: HABIT_REVIEW.defaultDecision,
      decided_at: now.toISOString(),
      decided_by: null,
    })
    .eq('client_workspace_id', workspaceId)
    .is('removed_at', null)
    .eq('review_status', 'pending')
    .lte('created_at', cutoff)
  if (write.error && preferenceSchemaGap(write.error, 'review_status')) return
  if (write.error) {
    console.error('[chat-preferences] unanswered review default:', write.error.message)
  }
}
