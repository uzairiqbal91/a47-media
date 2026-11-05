import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { isUnattendedAgentTrigger } from '@/lib/agent/durable/contracts'
import { operatorVisibleMessages } from '@/lib/agent/operator-visible-messages'
import { clientVisibleUserContent } from '@/lib/automation/client-visible-instruction'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { resolveChatAttachmentReference } from '@/lib/workspace/workspace-references'
import { CHAT_STILLS_BUCKET, isChatStillPath } from '@/lib/content/chat-video-stills'

interface TurnAttachments {
  requestId: string | null
  attachments: unknown
}

/**
 * ENG-841 — a durable turn stores its attachments on the TASK: `create_agent_turn` writes the user
 * row with `{clientRequestId}` only. Without this, every tile under a sent message vanished when
 * the turn ended and never came back on a reload. Only the row the turn itself wrote (same client
 * request id) gets them. Attachments carried from an earlier turn are worked out at run time and
 * never stored on the later task, so they cannot appear under the wrong message. The paths still
 * go through the workspace re-validation below before anything is signed.
 */
function withTurnAttachments<M>(metadata: M, turn: TurnAttachments | undefined): M {
  const meta = metadata && typeof metadata === 'object' && !Array.isArray(metadata)
    ? (metadata as Record<string, unknown>)
    : null
  if (!meta || !turn?.requestId || meta.clientRequestId !== turn.requestId) return metadata
  if (Array.isArray(meta.attachments) || !Array.isArray(turn.attachments)) return metadata
  const attachments = turn.attachments.flatMap((a: unknown) => {
    const row = a as { path?: unknown; name?: unknown } | null
    if (typeof row?.path !== 'string') return []
    return [{ path: row.path, ...(typeof row.name === 'string' ? { name: row.name } : {}) }]
  })
  return attachments.length > 0 ? ({ ...meta, attachments } as M) : metadata
}

