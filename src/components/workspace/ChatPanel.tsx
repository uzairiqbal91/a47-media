'use client'

import { useState, useRef, useEffect, useCallback } from 'react'
import type { UIMessage, UIMessageChunk } from 'ai'
import { useWorkspace } from './WorkspaceProvider'
import { ChatMessage, type ChatMessageData } from './ChatMessage'
import {
  Bot,
  Send,
  Square,
  ChevronDown,
  Plus,
  MessageSquare,
  Loader2,
  Paperclip,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { uploadChatAttachment } from '@/app/w/[workspaceId]/actions'
import {
  createA47WorkflowChatTransport,
  type ActiveAgentTaskSnapshot,
} from '@/lib/agent/client/a47-workflow-chat-transport'
import {
  MAX_CHAT_ATTACHMENTS_PER_TURN,
  MAX_CHAT_ATTACHMENT_BYTES,
} from '@/lib/agent/chat-attachments'
import { AgentTaskStatus } from './AgentTaskStatus'
import { AgentApprovalCard } from './AgentApprovalCard'
import { AgentTaskInputCard } from './AgentTaskInputCard'

interface ConversationSummary {
  id: string
  title: string
  created_at: string
  /** Who started the conversation (R12). Null for legacy threads. */
  owner?: { id: string; name: string } | null
  /** Whether the current viewer may post here (R13). Absent (legacy list) → treated as replyable. */
  canReply?: boolean
}

interface DbMessage {
  id: string
  role: string
  message_type: string
  content: string
  metadata: Record<string, unknown> | null
  senderName?: string | null
}

function mapDbMessage(m: DbMessage): ChatMessageData {
  const messageType = m.message_type as ChatMessageData['messageType']
  const metadata = m.metadata || undefined
  return {
    id: m.id,
    role: m.role === 'agent' ? 'agent' : m.role === 'user' ? 'user' : 'system',
    messageType,
    content: m.content,
    senderName: m.senderName ?? null,
    // A tool_call loaded from history is a COMPLETED past action — flag it done so it never renders
    // as a perpetual spinner after a page refresh (the persisted content is "Calling <tool>").
    metadata:
      messageType === 'tool_call' ? { ...(metadata ?? {}), done: true } : metadata,
  }
}

/**
 * #360.2 (R7) — end-of-turn reconcile MERGES by DB id instead of swapping the whole list.
 *
 * The agent loop persists every user/agent/tool_call message before `done`, so `dbMessages` is the
 * authoritative set (deduped here by id, defensively). What it does NOT persist is the client-only
 * "✅ Content ready" completion note (`done-*`), so we re-append the surviving ones — losing them was
 * the visible #360.2 bug. The transient `status-*`/`err-*` bubbles and the streamed client bubbles
 * (`agent-*`/`tool-*`/`user-*`) are dropped: each is superseded by its authoritative DB row, and
 * carrying both would duplicate. Merging (rather than a wholesale `setMessages(dbMessages)`) also
 * keeps the DB-backed rows' keys stable across the reconcile, removing the remount flicker.
 */
export function reconcileMessages(
  prev: ChatMessageData[],
  dbMessages: ChatMessageData[],
): ChatMessageData[] {
  const seen = new Set<string>()
  const merged: ChatMessageData[] = []
  for (const m of dbMessages) {
    if (seen.has(m.id)) continue
    seen.add(m.id)
    merged.push(m)
  }
  for (const m of prev) {
    if (m.id.startsWith('done-') && !seen.has(m.id)) {
      seen.add(m.id)
      merged.push(m)
    }
  }
  return merged
}

/**
 * #360.3 (R8) — drop trailing `status-*` "Thinking…" bubbles the moment real output starts (first
 * `text_delta` / `tool_call_start`), so the spinner clears as the first token lands rather than at
 * end-of-turn. Returns the SAME array reference when there's nothing to strip, so it never forces a
 * needless re-render.
 */
export function stripTrailingStatus(msgs: ChatMessageData[]): ChatMessageData[] {
  let end = msgs.length
  while (end > 0 && msgs[end - 1].messageType === 'status') end--
  return end === msgs.length ? msgs : msgs.slice(0, end)
}

function promoteDispatchingTask(
  task: ActiveAgentTaskSnapshot | null,
): ActiveAgentTaskSnapshot | null {
  if (task?.status !== 'dispatching') return task
  return {
    ...task,
    status: 'running',
    currentStage: task.currentStage === 'dispatching' ? 'running' : task.currentStage,
  }
}

function formatRelativeTime(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d ago`
  return new Date(dateStr).toLocaleDateString()
}

/** Tools whose completion produces a new feed item worth showing a "generating…" placeholder for. */
const CONTENT_PRODUCING_TOOLS = new Set(['generate_full_pipeline', 'generate_avatar', 'render_video', 'generate_video'])

interface PendingAttachment {
  id: string
  name: string
  previewUrl: string
  path?: string
  uploading: boolean
}

function revokeBlobPreview(attachment: PendingAttachment) {
  if (attachment.previewUrl.startsWith('blob:')) {
    URL.revokeObjectURL(attachment.previewUrl)
  }
}

function snapshotFromActiveTask(value: unknown): ActiveAgentTaskSnapshot | null {
  const task = (value as { task?: Record<string, unknown> | null })?.task
  if (!task) return null
  return {
    taskId: String(task.id),
    status: task.status as ActiveAgentTaskSnapshot['status'],
    currentStage: typeof task.currentStage === 'string' ? task.currentStage : null,
    statusReason: (task.waitReason ?? null) as ActiveAgentTaskSnapshot['statusReason'],
    waitSequence: Number(task.waitSequence ?? 0),
    streamTailIndex: Number.isInteger(task.streamTailIndex) ? Number(task.streamTailIndex) : null,
    inputWaitSequence: Number.isInteger(task.inputWaitSequence) ? Number(task.inputWaitSequence) : null,
    approvals: Array.isArray(task.pendingApprovals)
      ? task.pendingApprovals.map((approval) => {
          const row = approval as Record<string, unknown>
          return {
            id: String(row.id),
            toolCallId: typeof row.toolCallId === 'string' ? row.toolCallId : null,
            actionType: String(row.actionType),
            safeSummary: String(row.safeSummary),
            quotedMaxCredits: Number.isFinite(row.quotedMaxCredits as number)
              ? Number(row.quotedMaxCredits)
              : undefined,
            expiresAt: typeof row.expiresAt === 'string' ? row.expiresAt : undefined,
          }
        })
      : [],
  }
}

export function ChatPanel() {
  const { workspace, viewerName, bumpFeedRefresh, setPendingGeneration, setActiveConversationId } = useWorkspace()
  const [messages, setMessages] = useState<ChatMessageData[]>([])
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [conversationId, setConversationId] = useState<string | null>(null)
  const [conversationTitle, setConversationTitle] = useState<string | null>(null)
  // Whether the viewer may post in the LOADED conversation (R13). A new chat (null id) is always
  // replyable; a loaded conversation follows its `canReply` flag from the conversations API.
  const [canReply, setCanReply] = useState(true)
  const [conversations, setConversations] = useState<ConversationSummary[]>([])
  const [dropdownOpen, setDropdownOpen] = useState(false)
  const [loadingHistory, setLoadingHistory] = useState(true)
  const [activeTask, setActiveTask] = useState<ActiveAgentTaskSnapshot | null>(null)
  const [attachments, setAttachments] = useState<PendingAttachment[]>([])
  const [dragOver, setDragOver] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)
  const attachInputRef = useRef<HTMLInputElement>(null)
  const conversationIdRef = useRef<string | null>(conversationId)
  const recoveredConversationRef = useRef<string | null>(null)
  const streamScopeRef = useRef(0)

  // Share the open conversation with the workspace so the Chat+Feed panel scopes to this session.
  useEffect(() => {
    conversationIdRef.current = conversationId
    setActiveConversationId(conversationId)
  }, [conversationId, setActiveConversationId])

  // Auto-scroll only when new messages are added (not on content updates)
  const prevMessageCountRef = useRef(0)
  useEffect(() => {
    if (messages.length > prevMessageCountRef.current) {
      if (typeof messagesEndRef.current?.scrollIntoView === 'function') {
        messagesEndRef.current.scrollIntoView({ behavior: 'smooth' })
      }
    }
    prevMessageCountRef.current = messages.length
  }, [messages])

  // Cleanup AbortController on unmount
  useEffect(() => {
    return () => {
      streamScopeRef.current += 1
      abortRef.current?.abort()
    }
  }, [])

  const detachCurrentStream = useCallback(() => {
    streamScopeRef.current += 1
    abortRef.current?.abort()
    abortRef.current = null
    setStreaming(false)
    setActiveTask(null)
    setPendingGeneration(false)
  }, [setPendingGeneration])

  const createTransport = useCallback((
    conversation: string | null = conversationId,
    scope = streamScopeRef.current,
    initialStartIndex?: number,
  ) => (
    createA47WorkflowChatTransport({
      workspaceId: workspace.id,
      conversationId: conversation,
      initialStartIndex,
      onTaskId: (taskId) => {
        if (streamScopeRef.current !== scope) return
        setActiveTask((current) => current
          ? { ...current, taskId }
          : {
              taskId,
              status: 'dispatching',
              currentStage: 'dispatching',
              statusReason: null,
              waitSequence: 0,
              streamTailIndex: null,
              approvals: [],
            })
      },
      onConversationId: (nextConversationId) => {
        if (streamScopeRef.current !== scope) return
        conversationIdRef.current = nextConversationId
        recoveredConversationRef.current = nextConversationId
        setConversationId(nextConversationId)
        setActiveConversationId(nextConversationId)
      },
      onStreamTailIndex: (streamTailIndex) => {
        if (streamScopeRef.current !== scope) return
        setActiveTask((current) => current ? { ...current, streamTailIndex } : current)
      },
      onChatEnd: () => {
        if (streamScopeRef.current === scope) setActiveTask(null)
      },
    })
  ), [conversationId, setActiveConversationId, workspace.id])

  const consumeWorkflowStream = useCallback(async (
    stream: ReadableStream<UIMessageChunk> | null,
    options: { conversationId: string | null; scope: number; clearOnFinish?: boolean },
  ) => {
    if (!stream) return
    const reader = stream.getReader()
    let currentTextId: string | null = null
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (streamScopeRef.current !== options.scope) break
        const chunk = value as UIMessageChunk
        switch (chunk.type) {
          case 'text-start':
            setActiveTask(promoteDispatchingTask)
            currentTextId = `agent-${chunk.id}`
            setMessages((prev) => stripTrailingStatus(prev))
            break
          case 'text-delta': {
            setActiveTask(promoteDispatchingTask)
            const messageId = `agent-${chunk.id || currentTextId || crypto.randomUUID()}`
            setMessages((prevRaw) => {
              const prev = stripTrailingStatus(prevRaw)
              const idx = prev.findIndex((message) => message.id === messageId)
              if (idx >= 0) {
                const updated = [...prev]
                updated[idx] = { ...updated[idx], content: `${updated[idx].content}${chunk.delta}` }
                return updated
              }
              return [
                ...prev,
                { id: messageId, role: 'agent', messageType: 'text', content: chunk.delta },
              ]
            })
            break
          }
          case 'tool-input-available':
          case 'tool-input-start':
            setActiveTask(promoteDispatchingTask)
            if (CONTENT_PRODUCING_TOOLS.has(chunk.toolName)) setPendingGeneration(true)
            setMessages((prevRaw) => {
              const prev = stripTrailingStatus(prevRaw)
              const messageId = `tool-${chunk.toolCallId}`
              if (prev.some((message) => message.id === messageId)) return prev
              return [
                ...prev,
                {
                  id: messageId,
                  role: 'agent',
                  messageType: 'tool_call',
                  content: `Calling ${chunk.toolName}`,
                  metadata: { toolName: chunk.toolName, toolCallId: chunk.toolCallId },
                },
              ]
            })
            break
          case 'tool-output-available':
          case 'tool-output-error': {
            const failed = chunk.type === 'tool-output-error'
            setMessages((prev) => prev.map((message) => message.id === `tool-${chunk.toolCallId}`
              ? {
                  ...message,
                  content: `${message.metadata?.toolName ?? 'Tool'}: ${failed ? 'Failed' : 'Done'}`,
                  metadata: {
                    ...message.metadata,
                    done: true,
                    success: !failed,
                    result: chunk.type === 'tool-output-available' ? chunk.output : undefined,
                    errorText: chunk.type === 'tool-output-error' ? chunk.errorText : undefined,
                  },
                }
              : message))
            setPendingGeneration(false)
            break
          }
          case 'error':
            setMessages((prev) => [
              ...prev,
              {
                id: `err-${crypto.randomUUID()}`,
                role: 'system',
                messageType: 'error',
                content: chunk.errorText,
              },
            ])
            break
          case 'finish':
            if (options.clearOnFinish) setActiveTask(null)
            setStreaming(false)
            setPendingGeneration(false)
            bumpFeedRefresh()
            if (options.conversationId) {
              fetch(`/api/agent/${workspace.id}/conversations/${options.conversationId}/messages`)
                .then((response) => (response.ok ? response.json() : null))
                .then((data) => {
                  if (streamScopeRef.current !== options.scope) return
                  if (data?.messages) {
                    setMessages((prev) => reconcileMessages(prev, data.messages.map(mapDbMessage)))
                  }
                })
                .catch(() => undefined)
            }
            break
          case 'abort':
            setStreaming(false)
            break
          default:
            break
        }
      }
    } finally {
      reader.releaseLock()
    }
  }, [bumpFeedRefresh, setPendingGeneration, workspace.id])

  // Close dropdown on outside click
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false)
      }
    }
    if (dropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside)
      return () => document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [dropdownOpen])

  // Load most recent conversation on mount
  useEffect(() => {
    let cancelled = false

    async function loadRecentConversation() {
      try {
        // Fetch conversation list
        const listRes = await fetch(`/api/agent/${workspace.id}/conversations?limit=20`)
        if (!listRes.ok) throw new Error('Failed to fetch conversations')
        const listData: { conversations: ConversationSummary[] } = await listRes.json()

        if (cancelled) return
        setConversations(listData.conversations)

        // Load most recent conversation's messages
        if (listData.conversations.length > 0) {
          const recent = listData.conversations[0]
          const msgsRes = await fetch(
            `/api/agent/${workspace.id}/conversations/${recent.id}/messages`
          )
          if (!msgsRes.ok) throw new Error('Failed to fetch messages')
          const msgsData = await msgsRes.json()

          if (cancelled) return

          setMessages((msgsData.messages || []).map(mapDbMessage))
          setConversationId(recent.id)
          setConversationTitle(recent.title)
          setCanReply(recent.canReply ?? true)
        }
      } catch (err) {
        console.error('Error loading chat history:', err)
      } finally {
        if (!cancelled) setLoadingHistory(false)
      }
    }

    loadRecentConversation()
    return () => { cancelled = true }
  }, [workspace.id])

  // Fetch conversations list (for dropdown refresh)
  const refreshConversations = useCallback(async () => {
    try {
      const res = await fetch(`/api/agent/${workspace.id}/conversations?limit=20`)
      if (res.ok) {
        const data: { conversations: ConversationSummary[] } = await res.json()
        setConversations(data.conversations)
      }
    } catch { /* best effort */ }
  }, [workspace.id])

  const loadActiveTask = useCallback(async (nextConversationId: string) => {
    const scope = ++streamScopeRef.current
    try {
      const response = await fetch(
        `/api/agent/${workspace.id}/conversations/${nextConversationId}/active-task`,
      )
      if (!response.ok) return
      const snapshot = snapshotFromActiveTask(await response.json())
      if (
        conversationIdRef.current !== nextConversationId
        || streamScopeRef.current !== scope
      ) return
      setActiveTask(snapshot)
      if (!snapshot) return

      setStreaming(true)
      const controller = new AbortController()
      abortRef.current = controller
      const stream = await createTransport(
        nextConversationId,
        scope,
        -50,
      ).reconnectToStream({
        chatId: snapshot.taskId,
        startIndex: -50,
        abortSignal: controller.signal,
      } as never)
      void consumeWorkflowStream(stream as ReadableStream<UIMessageChunk> | null, {
        conversationId: nextConversationId,
        scope,
        clearOnFinish: true,
      }).catch((error) => {
        if (
          streamScopeRef.current === scope
          && (error as Error).name !== 'AbortError'
        ) {
          setMessages((prev) => [
            ...prev,
            {
              id: `err-${crypto.randomUUID()}`,
              role: 'system',
              messageType: 'error',
              content: 'Connection to agent lost. Please try again.',
            },
          ])
        }
      }).finally(() => {
        if (streamScopeRef.current === scope) {
          setStreaming(false)
          abortRef.current = null
        }
      })
    } catch {
      // Active-task recovery is best effort; persisted messages remain visible.
      if (streamScopeRef.current === scope) {
        setStreaming(false)
        abortRef.current = null
      }
    }
  }, [consumeWorkflowStream, createTransport, workspace.id])

  useEffect(() => {
    if (loadingHistory || !conversationId || recoveredConversationRef.current === conversationId) return
    recoveredConversationRef.current = conversationId
    void loadActiveTask(conversationId)
  }, [conversationId, loadActiveTask, loadingHistory])

  // Switch to a different conversation
  const switchConversation = useCallback(async (conv: ConversationSummary) => {
    detachCurrentStream()
    setDropdownOpen(false)
    conversationIdRef.current = conv.id
    recoveredConversationRef.current = conv.id
    setConversationId(conv.id)
    setConversationTitle(conv.title)
    setCanReply(conv.canReply ?? true)
    setMessages([]) // Clear while loading
    setAttachments((current) => {
      current.forEach(revokeBlobPreview)
      return []
    })

    try {
      const res = await fetch(
        `/api/agent/${workspace.id}/conversations/${conv.id}/messages`
      )
      if (!res.ok) throw new Error('Failed to fetch messages')
      const data = await res.json()
      if (conversationIdRef.current !== conv.id) return

      setMessages((data.messages || []).map(mapDbMessage))
      void loadActiveTask(conv.id)
    } catch (err) {
      console.error('Error loading conversation:', err)
    }
  }, [detachCurrentStream, loadActiveTask, workspace.id])

  // Start a new chat
  const handleNewChat = useCallback(() => {
    detachCurrentStream()
    conversationIdRef.current = null
    recoveredConversationRef.current = null
    setConversationId(null)
    setConversationTitle(null)
    setCanReply(true) // a fresh chat is always yours to type in
    setActiveTask(null)
    setMessages([])
    setAttachments((current) => {
      current.forEach(revokeBlobPreview)
      return []
    })
    setDropdownOpen(false)
    inputRef.current?.focus()
  }, [detachCurrentStream])

  const addFiles = useCallback(async (files: FileList | File[] | null) => {
    const list = files ? Array.from(files) : []
    if (list.length === 0) return
    if (attachments.length >= MAX_CHAT_ATTACHMENTS_PER_TURN) {
      toast.error(`Up to ${MAX_CHAT_ATTACHMENTS_PER_TURN} images per message`)
      return
    }

    let room = MAX_CHAT_ATTACHMENTS_PER_TURN - attachments.length
    for (const file of list) {
      if (room <= 0) {
        toast.error(`Only ${MAX_CHAT_ATTACHMENTS_PER_TURN} images per message — the rest were skipped`)
        break
      }
      if (!/^image\/(png|jpe?g|webp|gif)$/i.test(file.type)) {
        toast.error(`"${file.name}" isn't a supported image — use PNG, JPEG, WebP, or GIF`)
        continue
      }
      if (file.size > MAX_CHAT_ATTACHMENT_BYTES) {
        toast.error(`"${file.name}" is over 10MB`)
        continue
      }

      room -= 1
      const id = crypto.randomUUID()
      const previewUrl = URL.createObjectURL(file)
      setAttachments((current) => [
        ...current,
        { id, name: file.name, previewUrl, uploading: true },
      ])
      let revokePreview = false
      try {
        const formData = new FormData()
        formData.append('file', file)
        const result = await uploadChatAttachment(workspace.id, formData)
        if (result.ok) {
          revokePreview = Boolean(result.signedUrl)
          setAttachments((current) => current.map((attachment) => (
            attachment.id === id
              ? {
                  ...attachment,
                  uploading: false,
                  path: result.path,
                  previewUrl: result.signedUrl || attachment.previewUrl,
                }
              : attachment
          )))
        } else {
          toast.error(result.error)
          setAttachments((current) => current.filter((attachment) => attachment.id !== id))
          revokePreview = true
        }
      } catch {
        toast.error(`Could not upload "${file.name}"`)
        setAttachments((current) => current.filter((attachment) => attachment.id !== id))
        revokePreview = true
      } finally {
        if (revokePreview) URL.revokeObjectURL(previewUrl)
      }
    }
  }, [attachments.length, workspace.id])

  const removeAttachment = useCallback((id: string) => {
    setAttachments((current) => {
      const target = current.find((attachment) => attachment.id === id)
      if (target) revokeBlobPreview(target)
      return current.filter((attachment) => attachment.id !== id)
    })
  }, [])

  const handlePromoteAttachment = useCallback(async (path: string) => {
    try {
      const response = await fetch(`/api/w/${workspace.id}/brand-kit/assets/promote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path }),
      })
      const result = await response.json().catch(() => ({}))
      if (response.ok && result.alreadyInBrandKit) {
        toast('Already in the brand kit')
      } else if (response.ok) {
        toast.success('Saved to the brand kit — it will steer future visuals')
      } else {
        toast.error(result.error || 'Could not save to the brand kit')
      }
    } catch {
      toast.error('Could not save to the brand kit')
    }
  }, [workspace.id])

  const handleSend = useCallback(async () => {
    const text = input.trim()
    const readyAttachments = attachments.filter((attachment) => (
      attachment.path && !attachment.uploading
    ))
    if ((!text && readyAttachments.length === 0) || streaming || !canReply) return
    if (attachments.some((attachment) => attachment.uploading)) return

    const scope = ++streamScopeRef.current
    setInput('')
    setAttachments([])
    setStreaming(true)
    setActiveTask(null)

    const displayText = text || `Attached ${readyAttachments.length} reference image${
      readyAttachments.length === 1 ? '' : 's'
    }.`
    const userMsg: ChatMessageData = {
      id: `user-${crypto.randomUUID()}`,
      role: 'user',
      messageType: 'text',
      content: displayText,
      senderName: viewerName ?? null,
      ...(readyAttachments.length > 0
        ? {
            metadata: {
              attachments: readyAttachments.map((attachment) => ({
                path: attachment.path,
                name: attachment.name,
                url: attachment.previewUrl,
              })),
            },
          }
        : {}),
    }
    setMessages((prev) => [...prev, userMsg])

    const controller = new AbortController()
    abortRef.current = controller
    const clientRequestId = crypto.randomUUID()
    const chatId = conversationId ?? `new-${clientRequestId}`
    let streamConversationId = conversationId
    const uiMessage: UIMessage = {
      id: userMsg.id,
      role: 'user',
      parts: [{ type: 'text', text: displayText }],
    }

    try {
      const stream = await createA47WorkflowChatTransport({
        workspaceId: workspace.id,
        conversationId,
        initialStartIndex: -50,
        attachments: readyAttachments.map((attachment) => ({
          path: attachment.path!,
          name: attachment.name,
        })),
        clientRequestId: () => clientRequestId,
        onTaskId: (taskId) => {
          if (streamScopeRef.current !== scope) return
          setActiveTask((current) => current
            ? { ...current, taskId }
            : {
                taskId,
                status: 'dispatching',
                currentStage: 'dispatching',
                statusReason: null,
                waitSequence: 0,
                streamTailIndex: null,
                approvals: [],
              })
        },
        onConversationId: (nextConversationId) => {
          if (streamScopeRef.current !== scope) return
          streamConversationId = nextConversationId
          conversationIdRef.current = nextConversationId
          recoveredConversationRef.current = nextConversationId
          setConversationId(nextConversationId)
          setActiveConversationId(nextConversationId)
          void refreshConversations()
        },
        onChatEnd: () => {
          if (streamScopeRef.current === scope) setActiveTask(null)
        },
      }).sendMessages({
        chatId,
        messages: [uiMessage],
        trigger: 'submit-message',
        messageId: undefined,
        abortSignal: controller.signal,
      })
      await consumeWorkflowStream(stream, {
        conversationId: streamConversationId,
        scope,
        clearOnFinish: true,
      })
      refreshConversations()
    } catch (error) {
      if (
        streamScopeRef.current === scope
        && (error as Error).name !== 'AbortError'
      ) {
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${crypto.randomUUID()}`,
            role: 'system',
            messageType: 'error',
            content: 'Connection to agent lost. Please try again.',
          },
        ])
      }
    } finally {
      if (streamScopeRef.current === scope) {
        setStreaming(false)
        setPendingGeneration(false)
        abortRef.current = null
      }
    }
  }, [attachments, canReply, consumeWorkflowStream, conversationId, input, refreshConversations, setActiveConversationId, setPendingGeneration, streaming, viewerName, workspace.id])

  const handleStop = useCallback(async () => {
    const taskId = activeTask?.taskId
    const stopScope = ++streamScopeRef.current
    abortRef.current?.abort()
    abortRef.current = null
    setStreaming(false)
    setPendingGeneration(false)
    if (taskId) {
      setActiveTask((current) => current ? { ...current, status: 'cancelling', currentStage: 'cancelling' } : current)
      const response = await fetch(`/api/agent/${workspace.id}/tasks/${taskId}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }).catch(() => null)
      if (response?.ok) {
        const result = await response.json().catch(() => null) as {
          status?: string
        } | null
        if (
          streamScopeRef.current === stopScope
          && (result?.status === 'cancelled' || result?.status === 'failed')
        ) {
          setActiveTask(null)
        }
      }
    }
  }, [activeTask?.taskId, setPendingGeneration, workspace.id])

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  return (
    <div
      className="w-full h-full bg-card border-r border-black/10 flex flex-col"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        if (canReply && !streaming) setDragOver(true)
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragOver(false)
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        setDragOver(false)
        if (canReply && !streaming) void addFiles(event.dataTransfer.files)
      }}
    >
      {/* Header with conversation dropdown */}
      <div className="px-4 py-3 border-b border-black/10 flex items-center justify-between flex-shrink-0 gap-2">
        <div className="relative flex-1 min-w-0" ref={dropdownRef}>
          <button
            onClick={() => setDropdownOpen(!dropdownOpen)}
            className="flex items-center gap-1.5 text-left w-full min-w-0 hover:bg-muted/50 rounded-lg px-2 py-1 -mx-2 transition-colors"
          >
            <Bot className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
            <span className="font-display text-sm font-semibold truncate">
              {conversationTitle || `${workspace.name} Agent`}
            </span>
            <ChevronDown className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
            <span className="bg-teal-600/10 text-teal-600 text-[10px] font-semibold px-1.5 py-0.5 rounded flex-shrink-0">
              {streaming ? 'Working...' : 'Online'}
            </span>
          </button>

          {/* Dropdown */}
          {dropdownOpen && (
            <div className="absolute top-full left-0 right-0 mt-1 bg-card border rounded-lg shadow-lg z-50 max-h-[300px] overflow-y-auto">
              {conversations.length > 0 && (
                <div className="p-1.5">
                    {conversations.map((conv) => (
                      <button
                        key={conv.id}
                        onClick={() => switchConversation(conv)}
                        className={`w-full flex items-start gap-2 px-3 py-2 text-left rounded-md transition-colors ${
                          conv.id === conversationId
                            ? 'bg-primary/5 text-foreground'
                            : 'hover:bg-muted/50 text-foreground'
                        }`}
                      >
                        <MessageSquare className="h-3.5 w-3.5 mt-0.5 flex-shrink-0 text-muted-foreground" />
                        <div className="min-w-0 flex-1">
                          <p className="font-sans text-xs font-medium truncate">
                            {conv.title}
                          </p>
                          <p className="font-sans text-[10px] text-muted-foreground mt-0.5">
                            {formatRelativeTime(conv.created_at)}
                            {conv.owner ? ` · started by ${conv.owner.name}` : ''}
                          </p>
                        </div>
                      </button>
                    ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* New Chat button (always visible) */}
        <button
          onClick={handleNewChat}
          className="h-7 w-7 rounded-md flex items-center justify-center hover:bg-muted/50 transition-colors flex-shrink-0"
          title="New Chat"
        >
          <Plus className="h-4 w-4 text-muted-foreground" />
        </button>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-5 py-4 bg-background space-y-3">
        {loadingHistory ? (
          <div className="flex items-center justify-center h-full">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : messages.length === 0 ? (
          <div className="flex items-center justify-center h-full">
            <div className="text-center max-w-[280px]">
              <div className="w-14 h-14 rounded-2xl bg-primary flex items-center justify-center mx-auto mb-4">
                <Bot className="h-7 w-7 text-white" />
              </div>
              <h4 className="font-display font-semibold text-base mb-2">
                {workspace.name} Agent
              </h4>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Try: &quot;Find trending articles about [topic] and create 3 Instagram carousels&quot;
              </p>
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <ChatMessage
              key={msg.id}
              message={msg}
              onPromoteAttachment={handlePromoteAttachment}
            />
          ))
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div className={`border-t flex-shrink-0 transition-colors ${
        dragOver ? 'border-primary/60 bg-primary/5' : 'border-black/10'
      }`}>
        <AgentTaskStatus task={activeTask} />
        {activeTask?.approvals.map((approval) => (
          <AgentApprovalCard
            key={approval.id}
            workspaceId={workspace.id}
            approval={approval}
            onSubmitted={() => {
              setActiveTask((current) => current
                ? { ...current, approvals: current.approvals.filter((item) => item.id !== approval.id) }
                : current)
            }}
          />
        ))}
        {activeTask?.statusReason === 'user_input' && activeTask.inputWaitSequence ? (
          <AgentTaskInputCard
            workspaceId={workspace.id}
            taskId={activeTask.taskId}
            waitSequence={activeTask.inputWaitSequence}
            onSubmitted={() => {
              setActiveTask((current) => current
                ? { ...current, status: 'dispatching', currentStage: 'resuming', statusReason: null }
                : current)
            }}
          />
        ) : null}
        {!canReply && (
          <div className="px-4 pt-2.5 text-[11px] text-muted-foreground leading-snug">
            Read-only — this conversation was started by someone else. Start a new chat to reply.
          </div>
        )}
        {attachments.length > 0 && (
          <div className="px-4 pt-2.5 flex flex-wrap gap-2">
            {attachments.map((attachment) => (
              <div
                key={attachment.id}
                className="relative h-14 w-14 rounded-lg border border-black/10 overflow-hidden bg-muted group"
                title={attachment.name}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={attachment.previewUrl}
                  alt={attachment.name}
                  className="h-full w-full object-cover"
                />
                {attachment.uploading && (
                  <div className="absolute inset-0 bg-black/45 flex items-center justify-center">
                    <Loader2 className="h-4 w-4 animate-spin text-white" />
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => removeAttachment(attachment.id)}
                  className="absolute top-0.5 right-0.5 h-4 w-4 rounded-full bg-black/60 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity"
                  title="Remove"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="px-4 py-3 flex items-end gap-2">
          <input
            ref={attachInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            multiple
            hidden
            onChange={(event) => {
              void addFiles(event.target.files)
              event.target.value = ''
            }}
          />
          <button
            type="button"
            onClick={() => attachInputRef.current?.click()}
            disabled={
              streaming
              || !canReply
              || attachments.length >= MAX_CHAT_ATTACHMENTS_PER_TURN
            }
            className="w-9 h-9 rounded-full border border-black/10 flex items-center justify-center text-muted-foreground hover:text-foreground hover:border-foreground/30 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex-shrink-0"
            title={`Attach an image (up to ${MAX_CHAT_ATTACHMENTS_PER_TURN})`}
          >
            <Paperclip className="h-4 w-4" />
          </button>
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={(event) => {
              if (event.clipboardData.files.length > 0) {
                event.preventDefault()
                void addFiles(event.clipboardData.files)
              }
            }}
            placeholder={
              canReply ? `Message ${workspace.name} agent...` : 'Read-only — start a new chat to reply'
            }
            className="flex-1 border border-black/10 rounded-2xl px-4 py-2.5 text-[13px] font-sans outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all resize-none max-h-32 disabled:bg-muted/40 disabled:cursor-not-allowed"
            rows={1}
            disabled={streaming || !canReply}
          />
          {streaming || activeTask ? (
            <button
              onClick={handleStop}
              className="w-9 h-9 rounded-full bg-muted-foreground text-white flex items-center justify-center hover:bg-foreground transition-colors flex-shrink-0"
              title="Stop"
            >
              <Square className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              onClick={handleSend}
              disabled={
                (!input.trim() && !attachments.some((attachment) => (
                  attachment.path && !attachment.uploading
                )))
                || !canReply
                || attachments.some((attachment) => attachment.uploading)
              }
              title="Send"
              className="w-9 h-9 rounded-full bg-primary text-white flex items-center justify-center disabled:opacity-50 disabled:cursor-not-allowed hover:bg-primary/90 transition-colors flex-shrink-0"
            >
              <Send className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
