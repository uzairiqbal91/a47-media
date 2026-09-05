'use client'

import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Check, Loader2, Pencil, RefreshCw, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { LensReviewRunRow, LensReviewFindingRow } from '@/lib/clients/lens-review-reader'
import type { FindingOutcome } from '@/lib/clients/lens-review-decisions'
import type { LensReviewCategory, LensReviewSource } from '@/lib/clients/lens-review-engine'

/**
 * ENG-404 U13 (R22, R23, R24, R25; KD13, KD14) — the review walk-through.
 *
 * ─── Card by card, not a list with a Save button (KD13) ───
 *
 * Each finding is a claim about a specific passage of the client's voice document, with the evidence
 * next to it. A list of twelve checkboxes gets bulk-accepted; one card at a time is what makes an
 * operator actually read the evidence before agreeing to overwrite their client's words.
 *
 * ─── A review runs out-of-band, so the card WATCHES rather than assumes ───
 *
 * POST answers 202 the moment the workflow service accepts the job; the run row is written inside
 * the workflow's first step. So a single reload after the 202 shows the PREVIOUS run, and a review
 * that finishes minutes later never appears at all. The card polls while a run is in flight and
 * while one has been accepted but not yet materialised, and says "Starting the review…" in between
 * rather than leaving the operator with no evidence their click did anything.
 *
 * ─── Advisory, and it must LOOK advisory (R24) ───
 *
 * Nothing here blocks promotion, and a failed review is rendered as a failed review — never as a
 * clean one. "No findings" and "the review did not run" are the same empty screen unless the UI
 * insists on the difference, and the second one is the case where an operator would wrongly conclude
 * their Lens had been checked.
 */

export interface LensReviewCardProps {
  workspaceId: string
  /** Fired after a successful apply so the page can refresh the lens it shows. */
  onApplied?: (versionNumber: number) => void
  /**
   * ENG-477 — whether a human has edited this lens, so a review is worth offering.
   *
   * Andre, from the Torchlight AI run-through: *"this lens review section should only appear if the
   * user has done any sort of edit on the lens itself. If they did not do any edit, then this lens
   * review section should not even be there."*
   *
   * The card used to be permanently mounted, and the chain queued a run automatically, so a review
   * greeted an operator who had touched nothing — and returned on every refresh, because the run
   * row persists. The automatic trigger is gone (see `onboarding-lens-chain.ts`), and this prop
   * decides whether the invitation is even shown.
   *
   * A card with **existing runs** still renders regardless: someone asked for that review, and its
   * findings must not vanish on reload. So the two reveal conditions are "you edited" and "a review
   * exists", never a version-number heuristic — a freshly generated lens and an edited one both sit
   * at whatever version the chain left, and guessing from that is how this bug came back.
   */
  revealed?: boolean
}

/**
 * Typed to the category union, not `Record<string, string>` (ENG-391).
 *
 * The call site falls back to the raw id, so a missing label degrades to `guideline_conflict` on an
 * operator's screen rather than crashing — which is exactly why it needs the compiler's help: a
 * silent degradation is the kind nobody reports. Keying on the union makes adding a category to
 * `LENS_REVIEW_CATEGORIES` without a human sentence here a BUILD failure. The fallback stays as the
 * runtime backstop for a row written by an older deploy.
 */
const CATEGORY_LABEL: Record<LensReviewCategory, string> = {
  self_contradiction: 'Contradicts itself',
  sample_disproves: 'Their own writing disagrees',
  interview_dropped: 'Something they said was lost',
  too_vague: 'Too vague to follow',
  guideline_conflict: 'Fights their editorial guideline',
}

const SOURCE_LABEL: Record<LensReviewSource, string> = {
  master_lens: 'Master Lens',
  sample_lens: 'From their published writing',
  qa_lens: 'From the interview summary',
  interview_answers: 'What they said in the interview',
  editorial_guideline: 'From their editorial guideline',
}

/**
 * How often to re-read while a review is in flight, and how long to keep watching for one that has
 * been accepted but whose row has not appeared yet.
 *
 * The POST answers 202 as soon as the workflow service ACCEPTS the job; the run row is inserted
 * inside the workflow's first step, which has not executed at that point. A single reload after the
 * 202 therefore fetches the PREVIOUS run — or "This Lens has not been reviewed yet" — and the
 * operator sees no evidence their click did anything.
 */
