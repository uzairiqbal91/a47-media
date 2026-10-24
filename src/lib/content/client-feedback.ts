/**
 * ENG-1258 — a client's change request starts one staff chat on that same piece.
 *
 * The client watches the run. They do not get a composer. Staff read the same
 * conversation in the desk chat (its title says it is client feedback) and on the piece.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { randomUUID } from 'node:crypto'

import { clientVisibleUserContent } from '@/lib/automation/client-visible-instruction'
import { AGENT_TASK_STATUSES, TERMINAL_AGENT_TASK_STATUSES } from '@/lib/agent/durable/contracts'
import { createAgentTurn } from '@/lib/agent/durable/task-store'
import { operatorVisibleMessages } from '@/lib/agent/operator-visible-messages'
import { isStaffActor } from '@/lib/workspace/resolve-workspace-actor'

import {
  parseContentLog,
  readPieceLogSnapshot,
  recordFeedbackConversation,
  storedFeedbackConversationId,
} from './content-log'

export const CLIENT_FEEDBACK_TITLE = 'Feedback from the client'

const INSTRUCTION_LIMIT = 10_000
const VISIBLE_MESSAGE_TYPES = new Set(['text', 'tool_call', 'error', 'status', 'structured_choice'])
const OPEN_TASK_STATUSES = AGENT_TASK_STATUSES.filter(
  (status) => !(TERMINAL_AGENT_TASK_STATUSES as readonly string[]).includes(status),
)

const FEEDBACK_MARK = 'This is feedback from the client.'

export function clientFeedbackInstruction(pieceId: string, feedback: string): string {
  const header = [
    FEEDBACK_MARK,
    `Piece id: ${pieceId}.`,
    'Change this same piece. Do not make a new piece.',
    '',
  ].join('\n')
  const note = feedback.trim().slice(0, Math.max(0, INSTRUCTION_LIMIT - header.length))
  return `${header}${note}`.trim()
}

/**
 * Who may run the desk for this feedback.
 * An existing chat stays with the person who started it. A new one uses the piece's
 * publisher when they are staff, otherwise the workspace owner when they are staff.
 */
export function pickClientFeedbackActor(input: {
  conversationId: string | null
  starterId: string | null
  starterIsStaff: boolean
  publisherId: string | null
  publisherIsStaff: boolean
  ownerId: string | null
  ownerIsStaff: boolean
}): string | null {
  if (input.conversationId) return input.starterId && input.starterIsStaff ? input.starterId : null
  if (input.publisherId && input.publisherIsStaff) return input.publisherId
  if (input.ownerId && input.ownerIsStaff) return input.ownerId
  return null
}

export interface FeedbackMessage {
  id: string
  role: 'user' | 'agent' | 'system'
  messageType: 'text' | 'status' | 'error' | 'tool_call' | 'structured_choice'
  content: string
  metadata?: Record<string, unknown>
  createdAt?: string
  senderName?: string | null
  isOwn?: boolean
  fromAutomation?: boolean
}

export interface PieceFeedback {
  conversationId: string | null
  running: boolean
  messages: FeedbackMessage[]
}

const EMPTY_FEEDBACK: PieceFeedback = { conversationId: null, running: false, messages: [] }

interface StartInput {
  client: SupabaseClient
  requesterId: string
  workspaceId: string
  pieceId: string
  feedback: string
  publisherId: string | null
}

type CreateTurn = (input: {
  workspaceId: string
  actorUserId: string
  conversationId?: string
  clientRequestId: string
  instruction: string
}) => Promise<{ id: string; conversationId: string }>

