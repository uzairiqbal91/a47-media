import { useState } from 'react'
import { Check, X } from 'lucide-react'

import type { SafeApprovalSummary } from '@/lib/agent/client/a47-workflow-chat-transport'
import { formatUsageDollars } from '@/lib/usage/prices'
import { useCostPreview } from '@/components/usage/UsageCostHint'

export function AgentApprovalCard({
  workspaceId,
  approval,
  onSubmitted,
}: {
  workspaceId: string
  approval: SafeApprovalSummary
  onSubmitted?: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // ENG-1142 (b): "up to about 12% of your week" for the person approving (the actor pays).
  const weekPreview = useCostPreview(approval.quotedMaxCredits, { upTo: true })

  async function submit(decision: 'approved' | 'rejected') {
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(
        `/api/agent/${workspaceId}/approvals/${approval.id}/decision`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ decision }),
        },
      )
      if (!response.ok) {
        const body = await response.json().catch(() => ({})) as { error?: string }
        throw new Error(body.error ?? 'Approval failed')
      }
      onSubmitted?.()
    } catch (approvalError) {
      setError(approvalError instanceof Error ? approvalError.message : 'Approval failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-5 mb-3 rounded-md border border-border bg-card px-3 py-3 text-xs">
      <div className="mb-2 flex items-center justify-between gap-3">
        <span className="font-semibold text-foreground">{approval.actionType}</span>
        {approval.quotedMaxCredits != null && (
          <span className="text-muted-foreground">
            {weekPreview
              ? `${weekPreview} (${formatUsageDollars(approval.quotedMaxCredits)})`
              : `up to ${formatUsageDollars(approval.quotedMaxCredits)} of usage`}
          </span>
        )}
      </div>
      <p className="mb-3 text-muted-foreground">{approval.safeSummary}</p>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => submit('approved')}
          className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1.5 text-primary-foreground disabled:opacity-50"
        >
          <Check className="h-3.5 w-3.5" />
          Approve
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => submit('rejected')}
          className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 disabled:opacity-50"
        >
          <X className="h-3.5 w-3.5" />
          Reject
        </button>
      </div>
      {error && <p className="mt-2 text-destructive">{error}</p>}
    </div>
  )
}
