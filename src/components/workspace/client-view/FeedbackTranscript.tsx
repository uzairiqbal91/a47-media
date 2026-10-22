'use client'

import { useEffect, useRef, useState } from 'react'
import { ChatMessage, type ChatMessageData } from '@/components/workspace/ChatMessage'
import { groupToolMessagesForDisplay } from '@/components/workspace/chat-tool-group'
import { cn } from '@/lib/utils'

interface FeedbackPayload {
  conversationId?: string | null
  running?: boolean
  messages?: ChatMessageData[]
}

const MESSAGE_TYPES = new Set<ChatMessageData['messageType']>(['text', 'status', 'error', 'tool_call', 'structured_choice'])

/** What Stop writes into the staff chat. The client did not press Stop. */
const STAFF_STOPPED_NOTICE = 'You stopped this request, so I won\'t do any more on it.'
const CLIENT_STOPPED_NOTICE = 'Your editor-in-chief stopped this request, so nothing more will be done on it.'

function messagesFrom(body: FeedbackPayload): ChatMessageData[] {
  if (!Array.isArray(body.messages)) return []
  return body.messages.flatMap((message) => {
    if (!message || typeof message.id !== 'string' || typeof message.content !== 'string') return []
    if (message.role !== 'user' && message.role !== 'agent' && message.role !== 'system') return []
    if (!MESSAGE_TYPES.has(message.messageType)) return []
    return [message]
  })
}

/**
 * The staff run a change request started. View only: no composer and no way to send.
 * Staff and the client both read it. The piece screen polls while the turn is still running.
 */
export function FeedbackTranscript({
  pieceId,
  refreshToken = 0,
  className,
  asked,
  forceVisible = false,
  onSettled,
  forClient = false,
}: {
  pieceId: string
  refreshToken?: number
  className?: string
  /** The client's own words, shown at once so the chat is not blank while the run loads. */
  asked?: string | null
  /** Draw the chat even before the run has a saved conversation. */
  forceVisible?: boolean
  /** The run finished. The piece page reloads so the new version is the one on screen. */
  onSettled?: () => void
  /** The viewer is the client. Their request reads as theirs, not as a staff note. */
  forClient?: boolean
}) {
  const [payload, setPayload] = useState<FeedbackPayload | null>(null)
  const sawRunning = useRef(false)
  const onSettledRef = useRef(onSettled)
  onSettledRef.current = onSettled

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setInterval> | undefined
    sawRunning.current = false
    const pull = async () => {
      try {
        const res = await fetch(`/api/content-feed/${pieceId}/feedback`, { cache: 'no-store' })
        if (!res.ok || cancelled) return
        const body = await res.json() as FeedbackPayload
        if (!Array.isArray(body?.messages) || cancelled) return
        setPayload(body)
        const running = body.running === true
        if (running) sawRunning.current = true
        else if (sawRunning.current) {
          sawRunning.current = false
          onSettledRef.current?.()
        }
        if (running && !timer) timer = setInterval(() => { void pull() }, 2000)
        if (!running && timer) {
          clearInterval(timer)
          timer = undefined
        }
      } catch {
        // The piece stays readable. The next visit asks again.
      }
    }
    void pull()
    return () => {
      cancelled = true
      if (timer) clearInterval(timer)
    }
  }, [pieceId, refreshToken])

  const loaded = payload ? messagesFrom(payload) : []
  const askedText = typeof asked === 'string' ? asked.trim() : ''
  const messages = loaded.map((message) => {
    const marked = message.role === 'user' && message.content.startsWith('This is feedback from the client.')
    const clientRequest = marked || (message.role === 'user' && askedText.length > 0 && message.content.trim() === askedText)
    let content = marked && askedText ? askedText : message.content
    if (forClient && content === STAFF_STOPPED_NOTICE) content = CLIENT_STOPPED_NOTICE
    if (!forClient || !clientRequest) return { ...message, content }
    return { ...message, content, isOwn: true, senderName: null }
  })
  if (!forceVisible && !payload?.conversationId && messages.length === 0) return null
  const working = !payload || payload.running === true
  const title = forClient ? 'Your request' : 'Feedback from the client'

  return (
    <section
      aria-label={title}
      className={cn('rounded-card border border-primary/40 bg-card p-5 text-[0.9375rem]', className)}
    >
      <h2 className="text-base font-semibold text-foreground">{title}</h2>
      <div role="log" aria-live="polite" aria-busy={working} className="mt-3 space-y-4">
        {messages.length === 0 && asked ? (
          <p className="text-foreground">You asked: “{asked}”</p>
        ) : null}
        {groupToolMessagesForDisplay(messages).map((message) => (
          <ChatMessage key={message.id} message={message} soloOperatorThread />
        ))}
        {working ? (
          <p className="text-muted-foreground">
            {forClient ? 'Your editor-in-chief is working on this…' : 'Working on this…'}
          </p>
        ) : null}
      </div>
    </section>
  )
}