async function dispatchTurn(taskId: string): Promise<void> {
  const { dispatchAgentTask } = await import('@/lib/agent/durable/dispatcher')
  await dispatchAgentTask(taskId)
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** True only when the staff check ran and said this person is not staff. */
async function confirmedClient(client: SupabaseClient, userId: string, pieceId: string): Promise<boolean> {
  const { data, error } = await client.rpc('is_staff', { uid: userId })
  if (error) {
    console.error('[client-feedback] could not tell whether the requester is staff', {
      pieceId,
      error: error.message,
    })
    return false
  }
  return data === false
}

async function conversationStarter(
  client: SupabaseClient,
  conversationId: string,
  workspaceId: string,
): Promise<string | null> {
  const { data, error } = await client
    .from('agent_conversations')
    .select('id, started_by, workspace_id')
    .eq('id', conversationId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  const row = data as { started_by?: string | null; workspace_id?: string | null } | null
  if (!row || row.workspace_id !== workspaceId) return null
  return typeof row.started_by === 'string' ? row.started_by : null
}

/** The staff chat that made this piece, so a change request continues there instead of opening another. */
async function madeInChatId(
  client: SupabaseClient,
  snapshot: { runId: string | null } | null,
  workspaceId: string,
): Promise<string | null> {
  if (!snapshot?.runId) return null
  const { data, error } = await client
    .from('runs')
    .select('conversation_id, metadata')
    .eq('id', snapshot.runId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  const run = data as { conversation_id?: string | null; metadata?: { agent_task_id?: unknown } | null } | null
  const taskId = run?.metadata?.agent_task_id
  if (typeof taskId === 'string') {
    const { data: taskRow, error: taskError } = await client
      .from('agent_tasks')
      .select('conversation_id, trigger_type, workspace_id')
      .eq('id', taskId)
      .maybeSingle()
    if (taskError) throw new Error(taskError.message)
    const task = taskRow as { conversation_id?: string | null; trigger_type?: string | null; workspace_id?: string | null } | null
    if (task?.trigger_type === 'chat' && task.workspace_id === workspaceId && typeof task.conversation_id === 'string') {
      return task.conversation_id
    }
  }
  return typeof run?.conversation_id === 'string' ? run.conversation_id : null
}

async function workspaceOwnerId(client: SupabaseClient, workspaceId: string): Promise<string | null> {
  const { data, error } = await client
    .from('client_workspaces')
    .select('created_by')
    .eq('id', workspaceId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  const owner = (data as { created_by?: string | null } | null)?.created_by
  return typeof owner === 'string' ? owner : null
}

/**
 * Start or continue the staff turn for a client reject.
 * A staff reject, a missing staff actor, or a failed start returns without throwing.
 */
export async function startClientFeedbackTurn(
  input: StartInput,
  deps: { createTurn?: CreateTurn; dispatchTask?: (taskId: string) => Promise<unknown> } = {},
): Promise<{ started: boolean }> {
  const createTurn = deps.createTurn ?? createAgentTurn
  const dispatchTask = deps.dispatchTask ?? dispatchTurn
  try {
    if (!(await confirmedClient(input.client, input.requesterId, input.pieceId))) return { started: false }

    const snapshot = await readPieceLogSnapshot(input.client, input.pieceId)
    const storedId = storedFeedbackConversationId(parseContentLog(snapshot?.contentLog))
    const existingId = storedId ?? await madeInChatId(input.client, snapshot, input.workspaceId)
    const starterId = existingId ? await conversationStarter(input.client, existingId, input.workspaceId) : null
    if (existingId && !starterId) {
      console.error('[client-feedback] the stored feedback chat is not in this workspace', {
        pieceId: input.pieceId,
        conversationId: existingId,
      })
      return { started: false }
    }

    const ownerId = existingId ? null : await workspaceOwnerId(input.client, input.workspaceId)
    const [starterIsStaff, publisherIsStaff, ownerIsStaff] = await Promise.all([
      starterId ? isStaffActor(input.client, starterId) : Promise.resolve(false),
      !existingId && input.publisherId ? isStaffActor(input.client, input.publisherId) : Promise.resolve(false),
      ownerId ? isStaffActor(input.client, ownerId) : Promise.resolve(false),
    ])
    const actorId = pickClientFeedbackActor({
      conversationId: existingId,
      starterId,
      starterIsStaff,
      publisherId: input.publisherId,
      publisherIsStaff,
      ownerId,
      ownerIsStaff,
    })
    if (!actorId || actorId === input.requesterId) {
      console.error('[client-feedback] no staff user can run the desk for this piece', { pieceId: input.pieceId })
      return { started: false }
    }

    const turn = await createTurn({
      workspaceId: input.workspaceId,
      actorUserId: actorId,
      ...(existingId ? { conversationId: existingId } : {}),
      clientRequestId: randomUUID(),
      instruction: clientFeedbackInstruction(input.pieceId, input.feedback),
    })

    if (!existingId) {
      const { error } = await input.client
        .from('agent_conversations')
        .update({ title: CLIENT_FEEDBACK_TITLE })
        .eq('id', turn.conversationId)
      if (error) {
        console.error('[client-feedback] could not title the chat', { pieceId: input.pieceId, error: error.message })
      }
    }

    await recordFeedbackConversation(input.client, input.pieceId, turn.conversationId)
    try {
      await dispatchTask(turn.id)
    } catch (error) {
      console.error('[client-feedback] the turn was saved but did not start', {
        pieceId: input.pieceId,
        taskId: turn.id,
        error: errorText(error),
      })
    }
    return { started: true }
  } catch (error) {
    console.error('[client-feedback] could not start the staff turn', {
      pieceId: input.pieceId,
      error: errorText(error),
    })
    return { started: false }
  }
}

function messageRole(role: string): FeedbackMessage['role'] {
  if (role === 'user' || role === 'agent') return role
  return 'system'
}

function messageType(value: string): FeedbackMessage['messageType'] | null {
  return VISIBLE_MESSAGE_TYPES.has(value) ? value as FeedbackMessage['messageType'] : null
}

/**
 * The client watches the change-request turn, not the chat that made the piece.
 * A turn is one of these when its user row opens with the feedback mark. Tool calls and the
 * reply share that row's task id, so the earlier carousel request stays out.
 *
 * A later turn is included when staff picks that same feedback up again and the agent uses a
 * tool. A text-only note in the chat stays out.
 */
export function clientFeedbackTurnRows<T extends { role: string; content: string | null; task_id?: string | null; message_type?: string }>(
  rows: readonly T[],
): T[] {
  const feedbackTaskIds = new Set(
    rows.flatMap((row) => (
      row.role === 'user' && row.task_id && row.content?.startsWith(FEEDBACK_MARK) ? [row.task_id] : []
    )),
  )
  if (feedbackTaskIds.size === 0) return []

  let feedbackStarted = false
  const workTaskIds = new Set<string>()
  for (const row of rows) {
    if (row.task_id && feedbackTaskIds.has(row.task_id)) feedbackStarted = true
    if (!feedbackStarted || !row.task_id || feedbackTaskIds.has(row.task_id)) continue
    if (row.message_type === 'tool_call') workTaskIds.add(row.task_id)
  }

  const shown = new Set([...feedbackTaskIds, ...workTaskIds])
  return rows.filter((row) => row.task_id != null && shown.has(row.task_id))
}

/** Messages for a piece the caller has already authorized, plus whether the turn is still running. */
export async function loadPieceFeedback(
  client: SupabaseClient,
  input: { pieceId: string; workspaceId: string; viewerId: string },
): Promise<PieceFeedback> {
  const snapshot = await readPieceLogSnapshot(client, input.pieceId)
  const conversationId = storedFeedbackConversationId(parseContentLog(snapshot?.contentLog))
  if (!conversationId) return EMPTY_FEEDBACK

  const { data: conversation, error: conversationError } = await client
    .from('agent_conversations')
    .select('id, workspace_id')
    .eq('id', conversationId)
    .maybeSingle()
  if (conversationError) throw new Error(conversationError.message)
  if (!conversation || (conversation as { workspace_id?: string }).workspace_id !== input.workspaceId) {
    return EMPTY_FEEDBACK
  }

  const { data: descending, error: messageError } = await client
    .from('agent_messages')
    .select('id, role, message_type, content, metadata, created_at, sender_id, task_id')
    .eq('conversation_id', conversationId)
    .eq('workspace_id', input.workspaceId)
    .order('created_at', { ascending: false })
    .limit(200)
  if (messageError) throw new Error(messageError.message)

  const rows = clientFeedbackTurnRows(((descending ?? []) as Array<{
    id: string
    role: string
    message_type: string
    content: string | null
    metadata: unknown
    created_at: string | null
    sender_id: string | null
    task_id: string | null
  }>).reverse()).filter((row) => messageType(row.message_type))

  const visible = operatorVisibleMessages(rows.map((row) => ({ ...row, content: row.content ?? '' })))
  const senderIds = Array.from(new Set(visible.map((row) => row.sender_id).filter((id): id is string => Boolean(id))))
  const nameById = new Map<string, string>()
  if (senderIds.length > 0) {
    const { data: senders } = await client.from('publishers').select('id, display_name, name').in('id', senderIds)
    for (const person of senders ?? []) {
      const row = person as { id: string; display_name?: string | null; name?: string | null }
      nameById.set(row.id, row.display_name || row.name || 'Unknown')
    }
  }

  const messages: FeedbackMessage[] = visible.flatMap((row) => {
    const type = messageType(row.message_type)
    if (!type) return []
    const shown = row.role === 'user'
      ? clientVisibleUserContent(row.content, row.metadata as { fromAutomation?: unknown } | null)
      : { content: row.content, fromAutomation: false }
    const metadata = row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata)
      ? row.metadata as Record<string, unknown>
      : undefined
    return [{
      id: row.id,
      role: messageRole(row.role),
      messageType: type,
      content: shown.content,
      ...(metadata ? { metadata } : {}),
      ...(row.created_at ? { createdAt: row.created_at } : {}),
      senderName: row.sender_id ? nameById.get(row.sender_id) || 'Unknown' : null,
      isOwn: row.sender_id === input.viewerId && !shown.fromAutomation,
      fromAutomation: shown.fromAutomation,
    }]
  })

  const feedbackTaskIds = Array.from(new Set(rows.flatMap((row) => row.task_id ? [row.task_id] : [])))
  const { data: openTasks, error: taskError } = feedbackTaskIds.length === 0
    ? { data: [], error: null }
    : await client
      .from('agent_tasks')
      .select('id')
      .eq('conversation_id', conversationId)
      .eq('workspace_id', input.workspaceId)
      .in('id', feedbackTaskIds)
      .in('status', [...OPEN_TASK_STATUSES])
      .limit(1)
  if (taskError) throw new Error(taskError.message)

  return { conversationId, running: (openTasks ?? []).length > 0, messages }
}