const POLL_MS = 4_000
const AWAIT_START_MS = 60_000

export function LensReviewCard({ workspaceId, onApplied, revealed = false }: LensReviewCardProps) {
  const [runs, setRuns] = useState<LensReviewRunRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [applyError, setApplyError] = useState<string | null>(null)
  /** Set on a successful start; cleared once a new run shows up, or when the window lapses. */
  const [awaitingStart, setAwaitingStart] = useState<{ priorRunId: string | null; until: number } | null>(
    null,
  )

  const load = useCallback(async () => {
    setError(null)
    try {
      const res = await fetch(`/api/clients/${workspaceId}/lens-review`)
      if (!res.ok) throw new Error(`Could not load reviews (${res.status})`)
      const body = (await res.json()) as { runs: LensReviewRunRow[] }
      setRuns(body.runs)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load reviews')
    }
  }, [workspaceId])

  useEffect(() => {
    void load()
  }, [load])

  const latest = runs?.[0] ?? null
  const isRunning = latest?.status === 'running'

  // Stop waiting once a run newer than the one on screen at click time appears.
  useEffect(() => {
    if (!awaitingStart) return
    if (latest && latest.id !== awaitingStart.priorRunId) setAwaitingStart(null)
  }, [awaitingStart, latest])

  // Poll while a review is running, and while one has been accepted but not yet materialised.
  // Without this a review that completes two minutes later stays as "Reading the Lens" until the
  // operator happens to reload the page.
  useEffect(() => {
    const waiting = awaitingStart !== null
    if (!isRunning && !waiting) return
    const id = setInterval(() => {
      if (awaitingStart && Date.now() > awaitingStart.until) {
        setAwaitingStart(null)
        return
      }
      void load()
    }, POLL_MS)
    return () => clearInterval(id)
  }, [isRunning, awaitingStart, load])

  const startReview = async () => {
    setBusy(true)
    setApplyError(null)
    const priorRunId = latest?.id ?? null
    try {
      const res = await fetch(`/api/clients/${workspaceId}/lens-review`, { method: 'POST' })
      const body = (await res.json().catch(() => ({}))) as { detail?: string }
      if (!res.ok) {
        setApplyError(body.detail ?? 'Could not start the review.')
        return
      }
      // 202 means accepted, not started. Watch for the run row instead of reloading once and
      // showing the previous review as though it were the new one.
      setAwaitingStart({ priorRunId, until: Date.now() + AWAIT_START_MS })
      await load()
    } finally {
      setBusy(false)
    }
  }

  if (error) {
    return (
      <section className="rounded-md border border-destructive/20 bg-destructive/5 p-4">
        <p className="font-sans text-sm text-destructive">{error}</p>
        <Button variant="outline" size="sm" className="mt-3" onClick={() => void load()}>
          Try again
        </Button>
      </section>
    )
  }

  if (!runs) {
    // Nothing at all while the first read is in flight when the card is not revealed — a spinner
    // for a section that is about to decide it should not exist is worse than a beat of nothing.
    if (!revealed) return null
    return (
      <section className="rounded-md border border-border p-4">
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden="true" />
        <span className="sr-only">Loading lens reviews</span>
      </section>
    )
  }

  /**
   * ENG-477 — an unedited, never-reviewed lens shows NO review section.
   *
   * Both conditions matter. `revealed` covers "you just edited it, here is the offer"; a non-empty
   * `runs` covers "you asked for a review earlier, and its findings must survive a reload". Hiding
   * on the second would delete evidence an operator is mid-way through acting on.
   */
  if (!revealed && runs.length === 0) return null

  return (
    <section className="rounded-md border border-border">
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div>
          <h3 className="font-sans text-sm font-medium text-foreground">Lens review</h3>
          <p className="mt-0.5 font-sans text-xs text-muted-foreground">
            An AI reads this client&rsquo;s Master Lens and flags where it would send a writer wrong.
            Suggestions only &mdash; nothing changes until you accept it.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void startReview()}
          disabled={busy || isRunning || awaitingStart !== null}
        >
          {busy || isRunning || awaitingStart !== null ? (
            <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw className="mr-2 h-3.5 w-3.5" aria-hidden="true" />
          )}
          Review now
        </Button>
      </header>

      {applyError ? (
        <p className="border-b border-border bg-destructive/5 px-4 py-2 font-sans text-xs text-destructive">
          {applyError}
        </p>
      ) : null}

      {awaitingStart && (!latest || latest.id === awaitingStart.priorRunId) ? (
        <p className="flex items-center gap-2 px-4 py-6 font-sans text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Starting the review&hellip;
        </p>
      ) : !latest ? (
        <p className="px-4 py-6 font-sans text-sm text-muted-foreground">
          This Lens has not been reviewed yet.
        </p>
      ) : (
        <RunView
          workspaceId={workspaceId}
          run={latest}
          onChanged={load}
          onApplied={onApplied}
          onApplyError={setApplyError}
        />
      )}
    </section>
  )
}

