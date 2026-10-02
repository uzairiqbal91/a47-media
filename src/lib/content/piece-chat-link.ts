/**
 * ENG-1002 — the chat behind an open piece, so the piece screen can link back to it.
 *
 * Two links at most, read from records the pipeline already keeps:
 *
 *   - `madeIn` — the chat whose request made the piece: the run's task (`runs.metadata.agent_task_id`,
 *     since 5 Sep) or, for an older piece, the run's own `conversation_id`.
 *   - `latestIn` — the chat whose request made the version on screen, when that is a DIFFERENT chat
 *     (a later "redo slide 2" or "add a slide" sent from another chat, recorded as a
 *     `piece_version_made` task event). The same chat, or a version made on the piece screen, adds
 *     nothing: `madeIn` already points there.
 *
 * A piece made by the morning routine or an automation has no chat to go back to: its task is not a
 * chat turn, so `madeIn` is null rather than a link into a conversation the operator never had.
 *
 * Every read is pinned to the piece's workspace, which the caller has already authorized the viewer
 * on. Anyone who may open the piece may open that workspace's chats (the chat list and messages
 * routes use the same predicate), so an external reviewer is never handed a link they cannot follow
 * — and never one into another workspace.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { PIECE_VERSION_MADE_EVENT } from '@/lib/agent/chat-piece-links'
import type { WorkspaceActorVia } from '@/lib/workspace/resolve-workspace-actor'

export interface PieceChatLink {
  conversationId: string
  title: string
  archived: boolean
  /** Same rule as the chat list's composer gate: the owner, a legacy thread, or the chat's starter. */
  canReply: boolean
  /** The request that made it — the chat scrolls to it. Null when it is no longer stored. */
  messageId: string | null
}

export interface PieceChatLinks {
  madeIn: PieceChatLink | null
  latestIn: PieceChatLink | null
}

const TITLE_FALLBACK_CHARS = 60

interface TaskRow {
  id: string
  conversation_id: string | null
  trigger_type: string | null
  workspace_id: string | null
}

async function loadTask(client: SupabaseClient, taskId: string): Promise<TaskRow | null> {
  const { data } = await client
    .from('agent_tasks')
    .select('id, conversation_id, trigger_type, workspace_id')
    .eq('id', taskId)
    .maybeSingle()
  return (data as TaskRow | null) ?? null
}

/** The request message: the task's own, else the last one sent before the run started. */
async function loadRequest(
  client: SupabaseClient,
  input: { conversationId: string; taskId: string | null; before: string | null },
): Promise<{ id: string; content: string | null } | null> {
  if (input.taskId) {
    const { data } = await client
      .from('agent_messages')
      .select('id, content')
      .eq('conversation_id', input.conversationId)
      .eq('task_id', input.taskId)
      .eq('role', 'user')
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle()
    if (data) return data as { id: string; content: string | null }
  }
  if (!input.before) return null
  const { data } = await client
    .from('agent_messages')
    .select('id, content')
    .eq('conversation_id', input.conversationId)
    .eq('role', 'user')
    .lte('created_at', input.before)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  return (data as { id: string; content: string | null } | null) ?? null
}

async function buildLink(
  client: SupabaseClient,
  input: {
    workspaceId: string
    viewerId: string
    viewerVia: WorkspaceActorVia
    conversationId: string
    taskId: string | null
    before: string | null
  },
): Promise<PieceChatLink | null> {
  const { data: conv } = await client
    .from('agent_conversations')
    .select('id, title, archived_at, started_by')
    .eq('id', input.conversationId)
    .eq('workspace_id', input.workspaceId)
    .maybeSingle()
  if (!conv) return null
  const row = conv as { id: string; title: string | null; archived_at: string | null; started_by: string | null }
  const request = await loadRequest(client, {
    conversationId: row.id,
    taskId: input.taskId,
    before: input.before,
  })
  const requestText = request?.content?.trim() ?? ''
  const title = row.title?.trim()
    || (requestText
      ? requestText.slice(0, TITLE_FALLBACK_CHARS) + (requestText.length > TITLE_FALLBACK_CHARS ? '...' : '')
      : 'Chat')
  return {
    conversationId: row.id,
    title,
    archived: Boolean(row.archived_at),
    canReply: input.viewerVia === 'owner' || row.started_by == null || row.started_by === input.viewerId,
    messageId: request?.id ?? null,
  }
}

