'use client'

import { useState, useRef, useEffect, useCallback } from 'react'
import { useWorkspace } from './WorkspaceProvider'
import { ChatMessage, type ChatMessageData } from './ChatMessage'
import { Bot, Send, Square } from 'lucide-react'
import type { AgentSSEEvent } from '@/lib/agent/agent-loop'

export function ChatPanel() {
  const { workspace } = useWorkspace()
  const [messages, setMessages] = useState<ChatMessageData[]>([])
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [conversationId, setConversationId] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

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

  const handleSend = useCallback(async () => {
    const text = input.trim()
    if (!text || streaming) return

    setInput('')
    setStreaming(true)

    // Add user message to local state
    const userMsg: ChatMessageData = {
      id: `user-${crypto.randomUUID()}`,
      role: 'user',
      messageType: 'text',
      content: text,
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
                  setMessages((prev) => {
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
              setMessages((prev) => [
                ...prev,
                {
                  id: `tool-${event.toolCallId}`,
                  role: 'agent',
                  messageType: 'tool_call',
                  content: `Calling ${event.toolName}`,
                  metadata: { toolName: event.toolName, toolCallId: event.toolCallId },
                },
              ])
              break

            case 'tool_call_result':
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === `tool-${event.toolCallId}`
                    ? {
                        ...m,
                        content: `${m.metadata?.toolName}: ${event.success ? 'Done' : 'Failed'}`,
                        metadata: { ...m.metadata, result: event.result, success: event.success },
                      }
                    : m
                )
              )
              break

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

            case 'done':
              // Reset for next message
              currentAgentText = ''
              currentAgentMsgId = `agent-${Date.now()}`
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
      abortRef.current = null
    }
  }, [input, streaming, workspace.id, conversationId])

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
    <div className="w-[38%] bg-card border-r border-black/10 flex flex-col">
      {/* Header */}
      <div className="px-5 py-4 border-b border-black/10 flex items-center justify-between flex-shrink-0">
        <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-sm font-semibold flex items-center gap-2">
          <Bot className="h-4 w-4" />
          {workspace.name} Agent
          <span className="bg-teal-600/10 text-teal-600 text-[10px] font-semibold px-2 py-0.5 rounded">
            {streaming ? 'Working...' : 'Online'}
          </span>
        </h3>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-5 py-4 bg-[#F5F6FC] space-y-3">
        {messages.length === 0 && (
          <div className="flex items-center justify-center h-full">
            <div className="text-center max-w-[280px]">
              <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-primary to-purple-500 flex items-center justify-center mx-auto mb-4">
                <Bot className="h-7 w-7 text-white" />
              </div>
              <h4 className="font-['Saira_Semi_Condensed',sans-serif] font-semibold text-base mb-2">
                {workspace.name} Agent
              </h4>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Try: &quot;Find trending articles about [topic] and create 3 Instagram carousels&quot;
              </p>
            </div>
          </div>
        )}

        {messages.map((msg) => (
          <ChatMessage key={msg.id} message={msg} />
        ))}
        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div className="px-5 py-4 border-t border-black/10 flex items-end gap-2.5 flex-shrink-0">
        <textarea
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={`Message ${workspace.name} agent...`}
          className="flex-1 border border-black/10 rounded-2xl px-4 py-2.5 text-[13px] font-['Montserrat',sans-serif] outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all resize-none max-h-32"
          rows={1}
          disabled={streaming}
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
            disabled={!input.trim()}
            className="w-9 h-9 rounded-full bg-primary text-white flex items-center justify-center disabled:opacity-50 disabled:cursor-not-allowed hover:bg-primary/90 transition-colors flex-shrink-0"
          >
            <Send className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  )
}
