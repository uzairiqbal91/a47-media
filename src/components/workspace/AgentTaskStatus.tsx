import { Loader2, AlertCircle } from 'lucide-react'

import type { ActiveAgentTaskSnapshot } from '@/lib/agent/client/a47-workflow-chat-transport'
import type { AgentTaskStatus as DurableTaskStatus } from '@/lib/agent/durable/contracts'
import { formatAgentTaskProgress } from '@/lib/agent/progress-labels'

/** Hide once wait cards / terminal outcomes own the UI. */
const HIDDEN_STATUSES = new Set<DurableTaskStatus>([
  'waiting',
  'completed',
  'failed',
  'cancelled',
  // ENG-495 — `cancelling` is settlement, not a live step. Showing it spun "Stopping"
  // forever while the header read "Online".
  'cancelling',
])

/** In-thread progress bubble (ENG-213). Prefer `label` while streaming. */
export function AgentTaskStatus({
  task,
  label,
  elapsedLabel,
}: {
  task: ActiveAgentTaskSnapshot | null
  label?: string | null
  elapsedLabel?: string | null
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
          {elapsedLabel ? <span className="tabular-nums">· {elapsedLabel}</span> : null}
        </div>
      </div>
    </div>
  )
}
