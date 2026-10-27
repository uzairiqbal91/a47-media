/**
 * ENG-1002 — which chat reply made (or changed) which piece.
 *
 * A piece records the turn that made it: `runs.metadata.agent_task_id` (ENG-534, since 5 Sep) and
 * the chat on `runs.conversation_id` (older pieces have only the chat). A new version made from chat
 * (add or redo slides, ENG-976; the no-photo choice, ENG-917) is recorded as a `piece_version_made`
 * task event. Nothing here writes; it reads those records and pins each piece to one message:
 *
 *   - the turn's last agent reply (its answer), or the operator's request when the turn has no reply;
 *   - the turn is found by task id, and only for a piece older than the task stamp by time: the
 *     last request sent before the piece's run started.
 *
 * Only messages already on screen can carry a link: a piece whose turn is older than the loaded
 * window has nowhere to go and is left out, never pinned to the wrong reply.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { queryInChunks } from '@/lib/db/query-in-chunks'
import { styleSetNameFromRunMetadata } from '@/lib/brand/style-choice'

/** The task event a chat change writes when it makes a new version of a piece. */
export const PIECE_VERSION_MADE_EVENT = 'piece_version_made'

/** The same window the messages route serves — a link can only sit on a message the chat shows. */
export const CHAT_MESSAGE_WINDOW = 200
const DISPLAYABLE_TYPES = new Set(['text', 'tool_call', 'error', 'status', 'structured_choice'])

export type ChatPieceLinkKind = 'made' | 'changed'

export interface ChatPieceLink {
  contentOutputId: string
  kind: ChatPieceLinkKind
  /** The format's name ("Instagram Carousel"), when the run has one. */
  formatName: string | null
  /** ENG-1561 — the style set the piece was made in, when the engine chose one. Display only. */
  styleSetName?: string | null
}

export interface AnchorMessage {
  id: string
  role: string
  message_type: string
  task_id: string | null
  created_at: string
}

export interface PieceRecord extends ChatPieceLink {
  /** The turn that made or changed it. Null for a piece made before the task stamp existed. */
  taskId: string | null
  /** When its run started (made) or the event was written (changed). */
  at: string
}

function isReply(message: AnchorMessage): boolean {
  return message.role === 'agent' && message.message_type === 'text'
}

function isRequest(message: AnchorMessage): boolean {
  return message.role === 'user'
}

/** The turn's answer, else its request. `turn` is chronological. */
function anchorOfTurn(turn: AnchorMessage[]): string | null {
  for (let i = turn.length - 1; i >= 0; i -= 1) {
    if (isReply(turn[i])) return turn[i].id
  }
  return turn.find(isRequest)?.id ?? null
}

/** The messages of the turn that began with the last request sent at or before `at`. */
function turnAt(messages: AnchorMessage[], at: string): AnchorMessage[] {
  const atMs = Date.parse(at)
  if (Number.isNaN(atMs)) return []
  let start = -1
  for (let i = 0; i < messages.length; i += 1) {
    if (!isRequest(messages[i])) continue
    const sentMs = Date.parse(messages[i].created_at)
    if (Number.isNaN(sentMs) || sentMs > atMs) break
    start = i
  }
  if (start < 0) return []
  let end = start + 1
  while (end < messages.length && !isRequest(messages[end])) end += 1
  return messages.slice(start, end)
}

/**
 * Pins each piece to one message id. `messages` must be chronological. Pure.
 *
 * A piece with a task id goes to that task's turn (dropped when that turn is outside the window); one
 * that predates the stamp goes to the turn its run started in. A piece that matches neither is
 * dropped. A piece is listed once per message; "made" wins over "changed" in the same turn.
 */
export function anchorPieceLinks(
  messages: AnchorMessage[],
  pieces: PieceRecord[],
): Record<string, ChatPieceLink[]> {
  const byTask = new Map<string, AnchorMessage[]>()
  for (const message of messages) {
    if (!message.task_id) continue
    const list = byTask.get(message.task_id) ?? []
    list.push(message)
    byTask.set(message.task_id, list)
  }

  const out: Record<string, ChatPieceLink[]> = {}
  const ordered = [...pieces].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  for (const piece of ordered) {
    // Time is only a fallback for a piece made before the task stamp. A stamped piece whose turn is
    // outside the window is dropped: its run can start after its own turn's last message, so time
    // would pin it to the NEXT reply.
    const anchor = piece.taskId
      ? anchorOfTurn(byTask.get(piece.taskId) ?? [])
      : anchorOfTurn(turnAt(messages, piece.at))
    if (!anchor) continue
    const list = out[anchor] ?? []
    // One chip per piece per reply: a turn that made a piece and then changed it shows "made".
    const listed = list.find((link) => link.contentOutputId === piece.contentOutputId)
    if (listed && piece.kind === 'made') listed.kind = 'made'
    if (!listed) {
      list.push({ contentOutputId: piece.contentOutputId, kind: piece.kind, formatName: piece.formatName, ...(piece.styleSetName ? { styleSetName: piece.styleSetName } : {}) })
    }
    out[anchor] = list
  }
  return out
}

