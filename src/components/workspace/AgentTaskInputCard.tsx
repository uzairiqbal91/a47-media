'use client'

import { useState } from 'react'
import { Send } from 'lucide-react'
import { GrowingTextarea } from '@/components/ui/growing-textarea'
import { postAgentTaskInput } from '@/lib/agent/client/post-task-input'

interface AgentTaskInputCardProps {
  workspaceId: string
  taskId: string
  waitSequence: number
  onSubmitted?: () => void
}

interface DelayedTaskInputCardProps extends AgentTaskInputCardProps {
  /** True when this wait is `ask_operator` and the question buttons have not landed yet. */
  questionsComing?: boolean
}

export function isAskOperatorHold(currentStage: string | null | undefined): boolean {
  return currentStage === 'ask_operator'
}

/**
 * ENG-1253 — an `ask_operator` park writes `user_input` before the question set exists. Do not
 * mount Reply to continue in that window: the buttons are coming. A genuine free-text continue
 * still gets the textarea.
 */
export function DelayedTaskInputCard({ questionsComing = false, ...props }: DelayedTaskInputCardProps) {
  if (questionsComing) {
    return (
      <p
        className="mx-4 mt-3 text-xs leading-snug text-muted-foreground"
        data-testid="questions-ready-hold"
      >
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
      await postAgentTaskInput({
        workspaceId,
        taskId,
        waitSequence,
        message: trimmed,
      })
      setMessage('')
      onSubmitted?.()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-4 mt-3 rounded-lg border border-border bg-background px-3 py-3">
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
          className="w-full rounded-lg border border-border px-3 py-2 text-[13px] outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20 disabled:cursor-not-allowed disabled:bg-muted/40"
          placeholder="Reply to continue this task..."
          disabled={submitting}
        />
        <button
          type="button"
          onClick={submitInput}
          disabled={!trimmed || submitting}
          title="Send input"
          className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Send className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}
