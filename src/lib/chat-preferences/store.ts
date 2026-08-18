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
  const { error, data } = await client
    .from('workspace_chat_preferences')
    .upsert(
      {
        client_workspace_id: params.workspaceId,
        conversation_id: params.conversationId,
        rule_text: params.ruleText,
        signature: params.signature,
        source: 'explicit',
        created_by: params.actorUserId,
      },
      { onConflict: 'client_workspace_id,signature', ignoreDuplicates: true },
    )
    .select('id')

  if (error) throw error
  return data?.[0]?.id ? 'recorded' : 'duplicate'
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
