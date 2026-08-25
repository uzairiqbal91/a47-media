'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Loader2, Telescope, CheckCircle2, AlertCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * O5 — the "Run deep research" trigger + poller.
 *
 * Kicks the staff-triggered brand deep-research pass (`POST /api/clients/[id]/brand-research`) and
 * polls it to completion (`GET`). The pass sweeps the live web for the brand's COMPETITORS and
 * merges what it finds into §17 as `INFERRED_NEEDS_VALIDATION` — never overwriting a field a human
 * already confirmed. Re-runnable; cost-capped server-side. On completion it fires `onCompleted` so
 * the host can refresh the guideline editor.
 *
 * The copy below promises competitors and nothing else, which is now the literal truth rather than
 * a hedge: ENG-241 deleted the fields for audience, positioning, category conventions and platform
 * mix, and the engine was narrowed to stop producing them (2026-08-10). There is no longer a gap
 * between what the sweep researches and what the operator can see.
 */

interface ResearchRun {
  id: string
  status: 'running' | 'completed' | 'failed'
  sources?: Array<{ url: string; title: string }> | null
  cost_usd?: number | null
  error?: string | null
  completed_at?: string | null
  /**
   * Server-computed: a 'running' row older than the abandonment TTL. The background work died
   * without writing a terminal status, so the run will never finish. Treat it as not-running —
   * otherwise the poll spins forever and the button stays disabled, locking staff out of the
   * retry the server would happily accept.
   */
  stale?: boolean
}

const POLL_MS = 5000

/**
 * Server error codes → what a human should do about them. The route stores machine codes so the
 * ledger stays greppable; rendering one raw ("Last run failed: merge_superseded") tells staff
 * nothing. Unknown codes fall through to the raw string rather than being swallowed.
 */
const RESEARCH_ERROR_TEXT: Record<string, string> = {
  merge_superseded:
    'the guideline was edited while the sweep ran, so the findings were not applied. Re-run to pick up where it left off.',
  lock_contention: 'another research run was already in progress.',
  no_guideline: 'this client has no editorial guideline to merge into yet.',
}

function researchErrorText(code: string | null | undefined): string {
  if (!code) return ''
  return RESEARCH_ERROR_TEXT[code] ?? code
}

export interface BrandResearchPanelProps {
  workspaceId: string
  /** Fired once when a run transitions to completed, so the host can refetch the guideline. */
  onCompleted?: () => void
}

