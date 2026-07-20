'use client'

import { useState, useRef, useEffect, useCallback } from 'react'
import { useWorkspace } from './WorkspaceProvider'
import { ChatMessage, type ChatMessageData } from './ChatMessage'
import { Bot, Send, Square, ChevronDown, Plus, MessageSquare, Loader2 } from 'lucide-react'
import type { AgentSSEEvent } from '@/lib/agent/agent-loop'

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
  const abortRef = useRef<AbortController | null>(null)
  // toolCallIds of in-flight content-producing tools, so we can post a clear completion note on success.
  const contentToolIdsRef = useRef<Set<string>>(new Set())
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)

  // Share the open conversation with the workspace so the Chat+Feed panel scopes to this session.
  useEffect(() => {
    setActiveConversationId(conversationId)
  }, [conversationId, setActiveConversationId])

  // Auto-scroll only when new messages are added (not on content updates)
  const prevMessageCountRef = useRef(0)
  useEffect(() => {
    if (messages.length > prevMessageCountRef.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
    prevMessageCountRef.current = messages.length
  }, [messages])

  // Cleanup AbortController on unmount
  useEffect(() => {
    return () => { abortRef.current?.abort() }
  }, [])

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

  // Switch to a different conversation
  const switchConversation = useCallback(async (conv: ConversationSummary) => {
    setDropdownOpen(false)
    setConversationId(conv.id)
    setConversationTitle(conv.title)
    setCanReply(conv.canReply ?? true)
    setMessages([]) // Clear while loading

    try {
      const res = await fetch(
        `/api/agent/${workspace.id}/conversations/${conv.id}/messages`
      )
      if (!res.ok) throw new Error('Failed to fetch messages')
      const data = await res.json()

      setMessages((data.messages || []).map(mapDbMessage))
    } catch (err) {
      console.error('Error loading conversation:', err)
    }
  }, [workspace.id])

  // Start a new chat
  const handleNewChat = useCallback(() => {
    setConversationId(null)
    setConversationTitle(null)
    setCanReply(true) // a fresh chat is always yours to type in
    setMessages([])
    setDropdownOpen(false)
    inputRef.current?.focus()
  }, [])

  const handleSend = useCallback(async () => {
    const text = input.trim()
    if (!text || streaming || !canReply) return

    setInput('')
    setStreaming(true)

    // Add user message to local state. The optimistic bubble carries the viewer's own name; the
    // `done` reconcile later replaces it with the authoritative persisted senderName.
    const userMsg: ChatMessageData = {
      id: `user-${crypto.randomUUID()}`,
      role: 'user',
      messageType: 'text',
      content: text,
      senderName: viewerName ?? null,
    }
    setMessages((prev) => [...prev, userMsg])

    // Start SSE stream
    const controller = new AbortController()
    abortRef.current = controller

    try {
      const res = await fetch(`/api/agent/${workspace.id}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          conversation_id: conversationId,
        }),
        signal: controller.signal,
      })

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Request failed' }))
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${crypto.randomUUID()}`,
            role: 'system',
            messageType: 'error',
            content: err.error || 'Failed to connect to agent',
          },
        ])
        setStreaming(false)
        return
      }

      const reader = res.body?.getReader()
      if (!reader) {
        setStreaming(false)
        return
      }

      const decoder = new TextDecoder()
      let buffer = ''
      let currentAgentText = ''
      let currentAgentMsgId = `agent-${crypto.randomUUID()}`
      let textDeltaPending = false
      // The conversation this turn belongs to — may be MINTED by the first status event for a new
      // chat, so we track it locally (state is async) to reconcile against the DB on `done`.
      let streamConversationId: string | null = conversationId

      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() || '' // Keep incomplete line in buffer

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue
          const jsonStr = line.slice(6).trim()
          if (!jsonStr) continue

          let event: AgentSSEEvent
          try {
            event = JSON.parse(jsonStr)
          } catch {
            continue
          }

          switch (event.type) {
            case 'text_delta':
              currentAgentText += event.content
              // RAF-batch text delta updates to avoid per-chunk re-renders
              if (!textDeltaPending) {
                textDeltaPending = true
                requestAnimationFrame(() => {
                  textDeltaPending = false
                  const textSnapshot = currentAgentText
                  const msgId = currentAgentMsgId
                  setMessages((prevRaw) => {
                    // U8: clear the trailing "Thinking…" status the moment tokens start streaming.
                    const prev = stripTrailingStatus(prevRaw)
                    const idx = prev.findIndex((m) => m.id === msgId)
                    if (idx >= 0) {
                      const updated = [...prev]
                      updated[idx] = { ...updated[idx], content: textSnapshot }
                      return updated
                    }
                    return [
                      ...prev,
                      {
                        id: msgId,
                        role: 'agent' as const,
                        messageType: 'text' as const,
                        content: textSnapshot,
                      },
                    ]
                  })
                })
              }
              break

            case 'status': {
              // Try to extract conversationId from initial status
              try {
                const meta = JSON.parse(event.message)
                if (meta.conversationId) {
                  streamConversationId = meta.conversationId
                  setConversationId(meta.conversationId)
                  break
                }
              } catch {
                // Not JSON — show as status message
              }

              setMessages((prev) => [
                ...prev,
                {
                  id: `status-${crypto.randomUUID()}`,
                  role: 'system',
                  messageType: 'status',
                  content: event.message,
                },
              ])
              break
            }

            case 'tool_call_start':
              // A tool call ends the current assistant turn — start a FRESH bubble for whatever
              // text comes after it, so a multi-step reply (e.g. "let me research…" → tool → the
              // answer) renders as distinct messages instead of concatenating into one bubble.
              currentAgentText = ''
              currentAgentMsgId = `agent-${crypto.randomUUID()}`
              // Show a "generating…" placeholder in the feed the moment a content-producing tool starts.
              if (CONTENT_PRODUCING_TOOLS.has(event.toolName)) {
                setPendingGeneration(true)
                contentToolIdsRef.current.add(event.toolCallId)
              }
              // U8: a tool call is real output starting — clear the trailing "Thinking…" status too.
              setMessages((prev) => [
                ...stripTrailingStatus(prev),
                {
                  id: `tool-${event.toolCallId}`,
                  role: 'agent',
                  messageType: 'tool_call',
                  content: `Calling ${event.toolName}`,
                  metadata: { toolName: event.toolName, toolCallId: event.toolCallId },
                },
              ])
              break

            case 'tool_call_result': {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === `tool-${event.toolCallId}`
                    ? {
                        ...m,
                        content: `${m.metadata?.toolName}: ${event.success ? 'Done' : 'Failed'}`,
                        metadata: { ...m.metadata, result: event.result, success: event.success, done: true },
                      }
                    : m
                )
              )
              // A content-producing tool just finished — post a clear, unmistakable completion note so
              // the operator knows generation is DONE (not still running) and where to look.
              if (contentToolIdsRef.current.has(event.toolCallId)) {
                contentToolIdsRef.current.delete(event.toolCallId)
                setPendingGeneration(false)
                setMessages((prev) => [
                  ...prev,
                  {
                    id: `done-${event.toolCallId}`,
                    role: 'agent',
                    messageType: 'text',
                    content: event.success
                      ? '✅ Content ready — it’s in the feed on the right. Click it to review.'
                      : '⚠️ That content didn’t generate. You can ask me to try again.',
                  },
                ])
              }
              break
            }

            case 'error':
              setMessages((prev) => [
                ...prev,
                {
                  id: `err-${crypto.randomUUID()}`,
                  role: 'system',
                  messageType: 'error',
                  content: event.message,
                },
              ])
              break

            case 'conversation_title':
              setConversationTitle(event.title)
              break

            case 'done':
              // Reset for next message
              currentAgentText = ''
              currentAgentMsgId = `agent-${crypto.randomUUID()}`
              // Refresh conversation list (new conversation may have been created)
              refreshConversations()
              // The turn is done — refetch the feed so any content the agent produced appears
              // without a page refresh, and clear the "generating…" placeholder.
              setPendingGeneration(false)
              bumpFeedRefresh()
              // Reconcile against the persisted messages. The agent loop writes every message
              // (user/agent/tool_call) to the DB before `done`; re-reading them replaces the
              // transient streamed bubbles with the authoritative set — so even if a mid-stream
              // event was buffered or dropped, the reply is guaranteed to appear WITHOUT a manual
              // page refresh (this is the structural fix for "only shows up after refresh").
              if (streamConversationId) {
                const convId = streamConversationId
                fetch(`/api/agent/${workspace.id}/conversations/${convId}/messages`)
                  .then((r) => (r.ok ? r.json() : null))
                  .then((data) => {
                    // U7: merge by DB id (preserve the client-only "Content ready" note, drop
                    // transients) instead of a wholesale swap — kills the flicker and the lost note.
                    if (data?.messages) {
                      const dbMsgs = data.messages.map(mapDbMessage)
                      setMessages((prev) => reconcileMessages(prev, dbMsgs))
                    }
                  })
                  .catch(() => { /* keep the streamed messages on a failed reconcile */ })
              }
              break
          }
        }
      }
    } catch (error) {
      if ((error as Error).name !== 'AbortError') {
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
      setStreaming(false)
      setPendingGeneration(false) // never leave a stuck "generating…" placeholder on error/abort
      contentToolIdsRef.current.clear()
      abortRef.current = null
    }
  }, [input, streaming, canReply, viewerName, workspace.id, conversationId, refreshConversations, setPendingGeneration, bumpFeedRefresh])

  const handleStop = useCallback(() => {
    abortRef.current?.abort()
  }, [])

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  return (
    <div className="w-full h-full bg-card border-r border-black/10 flex flex-col">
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
            <ChatMessage key={msg.id} message={msg} />
          ))
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div className="border-t border-black/10 flex-shrink-0">
        {!canReply && (
          <div className="px-4 pt-2.5 text-[11px] text-muted-foreground leading-snug">
            Read-only — this conversation was started by someone else. Start a new chat to reply.
          </div>
        )}
        <div className="px-4 py-3 flex items-end gap-2">
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              canReply ? `Message ${workspace.name} agent...` : 'Read-only — start a new chat to reply'
            }
            className="flex-1 border border-black/10 rounded-2xl px-4 py-2.5 text-[13px] font-sans outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all resize-none max-h-32 disabled:bg-muted/40 disabled:cursor-not-allowed"
            rows={1}
            disabled={streaming || !canReply}
          />
          {streaming ? (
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
              disabled={!input.trim() || !canReply}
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