/**
 * GET /api/agent/[workspaceId]/conversations/[conversationId]/messages
 *
 * Fetch messages for a conversation, ordered chronologically.
 * Limited to last 200 messages.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ workspaceId: string; conversationId: string }> }
) {
  const { workspaceId, conversationId } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  const { client } = actor

  // Limited clients read the change-request chat through the piece feedback route.
  // This desk transcript is staff and regular creators only.
  const externalDenial = await forbidIfExternal(client, user.id)
  if (externalDenial) return externalDenial

  // Verify conversation belongs to workspace
  const { data: conv } = await client
    .from('agent_conversations')
    .select('id')
    .eq('id', conversationId)
    .eq('workspace_id', workspaceId)
    .single()

  if (!conv) {
    return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
  }

  // Fetch last 200 messages in reverse, then flip for chronological order
  const { data: messagesDesc, error } = await client
    .from('agent_messages')
    .select('id, role, message_type, content, metadata, created_at, sender_id, task_id')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(200)

  if (error) {
    console.error('[messages] Query error:', error)
    return NextResponse.json({ error: 'Failed to fetch messages' }, { status: 500 })
  }

  // Reverse to chronological + filter to displayable types. ENG-1020: pipeline failure notices are
  // written for the model; the operator gets nothing (when the turn replied after) or a plain status.
  const displayable = operatorVisibleMessages(
    (messagesDesc || [])
      .reverse()
      .filter((m) => ['text', 'tool_call', 'error', 'status', 'structured_choice'].includes(m.message_type)),
  )

  // Label each human message with its sender's name (R11). Only 'user' turns carry a sender_id;
  // agent/tool/system messages leave it null → senderName null. One batched publishers lookup.
  const senderIds = Array.from(
    new Set(displayable.map((m) => m.sender_id).filter((id): id is string => Boolean(id))),
  )
  const nameById = new Map<string, string>()
  if (senderIds.length > 0) {
    const { data: senders } = await client
      .from('publishers')
      .select('id, display_name, name')
      .in('id', senderIds)
    for (const p of senders || []) {
      nameById.set(p.id, p.display_name || p.name || 'Unknown')
    }
  }

  const taskIds = Array.from(
    new Set(displayable.map((m) => m.task_id).filter((id): id is string => Boolean(id))),
  )
  const triggerByTaskId = new Map<string, string>()
  const turnByTaskId = new Map<string, TurnAttachments>()
  if (taskIds.length > 0) {
    const { data: tasks } = await client
      .from('agent_tasks')
      .select('id, trigger_type, client_request_id, attachments:input->attachments')
      .in('id', taskIds)
    for (const task of tasks || []) {
      triggerByTaskId.set(task.id, task.trigger_type)
      turnByTaskId.set(task.id, { requestId: task.client_request_id, attachments: task.attachments })
    }
  }

  const messages = displayable.map(({ sender_id, task_id, ...m }) => {
    const visible = m.role === 'user'
      ? clientVisibleUserContent(m.content, m.metadata as { fromAutomation?: unknown } | null)
      : { content: m.content, fromAutomation: false }
    const fromAutomation =
      visible.fromAutomation || isUnattendedAgentTrigger(triggerByTaskId.get(task_id ?? ''))
    return {
      ...m,
      metadata: m.role === 'user' ? withTurnAttachments(m.metadata, turnByTaskId.get(task_id ?? '')) : m.metadata,
      content: visible.content,
      fromAutomation,
      senderName: sender_id ? nameById.get(sender_id) || 'Unknown' : null,
      isOwn: sender_id === user.id && !fromAutomation,
    }
  })

  // U4: sign chat-attachment previews. Persisted metadata carries `{bucket}/{path}` only (the
  // bucket is private with zero storage policies), so the browser can't render the chips
  // without a server-minted URL. Each path is RE-VALIDATED against THIS workspace before
  // signing — message metadata is client-influenced, and signing with the service client must
  // never hand back a URL to a sibling workspace's object. Expired objects (the cleanup cron)
  // simply sign to nothing — the chip renders its fallback instead of a broken image.
  const attachmentPaths: Array<{ bucket: string; path: string }> = []
  for (const m of messages) {
    const atts = (m.metadata as { attachments?: Array<{ path?: unknown }> } | null)?.attachments
    if (!Array.isArray(atts)) continue
    for (const a of atts) {
      if (typeof a?.path !== 'string') continue
      const checked = resolveChatAttachmentReference(a.path, workspaceId)
      if (checked.ok) attachmentPaths.push(checked.ref)
    }
  }
  if (attachmentPaths.length > 0) {
    const urlByKey = new Map<string, string>()
    const pathsByBucket = new Map<string, string[]>()
    for (const ref of attachmentPaths) {
      const list = pathsByBucket.get(ref.bucket) ?? []
      if (!list.includes(ref.path)) list.push(ref.path)
      pathsByBucket.set(ref.bucket, list)
    }
    for (const [bucket, paths] of pathsByBucket) {
      const { data: signed } = await client.storage.from(bucket).createSignedUrls(paths, 3600)
      for (const s of signed ?? []) {
        if (s.signedUrl && s.path) urlByKey.set(`${bucket}/${s.path}`, s.signedUrl)
      }
    }
    for (const m of messages) {
      const meta = m.metadata as { attachments?: Array<{ path?: unknown; url?: string }> } | null
      if (!Array.isArray(meta?.attachments)) continue
      for (const a of meta.attachments) {
        if (typeof a?.path !== 'string') continue
        const checked = resolveChatAttachmentReference(a.path, workspaceId)
        const url = checked.ok ? urlByKey.get(`${checked.ref.bucket}/${checked.ref.path}`) : undefined
        if (url) a.url = url
      }
    }
  }

  // ENG-1936 — the stills `find_video_stills` stored, signed the same way: only on AGENT rows, only
  // under THIS workspace's `chat-stills/<workspaceId>/` prefix (re-checked here: metadata is
  // browser-readable and must never sign a sibling workspace's object), in their persistent bucket.
  const stillPaths: string[] = []
  for (const m of messages) {
    if (m.role !== 'agent') continue
    const stills = (m.metadata as { videoStills?: Array<{ path?: unknown }> } | null)?.videoStills
    if (!Array.isArray(stills)) continue
    for (const still of stills) if (isChatStillPath(still?.path, workspaceId) && !stillPaths.includes(still.path)) stillPaths.push(still.path)
  }
  if (stillPaths.length > 0) {
    const { data: signed } = await client.storage.from(CHAT_STILLS_BUCKET).createSignedUrls(stillPaths, 3600)
    const urlByPath = new Map((signed ?? []).flatMap((s) => (s.signedUrl && s.path ? [[s.path, s.signedUrl] as const] : [])))
    for (const m of messages) {
      if (m.role !== 'agent') continue
      const stills = (m.metadata as { videoStills?: Array<{ path?: unknown; url?: string }> } | null)?.videoStills
      if (!Array.isArray(stills)) continue
      for (const still of stills) {
        const url = isChatStillPath(still?.path, workspaceId) ? urlByPath.get(still.path) : undefined
        if (url) still.url = url
      }
    }
  }

  return NextResponse.json({ messages })
}
