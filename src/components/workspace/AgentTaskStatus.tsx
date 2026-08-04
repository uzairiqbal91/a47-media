import { Loader2, AlertCircle } from 'lucide-react'

import type { ActiveAgentTaskSnapshot } from '@/lib/agent/client/a47-workflow-chat-transport'
import { formatAgentTaskProgress } from '@/lib/agent/progress-labels'

export function AgentTaskStatus({
  task,
}: {
  task: ActiveAgentTaskSnapshot | null
}) {
  if (!task) return null

  const needsAttention = task.status === 'needs_reconciliation'
  const Icon = needsAttention ? AlertCircle : Loader2
  const { primary, secondary } = formatAgentTaskProgress({
    status: task.status,
    currentStage: task.currentStage,
    statusReason: task.statusReason,
  })

  return (
    <div className="mx-5 mb-3 rounded-md border border-black/10 bg-card px-3 py-2 text-xs text-muted-foreground">
      <div className="flex items-center gap-2">
        <Icon className={`h-3.5 w-3.5 ${needsAttention ? 'text-destructive' : 'text-primary animate-spin'}`} />
        <span className="font-medium text-foreground">{primary}</span>
        {secondary ? <span>{secondary}</span> : null}
      </div>
    </div>
  )
}