function RunView({
  workspaceId,
  run,
  onChanged,
  onApplied,
  onApplyError,
}: {
  workspaceId: string
  run: LensReviewRunRow
  onChanged: () => Promise<void>
  onApplied?: (versionNumber: number) => void
  onApplyError: (msg: string | null) => void
}) {
  const [finishing, setFinishing] = useState(false)

  if (run.status === 'running') {
    /**
     * ENG-477 — the wait is minutes, and the screen has to say so and keep proving it.
     *
     * Andre, fifth run-through: *"it takes a very long time for the review questionnaire to come
     * out at all... Even after five minutes, there are no questions."* The copy said "a couple of
     * minutes", so by minute three an operator reasonably concludes it has died — in front of a
     * client — and starts reloading.
     *
     * The honest number comes from the engine's own budget: `LENS_REVIEW_TIMEOUT_MS` is 280s with
     * one retry, and it reads five documents on Opus 5. "A few minutes" is the truth; the running
     * clock is what turns a silent wait into visible progress, and it is real elapsed time rather
     * than a bar that fills on a guess.
     */
    return (
      <div className="px-4 py-6">
        <p className="flex items-center gap-2 font-sans text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          Reading the Lens against their samples, interview and rules.
          <RunningFor since={run.startedAt} />
        </p>
        <p className="mt-1.5 font-sans text-xs text-muted-foreground">
          This takes a few minutes &mdash; it reads five documents end to end. It carries on if you
          close the tab, and this card picks it up when it lands.
        </p>
      </div>
    )
  }

  if (run.status === 'failed') {
    // Deliberately NOT the same screen as "no findings". A failed review that renders as a clean one
    // tells an operator their Lens was checked when it was not.
    return (
      <div className="px-4 py-5">
        <p className="flex items-center gap-2 font-sans text-sm font-medium text-destructive">
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          This review did not finish, so the Lens has not been checked.
        </p>
        <p className="mt-1 font-sans text-xs text-muted-foreground">
          Nothing is wrong with the Lens itself &mdash; you can still promote and publish as normal.
          {run.failureReason ? ` Reason: ${run.failureReason}` : ''}
        </p>
      </div>
    )
  }

  const undecided = run.findings.filter((f) => !f.outcome).length
  const accepted = run.findings.filter(
    (f) => f.outcome === 'accepted' || f.outcome === 'accepted_edited',
  ).length

  if (run.findings.length === 0) {
    return (
      <p className="px-4 py-6 font-sans text-sm text-foreground">
        <Check className="mr-2 inline h-4 w-4 text-emerald-600" aria-hidden="true" />
        The review found nothing to flag.
      </p>
    )
  }

  const finish = async () => {
    setFinishing(true)
    onApplyError(null)
    try {
      const res = await fetch(`/api/clients/${workspaceId}/lens-review/${run.id}/apply`, {
        method: 'POST',
      })
      const body = (await res.json().catch(() => ({}))) as {
        detail?: string
        version_number?: number
      }
      if (!res.ok) {
        onApplyError(body.detail ?? 'Could not apply the review.')
        return
      }
      if (body.version_number && onApplied) onApplied(body.version_number)
      await onChanged()
    } finally {
      setFinishing(false)
    }
  }

  return (
    <div>
      <p className="border-b border-border px-4 py-2 font-sans text-xs text-muted-foreground">
        {run.findings.length} finding{run.findings.length === 1 ? '' : 's'}
        {run.walkthroughFinishedAt
          ? ' · finished'
          : ` · ${undecided} still to decide`}
      </p>

      <ul className="divide-y divide-border">
        {run.findings.map((f) => (
          <li key={f.id}>
            <FindingCard
              workspaceId={workspaceId}
              runId={run.id}
              finding={f}
              locked={Boolean(run.walkthroughFinishedAt)}
              onChanged={onChanged}
              onError={onApplyError}
            />
          </li>
        ))}
      </ul>

      {run.walkthroughFinishedAt ? (
        <p className="border-t border-border px-4 py-3 font-sans text-xs text-muted-foreground">
          Finished. {accepted > 0
            ? 'The accepted changes were saved as a new Lens version.'
            : 'Nothing was changed.'}
        </p>
      ) : (
        <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-3">
          <p className="font-sans text-xs text-muted-foreground">
            {accepted > 0
              // FINDINGS, not changes. One accepted finding now rewrites every passage it
              // nominates (ENG-469), so "3 changes" understated an edit that touched five passages.
              ? `Finishing applies ${accepted} accepted finding${accepted === 1 ? '' : 's'} as a new Lens version.`
              : 'Nothing is accepted, so finishing will not change the Lens.'}
          </p>
          <Button size="sm" onClick={() => void finish()} disabled={finishing || undecided > 0}>
            {finishing ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
            Finish review
          </Button>
        </div>
      )}
    </div>
  )
}

function FindingCard({
  workspaceId,
  runId,
  finding,
  locked,
  onChanged,
  onError,
}: {
  workspaceId: string
  runId: string
  finding: LensReviewFindingRow
  locked: boolean
  onChanged: () => Promise<void>
  onError: (msg: string | null) => void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(finding.editedRewrite ?? finding.proposedRewrite ?? '')
  const [saving, setSaving] = useState(false)

  const decide = async (outcome: FindingOutcome, editedRewrite?: string) => {
    setSaving(true)
    onError(null)
    try {
      const res = await fetch(
        `/api/clients/${workspaceId}/lens-review/${runId}/findings/${finding.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ outcome, editedRewrite }),
        },
      )
      const body = (await res.json().catch(() => ({}))) as { detail?: string }
      if (!res.ok) {
        onError(body.detail ?? 'Could not save that decision.')
        return
      }
      setEditing(false)
      await onChanged()
    } finally {
      setSaving(false)
    }
  }

  const decided = finding.outcome

  return (
    <div className="px-4 py-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <span className="inline-flex rounded-sm border border-border bg-muted px-2 py-0.5 font-sans text-xs text-muted-foreground">
            {CATEGORY_LABEL[finding.category] ?? finding.category}
          </span>
          <p className="mt-2 font-sans text-sm text-foreground">{finding.summary}</p>
        </div>
        {decided ? <OutcomeBadge outcome={decided} /> : null}
      </div>

      {finding.evidence.length > 0 ? (
        <dl className="mt-3 space-y-2">
          {finding.evidence.map((ev, i) => (
            <div key={i} className="rounded-sm border border-border bg-muted/40 px-3 py-2">
              <dt className="font-sans text-[11px] uppercase tracking-wide text-muted-foreground">
                {SOURCE_LABEL[ev.source] ?? ev.source}
                {i === 0 && finding.proposedRewrite ? ' · this is the passage that changes' : ''}
                {/* ENG-469 — a secondary passage this card ALSO rewrites. Said on the evidence
                    itself rather than only in the replacement box below, because the operator's
                    question while reading a quote is "does accepting change this one?" — and for
                    four of six findings on Daman the honest answer used to be "no", silently.

                    Gated on `finding.proposedRewrite` because `rewritesToApply` returns before it
                    reads these: an ADVISORY card applies nothing at all, whatever its secondary
                    passages carry. Ungated, such a card promised "this one changes too" beside the
                    very words "No replacement suggested" — this PR's own defect, inverted. */}
                {i > 0 && ev.rewrite && finding.proposedRewrite ? ' · this one changes too' : ''}
                {/* And the converse, which is the actual defect: a Lens passage the finding named
                    that accepting will NOT touch. Never left implicit again. */}
                {i > 0 && !ev.rewrite && ev.source === 'master_lens' && finding.proposedRewrite
                  ? ' · stays as it is'
                  : ''}
              </dt>
              <dd className="mt-1 font-serif text-sm text-foreground">&ldquo;{ev.quote}&rdquo;</dd>
              {i > 0 && ev.rewrite && finding.proposedRewrite ? (
                <dd className="mt-2 border-t border-border pt-2 font-serif text-sm text-emerald-700">
                  &rarr; &ldquo;{ev.rewrite}&rdquo;
                </dd>
              ) : null}
            </div>
          ))}
        </dl>
      ) : null}

      {finding.proposedRewrite ? (
        <div className="mt-3 rounded-sm border border-emerald-200 bg-emerald-50/60 px-3 py-2">
          <p className="font-sans text-[11px] uppercase tracking-wide text-emerald-800">
            Suggested replacement
          </p>
          <p className="mt-1 font-serif text-sm text-foreground">
            {finding.outcome === 'accepted_edited' && finding.editedRewrite
              ? finding.editedRewrite
              : finding.proposedRewrite}
          </p>
        </div>
      ) : (
        <p className="mt-3 font-sans text-xs text-muted-foreground">
          No replacement suggested &mdash; this one needs a human decision.
        </p>
      )}

      {editing ? (
        <div className="mt-3">
          <label className="font-sans text-xs text-muted-foreground" htmlFor={`edit-${finding.id}`}>
            Your wording (this is what the Lens will say)
          </label>
          <textarea
            id={`edit-${finding.id}`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={3}
            className="mt-1 w-full rounded-sm border border-border bg-background px-3 py-2 font-serif text-sm"
          />
          <div className="mt-2 flex gap-2">
            <Button
              size="sm"
              disabled={saving || draft.trim() === ''}
              onClick={() => void decide('accepted_edited', draft)}
            >
              Save my wording
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : locked ? null : (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            variant={decided === 'accepted' ? 'default' : 'outline'}
            size="sm"
            disabled={saving || !finding.proposedRewrite}
            onClick={() => void decide('accepted')}
          >
            <Check className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Accept
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={saving}
            onClick={() => {
              setDraft(finding.editedRewrite ?? finding.proposedRewrite ?? '')
              setEditing(true)
            }}
          >
            <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Edit wording
          </Button>
          <Button
            variant={decided === 'rejected' ? 'secondary' : 'ghost'}
            size="sm"
            disabled={saving}
            onClick={() => void decide('rejected')}
          >
            <X className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Reject
          </Button>
        </div>
      )}
    </div>
  )
}

function OutcomeBadge({ outcome }: { outcome: 'accepted' | 'accepted_edited' | 'rejected' }) {
  if (outcome === 'rejected') {
    return (
      <span className="shrink-0 rounded-sm border border-border bg-muted px-2 py-0.5 font-sans text-xs text-muted-foreground">
        Rejected
      </span>
    )
  }
  return (
    <span className="shrink-0 rounded-sm border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-sans text-xs text-emerald-800">
      {outcome === 'accepted_edited' ? 'Accepted, your wording' : 'Accepted'}
    </span>
  )
}

/**
 * How long the review has been going, counted from the run's own `started_at`.
 *
 * Server-anchored rather than counted from when this component mounted: an operator who reloads, or
 * who comes back to the tab, must see the real elapsed time and not a clock that restarts and
 * suggests the review did too.
 */
function RunningFor({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(id)
  }, [])

  const started = Date.parse(since)
  // An unparseable timestamp renders nothing at all. A "0:00" that never moves would read as a
  // stopped review, which is the opposite of what this exists to show.
  if (!Number.isFinite(started)) return null

  const seconds = Math.max(0, Math.floor((now - started) / 1000))
  const label = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

  return (
    <span className="tabular-nums" data-testid="lens-review-elapsed">
      {label}
    </span>
  )
}
