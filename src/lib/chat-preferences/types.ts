export const CHAT_PREFERENCE_SOURCES = ['explicit', 'dreamed', 'elicited'] as const
export type ChatPreferenceSource = (typeof CHAT_PREFERENCE_SOURCES)[number]

export interface ChatPreferenceRow {
  id: string
  client_workspace_id: string
  conversation_id: string | null
  rule_text: string
  signature: string
  source: ChatPreferenceSource
  created_by: string | null
  created_at: string
}

export interface PreferenceNapInput {
  workspaceId: string
  actorUserId: string
  userMessage: string
  conversationId: string | null
}

export interface DistilledPreference {
  keep: boolean
  rule_text: string
  signature: string
  drop_reason: string
}

export type RecordExplicitResult =
  | { status: 'recorded'; rule_text: string; signature: string }
  | { status: 'duplicate'; rule_text: string; signature: string }
  | { status: 'dropped'; drop_reason: string }