export function BrandResearchPanel({ workspaceId, onCompleted }: BrandResearchPanelProps) {
  const [run, setRun] = useState<ResearchRun | null>(null)
  const [starting, setStarting] = useState(false)
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const lastStatusRef = useRef<string | null>(null)

  const clearPoll = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current)
      pollRef.current = null
    }
  }, [])

  const fetchRun = useCallback(async () => {
    try {
      const res = await fetch(`/api/clients/${workspaceId}/brand-research`)
      if (!res.ok) return
      const data = (await res.json()) as { run: ResearchRun | null }
      const next = data.run
      setRun(next)
      // Fire onCompleted exactly once on the running → completed transition.
      if (next && next.status === 'completed' && lastStatusRef.current === 'running') {
        // Deliberately does NOT assert that competitors were flagged. Since ENG-241 the merge has
        // one field left and two ways to decline it (nothing found, or §17 already confirmed by a
        // human), so a completed sweep that changed nothing is an ordinary outcome — and the run
        // row carries no column that would let this toast tell the two apart. Copy that is true
        // either way beats copy that sends staff looking for a §17 edit that was never made.
        toast.success(
          `Research complete — ${next.sources?.length ?? 0} source${
            (next.sources?.length ?? 0) === 1 ? '' : 's'
          }. Check §17 for anything newly flagged for review.`,
        )
        onCompleted?.()
      }
      if (next && next.status === 'failed' && lastStatusRef.current === 'running') {
        toast.error(`Research failed: ${researchErrorText(next.error) || 'unknown error'}`)
      }
      lastStatusRef.current = next?.status ?? null
      if (next?.status === 'running' && !next.stale) {
        // Ensure the poll is running — this is what makes a reload mid-run (closed-tab safe)
        // actually resume: the mount fetch below sees 'running' and starts the interval here,
        // rather than leaving a stuck "Researching…" that never updates.
        //
        // `!next.stale` is what keeps that resume from becoming a permanent spin: a run whose
        // background work died is 'running' in the ledger forever, and polling it every 5s would
        // never terminate.
        if (!pollRef.current) pollRef.current = setInterval(fetchRun, POLL_MS)
      } else {
        clearPoll()
      }
    } catch {
      /* transient — the next tick retries */
    }
    // fetchRun references itself in the setInterval above; it is a stable useCallback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, onCompleted, clearPoll])

  // Surface any prior run on mount, and resume polling if one is still running (closed-tab safe).
  useEffect(() => {
    fetchRun()
    return clearPoll
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId])

  const startPolling = useCallback(() => {
    clearPoll()
    pollRef.current = setInterval(fetchRun, POLL_MS)
  }, [clearPoll, fetchRun])

  const handleRun = useCallback(async () => {
    setStarting(true)
    try {
      const res = await fetch(`/api/clients/${workspaceId}/brand-research`, { method: 'POST' })
      if (res.status === 409) {
        toast.info('A research run is already in progress.')
        lastStatusRef.current = 'running'
        startPolling()
        return
      }
      if (res.status === 400) {
        const body = await res.json().catch(() => ({}))
        toast.error(body.detail || 'Generate the guideline before running research.')
        return
      }
      if (!res.ok) {
        toast.error('Failed to start research.')
        return
      }
      lastStatusRef.current = 'running'
      setRun({ id: 'pending', status: 'running' })
      toast.success('Deep research started — this runs in the background.')
      startPolling()
    } finally {
      setStarting(false)
    }
  }, [workspaceId, startPolling])

  // A stale run is over, whatever the ledger says — never let one disable the retry.
  const isRunning = run?.status === 'running' && !run.stale

  return (
    <div className="space-y-3 rounded-lg border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Telescope className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <h4 className="font-display text-sm font-semibold text-foreground">Deep research</h4>
          </div>
          {/*
            ENG-404 U10 — this copy names BOTH passes on purpose. The sweep gained a second job (the
            client's own company facts, into §20) and said nothing about it, so an operator pressing
            this had no way to know where the facts in their guideline had come from. A button that
            does more than its label is how a feature becomes folklore.
          */}
          <p className="font-sans text-xs text-muted-foreground">
            Sweep the live web for this brand&apos;s competitors <span className="font-medium">and
            for facts about this company</span>. Findings seed §17 and §20 marked{' '}
            <span className="font-medium">needs validation</span> — nothing you&apos;ve confirmed is
            overwritten, and the agent keeps using the approved guideline until you review and
            re-approve.
          </p>
        </div>
        <Button onClick={handleRun} disabled={starting || isRunning} className="gap-2 shrink-0">
          {starting || isRunning ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Telescope className="h-4 w-4" aria-hidden="true" />
          )}
          {isRunning ? 'Researching…' : 'Run deep research'}
        </Button>
      </div>

      {run && run.status === 'completed' && (
        <div className="flex items-center gap-2 text-xs text-emerald-700">
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
          Last run found {run.sources?.length ?? 0} source
          {(run.sources?.length ?? 0) === 1 ? '' : 's'}. Review the flagged §17 competitors.
        </div>
      )}
      {run && run.status === 'failed' && (
        <div className="flex items-center gap-2 text-xs text-amber-700">
          <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
          Last run failed{run.error ? `: ${researchErrorText(run.error)}` : '. You can retry.'}
        </div>
      )}
      {run && run.status === 'running' && run.stale && (
        <div className="flex items-center gap-2 text-xs text-amber-700">
          <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
          The last run stopped without finishing. You can retry.
        </div>
      )}
    </div>
  )
}
