import type { SupabaseClient } from '@supabase/supabase-js'
import { queryInChunks } from '@/lib/db/query-in-chunks'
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

/** Desks with a user text message since `sinceIso`, most recently active first. */
export async function loadRecentlyActiveWorkspaceIds(
  client: SupabaseClient,
  sinceIso: string,
  messageScanLimit = 1000,
): Promise<string[]> {
  const { data, error } = await client
    .from('agent_messages')
    .select('workspace_id')
    .eq('role', 'user')
    .eq('message_type', 'text')
    .gte('created_at', sinceIso)
    .order('created_at', { ascending: false })
    .limit(messageScanLimit)

  if (error) throw error
  return uniqueIdsInOrder((data ?? []).map((row) => row.workspace_id))
}

export async function loadActiveWorkspaceOwners(
  client: SupabaseClient,
  workspaceIds: string[],
): Promise<Array<{ id: string; created_by: string }>> {
  return queryInChunks(workspaceIds, async (chunk) => {
    const { data, error } = await client
      .from('client_workspaces')
      .select('id, created_by')
      .in('id', chunk)
      .is('archived_at', null)
    if (error) throw error
    return (data ?? []).map((row) => ({
      id: String(row.id),
      created_by: String(row.created_by),
    }))
  })
}

export async function loadRecentlyActiveConversations(
  client: SupabaseClient,
  workspaceId: string,
  sinceIso: string,
  limit: number,
): Promise<Array<{ id: string; title: string | null }>> {
  const { data, error } = await client
    .from('agent_messages')
    .select('conversation_id')
    .eq('workspace_id', workspaceId)
    .eq('role', 'user')
    .eq('message_type', 'text')
    .gte('created_at', sinceIso)
    .order('created_at', { ascending: false })
    .limit(200)

  if (error) throw error
  const ids = uniqueIdsInOrder((data ?? []).map((row) => row.conversation_id)).slice(0, limit)
  if (ids.length === 0) return []

  const rows = await queryInChunks(ids, async (chunk) => {
    const { data: conversations, error: conversationError } = await client
      .from('agent_conversations')
      .select('id, title')
      .in('id', chunk)
      .eq('workspace_id', workspaceId)
      .is('archived_at', null)
    if (conversationError) throw conversationError
    return conversations ?? []
  })

  const byId = new Map(
    rows.map((row) => [
      String(row.id),
      { id: String(row.id), title: row.title ? String(row.title) : null },
    ]),
  )
  return ids.flatMap((id) => {
    const row = byId.get(id)
    return row ? [row] : []
  })
}

/** Dreamed lines only. Typed remember / elicited must never match this filter. */
export async function deleteExpiredDreamedPreferences(
  client: SupabaseClient,
  olderThanIso: string,
): Promise<number> {
  const { data, error } = await client
    .from('workspace_chat_preferences')
    .delete()
    .eq('source', 'dreamed')
    .lt('created_at', olderThanIso)
    .select('id')

  if (error) throw error
  return data?.length ?? 0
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
