'use client'

import { useState } from 'react'
import { ChatMessage, type ChatMessageData } from '@/components/workspace/ChatMessage'
import { groupToolMessagesForDisplay } from '@/components/workspace/chat-tool-group'

export interface PreviewAgentViewProps {
  messages: readonly ChatMessageData[]
  status: 'ready' | 'submitted' | 'streaming' | 'error' | 'unavailable' | 'blocked'
  error?: string | null
  onSend: (text: string) => void | Promise<void>
  onResume?: () => void | Promise<void>
  onStop?: () => void | Promise<void>
}

export function PreviewAgentConversationView({ messages, status, error, onSend, onResume, onStop }: PreviewAgentViewProps) {
  const [draft, setDraft] = useState('')
  const canSend = status === 'ready' || status === 'error'
  const unavailable = status === 'unavailable'

  return (
    <section className="flex min-h-[28rem] flex-col rounded-2xl border border-border bg-card">
      <header className="border-b border-border px-5 py-4">
        <h2 className="text-xl font-semibold text-foreground">Agent Chat</h2>
      </header>
      <div role="log" aria-label="Agent conversation" aria-live="polite" aria-busy={status === 'submitted' || status === 'streaming'} className="flex-1 space-y-4 p-5">
        {groupToolMessagesForDisplay([...messages]).map((message) => <ChatMessage key={message.id} message={message} soloOperatorThread />)}
        {status === 'submitted' && <p className="text-sm text-muted-foreground">Working on your message…</p>}
      </div>
      {error && <p role="alert" className="px-5 pb-3 text-sm text-destructive">{error}</p>}
      <form
        aria-label="Message agent"
        className="border-t border-border p-4"
        onSubmit={(event) => {
          event.preventDefault()
          const text = draft.trim()
          if (!canSend || !text) return
          void onSend(text)
          setDraft('')
        }}
      >
        <label htmlFor="preview-agent-message" className="sr-only">Message agent</label>
        <textarea
          id="preview-agent-message"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          disabled={!canSend}
          placeholder={unavailable ? 'Agent is temporarily unavailable.' : 'Message your agent…'}
          rows={3}
          maxLength={4000}
          className="w-full resize-none rounded-xl border border-border bg-background p-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-70"
        />
        <div className="mt-3 flex justify-end">
          {onResume && <button type="button" onClick={() => void onResume()} className="min-h-11 px-5 text-sm font-semibold">Resume turn</button>}
          {onStop && <button type="button" onClick={() => void onStop()} className="min-h-11 px-5 text-sm font-semibold">Stop response</button>}
          <button type="submit" disabled={!canSend || !draft.trim()} className="min-h-11 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50">
            Send message
          </button>
        </div>
      </form>
    </section>
  )
}
