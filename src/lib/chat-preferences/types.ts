export const CHAT_PREFERENCE_SOURCES = ['explicit', 'dreamed', 'elicited', 'passive'] as const
export type ChatPreferenceSource = (typeof CHAT_PREFERENCE_SOURCES)[number]

export const HABIT_REVIEW_STATUSES = ['pending', 'kept', 'removed'] as const
export type HabitReviewStatus = (typeof HABIT_REVIEW_STATUSES)[number]

export interface ChatPreferenceRow {
  id: string
  client_workspace_id: string
  conversation_id: string | null
  rule_text: string
  signature: string
  source: ChatPreferenceSource
  created_by: string | null
  created_at: string
  review_status: HabitReviewStatus
  decided_at: string | null
  decided_by: string | null
}

export const CHAT_PREFERENCE_NAP_KINDS = ['explicit', 'passive'] as const
export type ChatPreferenceNapKind = (typeof CHAT_PREFERENCE_NAP_KINDS)[number]

export interface PreferenceNapInput {
  workspaceId: string
  actorUserId: string
  userMessage: string
  conversationId: string | null
  /** Set by the enqueue step. Absent = derive from remember-shaped talk (ENG-320 tests). */
  kind?: ChatPreferenceNapKind
  /** Staff check path: distill and return the verdict, do not write. */
  dryRun?: boolean
}

export interface WorkspacePassiveScanKeep {
  conversationId: string
  title: string | null
  rule_text: string
  signature: string
}

export interface WorkspacePassiveScanThread {
  conversationId: string
  title: string | null
  keep: boolean
  rule_text: string
  signature: string
  drop_reason: string
}

/** Config "Check all chats": one pass per open thread, newest first. */
export interface WorkspacePassiveScanResult {
  status: 'scanned'
  checked: number
  empty: number
  capped: boolean
  keeps: WorkspacePassiveScanKeep[]
  /** Rows actually inserted on this scan. Empty on a dry run. */
  recorded: WorkspacePassiveScanKeep[]
  threads: WorkspacePassiveScanThread[]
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
