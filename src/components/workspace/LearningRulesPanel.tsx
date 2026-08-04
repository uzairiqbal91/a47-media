'use client'

import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Loader2, Brain, Check, X, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'

interface LearningRule {
  id: string
  status: 'proposed' | 'applied' | 'dismissed' | 'reverted'
  rule_text: string
  origin_reason: string | null
  failure_signature: string
  content_output_id: string | null
  created_at: string
  resolved_at: string | null
}

function RuleRow({
  rule,
  workspaceId,
  onAction,
}: {
  rule: LearningRule
  workspaceId: string
  onAction: () => void
}) {
  const [busy, setBusy] = useState(false)

  const runAction = async (path: string, successMsg: string) => {
    setBusy(true)
    try {
      const res = await fetch(`/api/clients/${workspaceId}/learning/rules/${rule.id}/${path}`, {
        method: 'POST',
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || 'Action failed')
        return
      }
      toast.success(successMsg)
      onAction()
    } catch {
      toast.error('Action failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="border border-editorial-rule rounded-md p-4 space-y-2">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <p className="font-sans text-sm text-foreground">{rule.rule_text}</p>
          <p className="font-mono text-xs text-muted-foreground">{rule.failure_signature}</p>
          {rule.origin_reason && (
            <p className="font-sans text-xs text-muted-foreground">
              From rejection: &ldquo;{rule.origin_reason.slice(0, 160)}&rdquo;
            </p>
          )}
        </div>
        <span className="shrink-0 font-sans text-xs uppercase tracking-wide text-muted-foreground">
          {rule.status}
        </span>
      </div>

      <div className="flex flex-wrap gap-2">
        {rule.status === 'proposed' && (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => runAction('approve', 'Rule approved — agent will follow it')}
            >
              {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3 mr-1" />}
              Approve
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => runAction('dismiss', 'Rule dismissed')}
            >
              {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <X className="h-3 w-3 mr-1" />}
              Dismiss
            </Button>
          </>
        )}
        {rule.status === 'applied' && (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => runAction('revert', 'Rule reverted')}
          >
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <RotateCcw className="h-3 w-3 mr-1" />}
            Revert
          </Button>
        )}
      </div>
    </div>
  )
}

export function LearningRulesPanel({ workspaceId }: { workspaceId: string }) {
  const [rules, setRules] = useState<LearningRule[]>([])
  const [loading, setLoading] = useState(true)

  const loadRules = useCallback(async () => {
    try {
      const res = await fetch(`/api/clients/${workspaceId}/learning/rules`)
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Failed to load')
      setRules(data.rules ?? [])
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not load learned rules')
    } finally {
      setLoading(false)
    }
  }, [workspaceId])

  useEffect(() => {
    void loadRules()
  }, [loadRules])

  const proposed = rules.filter((r) => r.status === 'proposed')
  const applied = rules.filter((r) => r.status === 'applied')
  const history = rules.filter((r) => r.status === 'reverted' || r.status === 'dismissed')

  if (loading) {
    return <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
  }

  if (rules.length === 0) {
    return (
      <p className="font-sans text-sm text-muted-foreground">
        No learned rules yet. Rejecting content with a reason will propose rules here for your approval.
      </p>
    )
  }

  return (
    <div className="space-y-6">
      {proposed.length > 0 && (
        <div className="space-y-3">
          <h4 className="font-sans text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Proposed ({proposed.length})
          </h4>
          {proposed.map((rule) => (
            <RuleRow key={rule.id} rule={rule} workspaceId={workspaceId} onAction={loadRules} />
          ))}
        </div>
      )}

      {applied.length > 0 && (
        <div className="space-y-3">
          <h4 className="font-sans text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Applied ({applied.length})
          </h4>
          {applied.map((rule) => (
            <RuleRow key={rule.id} rule={rule} workspaceId={workspaceId} onAction={loadRules} />
          ))}
        </div>
      )}

      {history.length > 0 && (
        <div className="space-y-3">
          <h4 className="font-sans text-xs font-medium uppercase tracking-wide text-muted-foreground">
            History ({history.length})
          </h4>
          {history.slice(0, 5).map((rule) => (
            <RuleRow key={rule.id} rule={rule} workspaceId={workspaceId} onAction={loadRules} />
          ))}
        </div>
      )}
    </div>
  )
}

export function LearningRulesSection({ workspaceId }: { workspaceId: string }) {
  return (
    <section className="space-y-4">
      <div className="flex items-center gap-2">
        <Brain className="h-4 w-4 text-muted-foreground" />
        <h3 className="font-display text-base font-semibold text-foreground">Learned rules</h3>
      </div>
      <p className="font-sans text-sm text-muted-foreground">
        Rejection feedback distills into proposed rules. Nothing applies until you approve — the agent
        reads approved rules on every turn.
      </p>
      <LearningRulesPanel workspaceId={workspaceId} />
    </section>
  )
}
