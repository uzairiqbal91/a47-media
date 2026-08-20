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

export async function loadChatPreferences(
  client: SupabaseClient,
  workspaceId: string,
  limit = PROMPT_LIMIT,
): Promise<Array<{ id: string; rule_text: string; signature: string; source: ChatPreferenceSource }>> {
  const { data, error } = await client
    .from('workspace_chat_preferences')
    .select('id, rule_text, signature, source')
    .eq('client_workspace_id', workspaceId)
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error || !data) return []

  return data.map((row) => ({
    id: String(row.id),
    rule_text: String(row.rule_text),
    signature: String(row.signature),
    source: parseSource(row.source),
  }))
}

export function formatChatPreferencesForPrompt(
  prefs: Array<{ rule_text: string; signature: string }>,
  maxChars = PROMPT_MAX_CHARS,
): string | null {
  if (prefs.length === 0) return null

  const lines: string[] = []
  let used = 0
  for (const pref of prefs) {
    const line = `- ${pref.rule_text}`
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

export async function loadRecentUserMessages(
  client: SupabaseClient,
  conversationId: string,
  limit = 4,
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
/** Page size while walking a desk's open threads for overnight dream. */
export const DREAM_CONVERSATION_PAGE = 100
/** Safety ceiling per desk so one pipeline cannot unbounded-spend on distill. */
export const DREAM_CONVERSATION_HARD_CAP = 200

function mapConversationRows(
  data: Array<{ id?: unknown; title?: unknown }> | null,
): Array<{ id: string; title: string | null }> {
  return (data ?? []).map((row) => ({
    id: String(row.id),
    title: row.title ? String(row.title) : null,
  }))
}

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
  return mapConversationRows(data)
}

/** Every open thread on a desk, newest first. Used by the per-workspace dream pipeline. */
export async function loadOpenWorkspaceConversations(
  client: SupabaseClient,
  workspaceId: string,
  cap = DREAM_CONVERSATION_HARD_CAP,
): Promise<{ conversations: Array<{ id: string; title: string | null }>; capped: boolean }> {
  const conversations: Array<{ id: string; title: string | null }> = []
  let offset = 0
  while (conversations.length < cap) {
    const room = cap - conversations.length
    const take = Math.min(DREAM_CONVERSATION_PAGE, room) + 1
    const { data, error } = await client
      .from('agent_conversations')
      .select('id, title')
      .eq('workspace_id', workspaceId)
      .is('archived_at', null)
      .order('created_at', { ascending: false })
      .range(offset, offset + take - 1)
    if (error) throw error
    const rows = mapConversationRows(data)
    if (rows.length === 0) break
    const overflow = rows.length > room
    conversations.push(...rows.slice(0, room))
    if (overflow) return { conversations, capped: true }
    if (rows.length < take) break
    offset += rows.length
  }
  return { conversations, capped: false }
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

export function uniqueIdsInOrder(ids: Array<string | null | undefined>): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of ids) {
    if (!raw) continue
    const id = String(raw)
    if (seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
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
