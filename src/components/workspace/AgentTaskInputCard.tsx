'use client'

import { useEffect, useState } from 'react'
import { Send } from 'lucide-react'
import { GrowingTextarea } from '@/components/ui/growing-textarea'

interface AgentTaskInputCardProps {
  workspaceId: string
  taskId: string
  waitSequence: number
  onSubmitted?: () => void
}

/**
 * ENG-491 — do not flash "Agent needs input" while the question set is still landing.
 *
 * `beginWait` flips the task to `user_input` before `createQuestionSet` writes the questions, so a
 * poll in that window used to paint the July textarea for a beat and then swap it for the card.
 * Hold a quiet line first; if no questions arrive, the textarea is still the real fallback.
 */
export function DelayedTaskInputCard(props: AgentTaskInputCardProps) {
  const [showFallback, setShowFallback] = useState(false)
  useEffect(() => {
    setShowFallback(false)
    const timer = window.setTimeout(() => setShowFallback(true), 1_200)
    return () => window.clearTimeout(timer)
  }, [props.taskId, props.waitSequence])
  if (!showFallback) {
    return (
      <p className="mx-4 mt-3 text-[12px] leading-snug text-muted-foreground">
        Getting the questions ready…
      </p>
    )
  }
  return <AgentTaskInputCard {...props} />
}

export function AgentTaskInputCard({
  workspaceId,
  taskId,
  waitSequence,
  onSubmitted,
}: AgentTaskInputCardProps) {
  const [message, setMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const trimmed = message.trim()

  const submitInput = async () => {
    if (!trimmed || submitting) return
    setSubmitting(true)
    try {
      const response = await fetch(`/api/agent/${workspaceId}/tasks/${taskId}/input`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientRequestId: crypto.randomUUID(),
          waitSequence,
          message: trimmed,
        }),
      })
      if (!response.ok) throw new Error('Task input failed')
      setMessage('')
      onSubmitted?.()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-4 mt-3 rounded-lg border border-black/10 bg-background px-3 py-3">
      <div className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        Reply to continue
      </div>
      <div className="flex items-end gap-2">
        <GrowingTextarea
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          minRows={2}
          maxRows={12}
          expandLabel="Edit reply"
          wrapperClassName="flex-1 min-w-0"
          maxLength={10_000}
          className="w-full rounded-lg border border-black/10 px-3 py-2 text-[13px] outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:cursor-not-allowed disabled:bg-muted/40"
          placeholder="Reply to continue this task..."
          disabled={submitting}
        />
        <button
          type="button"
          onClick={submitInput}
          disabled={!trimmed || submitting}
          title="Send input"
          className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-primary text-white transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Send className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}