function one<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null
  return value ?? null
}

function specName(run: unknown): string | null {
  const spec = one((run as { format_specs?: unknown } | null)?.format_specs as { spec_name?: unknown } | null)
  return typeof spec?.spec_name === 'string' && spec.spec_name.trim() ? spec.spec_name : null
}

/**
 * The links for one conversation, keyed by message id. The caller has already authorized the viewer
 * on `workspaceId` and checked the conversation belongs to it; every read here is pinned to both.
 */
export async function loadConversationPieceLinks(
  client: SupabaseClient,
  input: { workspaceId: string; conversationId: string },
): Promise<Record<string, ChatPieceLink[]>> {
  const { workspaceId, conversationId } = input

  const { data: newest, error: messagesError } = await client
    .from('agent_messages')
    .select('id, role, message_type, task_id, created_at')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(CHAT_MESSAGE_WINDOW)
  if (messagesError) throw new Error(messagesError.message)
  const messages = ((newest ?? []) as AnchorMessage[])
    .reverse()
    .filter((message) => DISPLAYABLE_TYPES.has(message.message_type))
  if (messages.length === 0) return {}

  // Pieces whose run started inside the window. A run cannot start before the request that made it,
  // so nothing older can anchor on a loaded message. Bounded by the conversation, which no operator
  // fills with a thousand pieces; the row cap is stated so it is never a silent one.
  const { data: made, error: madeError } = await client
    .from('content_outputs')
    .select('id, runs!inner ( created_at, conversation_id, metadata, format_specs!runs_format_spec_id_fkey ( spec_name ) )')
    .eq('client_workspace_id', workspaceId)
    .eq('is_current', true)
    .eq('runs.conversation_id', conversationId)
    .gte('runs.created_at', messages[0].created_at)
    .limit(1000)
  if (madeError) throw new Error(madeError.message)

  const pieces: PieceRecord[] = []
  for (const row of (made ?? []) as Array<{ id: string; runs: unknown }>) {
    const run = one<Record<string, unknown>>(row.runs as Record<string, unknown> | Record<string, unknown>[] | null)
    if (!run || typeof run.created_at !== 'string') continue
    const taskId = (run.metadata as { agent_task_id?: unknown } | null)?.agent_task_id
    pieces.push({
      contentOutputId: row.id,
      kind: 'made',
      formatName: specName(run),
      styleSetName: styleSetNameFromRunMetadata(run.metadata),
      taskId: typeof taskId === 'string' ? taskId : null,
      at: run.created_at,
    })
  }

  // Versions this chat's turns made of any piece in the workspace (the piece may come from another
  // chat, or from the morning routine).
  const taskIds = Array.from(new Set(messages.map((m) => m.task_id).filter((id): id is string => Boolean(id))))
  const events = await queryInChunks(taskIds, async (chunk) => {
    const { data, error } = await client
      .from('agent_task_events')
      .select('task_id, metadata, created_at')
      .eq('workspace_id', workspaceId)
      .eq('event_type', PIECE_VERSION_MADE_EVENT)
      .in('task_id', chunk)
    if (error) throw new Error(error.message)
    return (data ?? []) as Array<{ task_id: string; metadata: { contentOutputId?: unknown } | null; created_at: string }>
  })
  const changedIds = Array.from(new Set(events
    .map((event) => event.metadata?.contentOutputId)
    .filter((id): id is string => typeof id === 'string')))
  const changedRows = await queryInChunks(changedIds, async (chunk) => {
    const { data, error } = await client
      .from('content_outputs')
      .select('id, runs ( metadata, format_specs!runs_format_spec_id_fkey ( spec_name ) )')
      .eq('client_workspace_id', workspaceId)
      .in('id', chunk)
    if (error) throw new Error(error.message)
    return (data ?? []) as Array<{ id: string; runs: unknown }>
  })
  const formatById = new Map(changedRows.map((row) => [row.id, specName(one(row.runs as unknown[] | null))]))
  const styleById = new Map(changedRows.map((row) => [row.id, styleSetNameFromRunMetadata((one(row.runs as unknown[] | null) as { metadata?: unknown } | null)?.metadata)]))
  for (const event of events) {
    const id = event.metadata?.contentOutputId
    if (typeof id !== 'string' || !formatById.has(id)) continue
    pieces.push({
      contentOutputId: id,
      kind: 'changed',
      formatName: formatById.get(id) ?? null,
      styleSetName: styleById.get(id) ?? null,
      taskId: event.task_id,
      at: event.created_at,
    })
  }

  return anchorPieceLinks(messages, pieces)
}
