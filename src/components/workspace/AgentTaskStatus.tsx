import { Loader2, AlertCircle } from 'lucide-react'

import type { ActiveAgentTaskSnapshot } from '@/lib/agent/client/a47-workflow-chat-transport'
import { formatAgentTaskProgress } from '@/lib/agent/progress-labels'
import type { AgentTaskStatus as DurableTaskStatus } from '@/lib/agent/durable/contracts'

/**
 * ENG-213 — live task progress as an in-chat reply bubble (not a bar above the composer).
 *
 * Approval / user-input cards stay near the input; those are actionable. This row is only the
 * "agent is working" signal that used to sit on top of the composer as raw `dispatching`.
 */
const HIDDEN_STATUSES = new Set<DurableTaskStatus>([
  'waiting',
  'completed',
  'failed',
  'cancelled',
])

export function AgentTaskStatus({
  task,
  /** Prefer the live header phrase (Thinking… / tool label / Writing…) when streaming. */
  label,
}: {
  task: ActiveAgentTaskSnapshot | null
  label?: string | null
}) {
  if (!task) return null
  if (HIDDEN_STATUSES.has(task.status)) return null

  const needsAttention = task.status === 'needs_reconciliation'
  const Icon = needsAttention ? AlertCircle : Loader2
  const { primary, secondary } = formatAgentTaskProgress({
    status: task.status,
    currentStage: task.currentStage,
    statusReason: task.statusReason,
  })
  const text = (label && label.trim()) || primary

  return (
    <div className="flex justify-start" data-message-id={`task-status-${task.taskId}`}>
      <div className="max-w-[85%] px-3.5 py-2.5 bg-card border border-black/10 rounded-xl text-xs text-muted-foreground">
        <div className="flex items-center gap-2">
          <Icon className={`h-3.5 w-3.5 flex-shrink-0 ${needsAttention ? 'text-destructive' : 'text-primary animate-spin'}`} />
          <span className="font-medium text-foreground">{text}</span>
          {secondary && secondary !== text ? <span>{secondary}</span> : null}
        </div>
      </div>
    </div>
  )
}