/** True when the conversation belongs to a routine/automation rather than a person's chat. */
async function isUnattendedConversation(client: SupabaseClient, conversationId: string): Promise<boolean> {
  const { data } = await client
    .from('agent_tasks')
    .select('id')
    .eq('conversation_id', conversationId)
    .in('trigger_type', ['automation', 'cron'])
    .limit(1)
  return (data ?? []).length > 0
}

export async function loadPieceChatLinks(
  client: SupabaseClient,
  input: {
    workspaceId: string
    viewerId: string
    viewerVia: WorkspaceActorVia
    run: { conversationId: string | null; agentTaskId: string | null; createdAt: string | null }
    /** The version on screen. A synthetic `legacy-*` id has no record and is ignored. */
    selectedVariantId: string | null
  },
): Promise<PieceChatLinks> {
  const { workspaceId, viewerId, viewerVia, run } = input
  const common: Common = { workspaceId, viewerId, viewerVia }

  // Both lookups at once: the piece screen re-reads this route while a carousel renders.
  const [madeIn, latest] = await Promise.all([
    loadMadeIn(client, common, run),
    loadLatest(client, common, input.selectedVariantId),
  ])
  // Only a DIFFERENT chat is worth a second line.
  const latestIn = latest && latest.conversationId !== madeIn?.conversationId ? latest : null
  return { madeIn, latestIn }
}

type Common = { workspaceId: string; viewerId: string; viewerVia: WorkspaceActorVia }

async function loadMadeIn(
  client: SupabaseClient,
  common: Common,
  run: { conversationId: string | null; agentTaskId: string | null; createdAt: string | null },
): Promise<PieceChatLink | null> {
  const task = run.agentTaskId ? await loadTask(client, run.agentTaskId) : null
  if (task) {
    const conversationId = task.conversation_id ?? run.conversationId
    if (task.trigger_type !== 'chat' || !conversationId || task.workspace_id !== common.workspaceId) return null
    return buildLink(client, { ...common, conversationId, taskId: task.id, before: run.createdAt })
  }
  // An older piece (no task stamp) — or a stamped one whose task row is gone: the run's own chat,
  // unless that conversation belongs to a routine or automation.
  if (!run.conversationId || (await isUnattendedConversation(client, run.conversationId))) return null
  return buildLink(client, { ...common, conversationId: run.conversationId, taskId: null, before: run.createdAt })
}

async function loadLatest(
  client: SupabaseClient,
  common: Common,
  selectedVariantId: string | null,
): Promise<PieceChatLink | null> {
  const { workspaceId } = common
  if (selectedVariantId && !selectedVariantId.startsWith('legacy-')) {
    const { data: events } = await client
      .from('agent_task_events')
      .select('task_id, created_at')
      .eq('workspace_id', workspaceId)
      .eq('event_type', PIECE_VERSION_MADE_EVENT)
      .eq('metadata->>variantId', selectedVariantId)
      .order('created_at', { ascending: false })
      .limit(1)
    const event = ((events ?? []) as Array<{ task_id: string; created_at: string }>)[0]
    const task = event ? await loadTask(client, event.task_id) : null
    if (task?.conversation_id && task.workspace_id === workspaceId && task.trigger_type === 'chat') {
      return buildLink(client, { ...common, conversationId: task.conversation_id, taskId: task.id, before: event.created_at })
    }
  }
  return null
}
