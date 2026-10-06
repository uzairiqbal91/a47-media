import type { SupabaseClient } from '@supabase/supabase-js'
import type { ChatPreferenceRow, ChatPreferenceSource } from './types'

const PROMPT_LIMIT = 8
const PROMPT_MAX_CHARS = 1200

function parseSource(value: unknown): ChatPreferenceSource {
  switch (value) {
    case 'explicit':
    case 'dreamed':
    case 'elicited':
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

export async function loadChatPreferences(
  client: SupabaseClient,
  workspaceId: string,
  limit = PROMPT_LIMIT,
): Promise<Array<{ id: string; rule_text: string; signature: string; source: ChatPreferenceSource }>> {
  const queryLimit = limit <= PROMPT_LIMIT ? Math.max(limit * 4, 32) : limit
  const { data, error } = await client
    .from('workspace_chat_preferences')
    .select('id, rule_text, signature, source')
    .eq('client_workspace_id', workspaceId)
    .order('created_at', { ascending: false })
    .limit(queryLimit)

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

export function formatChatPreferencesForPrompt(
  prefs: Array<{ rule_text: string; signature: string }>,
  maxChars = PROMPT_MAX_CHARS,
): string | null {
  if (prefs.length === 0) return null

  const lines: string[] = []
  let used = 0
  for (const pref of prefs) {
    const safeText = sanitizeRuleText(pref.rule_text)
    if (!safeText) continue
    const line = `- ${safeText}`
    if (used + line.length + 1 > maxChars) break
    lines.push(line)
    used += line.length + 1
  }
  return lines.length > 0 ? lines.join('\n') : null
}

export async function listChatPreferences(
  client: SupabaseClient,
  workspaceId: string,
): Promise<ChatPreferenceRow[]> {
  const { data, error } = await client
    .from('workspace_chat_preferences')
    .select(
      'id, client_workspace_id, conversation_id, rule_text, signature, source, created_by, created_at',
    )
    .eq('client_workspace_id', workspaceId)
    .order('created_at', { ascending: false })
    .limit(50)

  if (error) throw error
  return (data ?? []).map((row) => ({
    id: String(row.id),
    client_workspace_id: String(row.client_workspace_id),
    conversation_id: row.conversation_id ? String(row.conversation_id) : null,
    rule_text: String(row.rule_text),
    signature: String(row.signature),
    source: parseSource(row.source),
    created_by: row.created_by ? String(row.created_by) : null,
    created_at: String(row.created_at),
  }))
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
  },
): Promise<'recorded' | 'duplicate'> {
  const { error, data } = await client
    .from('workspace_chat_preferences')
    .upsert(
      {
        client_workspace_id: params.workspaceId,
        conversation_id: params.conversationId,
        rule_text: params.ruleText,
        signature: params.signature,
        source: params.source,
        created_by: params.actorUserId,
      },
      { onConflict: 'client_workspace_id,signature', ignoreDuplicates: true },
    )
    .select('id')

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
  },
): Promise<'recorded' | 'duplicate'> {
  return insertPreference(client, { ...params, source: 'explicit' })
}

/** Insert only. Never updates an existing row — explicit remember cannot be auto-replaced. */
export async function insertDreamedPreference(
  client: SupabaseClient,
  params: {
    workspaceId: string
    actorUserId: string
    conversationId: string | null
    ruleText: string
    signature: string
  },
): Promise<'recorded' | 'duplicate'> {
  return insertPreference(client, { ...params, source: 'dreamed' })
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

export async function loadRecentUserMessages(
  client: SupabaseClient,
  conversationId: string,
  limit = DREAM_MESSAGE_WINDOW,
): Promise<string[]> {
  const { data, error } = await client
    .from('agent_messages')
    .select('content')
    .eq('conversation_id', conversationId)
    .eq('role', 'user')
    .eq('message_type', 'text')
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error || !data) return []
  return [...data]
    .reverse()
    .map((row) => (typeof row.content === 'string' ? row.content.trim() : ''))
    .filter(Boolean)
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

export async function deleteChatPreference(
  client: SupabaseClient,
  params: { workspaceId: string; preferenceId: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data, error } = await client
    .from('workspace_chat_preferences')
    .delete()
    .eq('id', params.preferenceId)
    .eq('client_workspace_id', params.workspaceId)
    .select('id')
    .maybeSingle()

  if (error) return { ok: false, error: error.message }
  if (!data) return { ok: false, error: 'Preference not found' }
  return { ok: true }
}
