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
  /** ENG-892 columns — absent until the migration is applied. */
  targets?: string[] | null
  hit_count?: number | null
}

const STATUS_LABELS: Record<LearningRule['status'], string> = {
  proposed: 'Waiting',
  applied: 'Active',
  dismissed: 'Dismissed',
  reverted: 'Undone',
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
    <div className="border border-border rounded-md p-4 space-y-2">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <p className="font-sans text-sm text-foreground">{rule.rule_text}</p>
          <p className="font-sans text-xs text-muted-foreground">
            {rule.targets && rule.targets.length > 0 ? `Applies to: ${rule.targets.join(', ')}` : rule.failure_signature}
            {rule.hit_count && rule.hit_count > 1 ? ` · Taught ${rule.hit_count} times` : ''}
          </p>
          {rule.origin_reason && (
            <p className="font-sans text-xs text-muted-foreground">
              {/* ENG-2267: proposed by the automatic ad check after a repeat fail, not by a rejection. */}
              {rule.failure_signature.startsWith('ad_check_') ? 'From the ad check' : 'From rejection'}: &ldquo;{rule.origin_reason.slice(0, 240)}&rdquo;
            </p>
          )}
        </div>
        <span className="shrink-0 font-sans text-xs uppercase tracking-wide text-muted-foreground">
          {STATUS_LABELS[rule.status] ?? rule.status}
        </span>
      </div>

      <div className="flex flex-wrap gap-2">
        {rule.status === 'proposed' && (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => runAction('approve', 'Lesson active — the next piece follows it')}
            >
              {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3 mr-1" />}
              Activate
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => runAction('dismiss', 'Lesson dismissed')}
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
            onClick={() => runAction('revert', 'Lesson undone — the next piece no longer reads it')}
          >
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <RotateCcw className="h-3 w-3 mr-1" />}
            Undo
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
      toast.error(err instanceof Error ? err.message : 'Could not load lessons')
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
        No lessons yet. When you reject a piece and say why, the reason becomes a lesson here.
      </p>
    )
  }

  return (
    <div className="space-y-6">
      {proposed.length > 0 && (
        <div className="space-y-3">
          <h4 className="font-sans text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Waiting for you to activate ({proposed.length})
          </h4>
          {proposed.map((rule) => (
            <RuleRow key={rule.id} rule={rule} workspaceId={workspaceId} onAction={loadRules} />
          ))}
        </div>
      )}

      {applied.length > 0 && (
        <div className="space-y-3">
          <h4 className="font-sans text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Active ({applied.length})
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
        <h3 className="text-base font-semibold text-foreground">Lessons from rejections</h3>
      </div>
      <p className="font-sans text-sm text-muted-foreground">
        Every reason given when a piece is rejected becomes a lesson that the next pieces follow straight
        away — the writing, the caption and the slide design. Undo any lesson that got it wrong.
      </p>
      <LearningRulesPanel workspaceId={workspaceId} />
    </section>
  )
}
