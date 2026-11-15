'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Loader2, Telescope, CheckCircle2, AlertCircle, MinusCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * ENG-421 U11 (R17, R17a; KD5) — the Refresh: ONE control, on both surfaces.
 *
 * Successor to `BrandResearchPanel`. It kicks `POST /api/clients/[id]/brand-research` and polls it
 * to completion, exactly as before — what changed is what one press now means, and therefore what
 * the copy has to say.
 *
 * ─── Three legs, one button ───
 *
 *   1. rebuild the rulebook from the voice as it stands today (the lens re-read)
 *   2. sweep the web for this brand's competitors AND how those competitors publish
 *   3. sweep for facts about this company, including its recent news and press
 *
 * They are one control because they are one intention — "bring this client's rules up to date" —
 * and because splitting them would let an operator run leg 2 without leg 1, which silently
 * destroys the findings (a rebuild carries forward only CONFIRMED research). The server enforces
 * the order; this control's job is not to imply there is a choice.
 *
 * KD5: this is the ONLY thing that runs deep research. An ordinary lens save rebuilds from stored
 * inputs and spends nothing on search.
 *
 * ─── An idle tile and a broken one must not look the same (R17) ───
 *
 * A run that completed and changed nothing now carries a `decline_reason`, and this renders it.
 * Before, "there is nothing new out there" and "this has been failing for a month" were the same
 * green tick.
 */

interface ResearchRun {
  id: string
  status: 'running' | 'completed' | 'failed'
  sources?: Array<{ url: string; title: string }> | null
  cost_usd?: number | null
  error?: string | null
  /** ENG-421 U11 (R17) — why a COMPLETED run changed nothing. Null when it wrote something. */
  decline_reason?: string | null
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
    'the rules were edited while the sweep ran, so the findings were not applied. Refresh again to pick up where it left off.',
  lock_contention: 'another refresh was already in progress.',
  no_guideline: 'this client has no rules to merge into yet.',
  no_master_lens: 'this client has no voice guide to build rules from yet.',
}

function researchErrorText(code: string | null | undefined): string {
  if (!code) return ''
  return RESEARCH_ERROR_TEXT[code] ?? code
}

/**
 * WHY a completed refresh changed nothing (R17).
 *
 * Each of these is a different thing to do next, which is the entire reason the reason is stored:
 * "already confirmed" means stop pressing the button, "nothing new" means try again next month,
 * "cost capped" means the sweep was cut short and a re-press may find more.
 */
const DECLINE_TEXT: Record<string, string> = {
  no_new_findings: 'The sweep found nothing new to add.',
  already_confirmed:
    'Everything it found is already confirmed by hand, so nothing was changed. That is the normal state once you have reviewed this section.',
  cost_capped: 'The sweep hit its spend cap before finishing. Refresh again to continue it.',
  no_sources: 'No usable sources came back this time. Nothing was changed.',
}

function declineText(code: string | null | undefined): string | null {
  if (!code) return null
  return DECLINE_TEXT[code] ?? `Nothing changed (${code}).`
}

export interface GuidelineRefreshControlProps {
  workspaceId: string
  /** Fired once when a run transitions to completed, so the host can refetch the rules. */
  onCompleted?: () => void
}

export function GuidelineRefreshControl({ workspaceId, onCompleted }: GuidelineRefreshControlProps) {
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
      const start = (runOnA47: boolean) => fetch(`/api/clients/${workspaceId}/brand-research`, {
        method: 'POST',
        ...(runOnA47 ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ runOnA47: true }) } : {}),
      })
      let res = await start(false)
      // ENG-1144 — the client is out of usage: staff decide whether A47 pays for this re-run.
      if (res.status === 402) {
        const refusal = await res.json().catch(() => ({}))
        // ENG-2107: a customer's own brand is never run on A47, so there is nothing to confirm.
        if (refusal.canRunOnA47 === false) {
          toast.error(typeof refusal.detail === 'string' ? refusal.detail : 'This customer’s weekly usage is used up.')
          return
        }
        const question = typeof refusal.detail === 'string' ? refusal.detail : 'The client’s weekly usage is used up — run anyway on A47?'
        if (!window.confirm(question)) return
        res = await start(true)
      }
      if (res.status === 409) {
        toast.info('A refresh is already in progress.')
        lastStatusRef.current = 'running'
        startPolling()
        return
      }
      if (res.status === 400) {
        const body = await res.json().catch(() => ({}))
        toast.error(body.detail || 'Build this client’s voice guide first.')
        return
      }
      if (!res.ok) {
        toast.error('Failed to start the refresh.')
        return
      }
      lastStatusRef.current = 'running'
      setRun({ id: 'pending', status: 'running' })
      toast.success('Refreshing — this runs in the background, so you can close the tab.')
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
            <h4 className="text-sm font-semibold text-foreground">Refresh these rules</h4>
          </div>
          {/*
            The copy names EVERY leg on purpose, and the list has grown twice for the same reason:
            ENG-404 added the company-facts pass silently, and an operator pressing this had no way
            to know where the facts in their rules had come from. A button that does more than its
            label is how a feature becomes folklore.
          */}
          <p className="font-sans text-xs text-muted-foreground">
            Rebuilds the rules from the client&apos;s current voice, then sweeps the live web for{' '}
            <span className="font-medium">who they compete with and how those outlets publish</span>,
            and for <span className="font-medium">facts and recent news about this company</span>.
            Findings arrive marked <span className="font-medium">needs validation</span> — nothing
            you have confirmed is overwritten. This is the only thing that spends money on research;
            editing the voice never does.
          </p>
        </div>
        <Button onClick={handleRun} disabled={starting || isRunning} className="gap-2 shrink-0">
          {starting || isRunning ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Telescope className="h-4 w-4" aria-hidden="true" />
          )}
          {isRunning ? 'Refreshing…' : 'Refresh'}
        </Button>
      </div>

      {run && run.status === 'completed' && declineText(run.decline_reason) && (
        // R17: a completed run that changed nothing is NOT a green tick. It says so, and says why,
        // so an operator pressing Refresh twice can tell an idle tile from a broken one.
        <div className="flex items-start gap-2 text-xs text-muted-foreground">
          <MinusCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{declineText(run.decline_reason)}</span>
        </div>
      )}
      {run && run.status === 'completed' && !declineText(run.decline_reason) && (
        <div className="flex items-center gap-2 text-xs text-success">
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
          Last refresh read {run.sources?.length ?? 0} source
          {(run.sources?.length ?? 0) === 1 ? '' : 's'}. Review what it flagged for validation.
        </div>
      )}
      {run && run.status === 'failed' && (
        <div className="flex items-center gap-2 text-xs text-warning">
          <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
          Last refresh failed{run.error ? `: ${researchErrorText(run.error)}` : '. You can retry.'}
        </div>
      )}
      {run && run.status === 'running' && run.stale && (
        <div className="flex items-center gap-2 text-xs text-warning">
          <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
          The last refresh stopped without finishing. You can retry.
        </div>
      )}
    </div>
  )
}
