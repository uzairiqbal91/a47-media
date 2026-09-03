'use client'

import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Clock, Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type {
  StandingWriterInputs,
  StandingWriterInput,
  MissingRecordReason,
} from '@/lib/agent/standing-writer-inputs'

/**
 * ENG-404 U7 (R9, R10, R11) — what the writer is reading for this client, and what is not live.
 *
 * ─── The one question this answers ───
 *
 * "Did my edit reach the writer?" Operators could not answer it, and frequently the answer was no:
 * an instrumented trace found zero guideline fields in any generation prompt, and guideline edits
 * after approval reached no model until re-approved. The change did nothing, and nothing said so.
 *
 * ─── Why `not_live` gets its own visual treatment ───
 *
 * The house style for "saved but not yet in force" is the muted amber caution row, and this panel
 * deliberately does NOT reuse it for `not_live`. Amber is what an operator has learned to skim past.
 * `not_live` means the edit they just made is doing nothing at all — from their chair that is a
 * failure, not a caution — so it renders in the destructive palette with an icon, a state reserved
 * for it. `awaiting_first_use` keeps the amber, because there nothing is wrong: the writer will read
 * it on the next piece. Rendering those two the same would cry wolf on the normal case and teach
 * people to ignore the loud one.
 */

export interface WriterInputsPanelProps {
  workspaceId: string
  /** Omit for the workspace view; pass a run id for the per-piece view (R10). */
  runId?: string
}

type PieceResponse =
  | { recorded: true; record: { recordedAt: string; surface: string; entries: StandingWriterInput[] } }
  | { recorded: false; reason: MissingRecordReason }

/**
 * One sentence per reason, and `unknown` gets its own rather than borrowing `pre_recorder`'s.
 *
 * The default used to be `pre_recorder` — "generated before we started recording" — which is a
 * claim about WHEN the feature shipped. Saying that about a piece generated yesterday, or about one
 * whose reason simply could not be established, is the confident blank this panel exists to end.
 */
const NOT_RECORDED_COPY: Record<MissingRecordReason, string> = {
  pre_recorder: 'Not recorded — this piece was generated before we started recording inputs.',
  recording_failed:
    'The recording failed for this piece, so we cannot show what fed it. The piece itself is unaffected.',
  unknown: 'Not recorded, and we cannot tell why. Nothing is wrong with the piece itself.',
}

function StateBadge({ input }: { input: StandingWriterInput }) {
  if (input.state === 'not_live') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-sm border border-destructive/20 bg-destructive/5 px-2 py-0.5 font-sans text-xs font-medium text-destructive">
        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
        Not live
      </span>
    )
  }
  if (input.state === 'held_for_review') {
    // ENG-481 round 2 — amber, like `awaiting_first_use`: a draft waiting for its review is the
    // designed state after every live voice edit, not a failure. Red here would cry wolf daily.
    return (
      <span className="inline-flex items-center gap-1.5 rounded-sm border border-amber-200 bg-amber-50 px-2 py-0.5 font-sans text-xs text-amber-700">
        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
        Held for review
      </span>
    )
  }
  if (input.state === 'awaiting_first_use') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-sm border border-amber-200 bg-amber-50 px-2 py-0.5 font-sans text-xs text-amber-700">
        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
        Not used yet
      </span>
    )
  }
  if (input.state === 'rebuilding') {
    // ENG-421 U3 / KTD10. Blue, not amber and not red: nothing is wrong and nothing is stuck — the
    // writer is reading a real rulebook, just not yet the one the operator's newest voice edit
    // will produce. Reusing `not_live`'s red would teach operators that red means "wait a minute".
    return (
      <span className="inline-flex items-center gap-1.5 rounded-sm border border-sky-200 bg-sky-50 px-2 py-0.5 font-sans text-xs text-sky-700">
        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
        Rebuilding
      </span>
    )
  }
  if (input.state === 'absent') {
    return (
      <span className="font-sans text-xs text-muted-foreground">Not set</span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1.5 font-sans text-xs text-muted-foreground">
      <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
      Live
    </span>
  )
}

function InputRow({ input }: { input: StandingWriterInput }) {
  const loud = input.state === 'not_live'
  return (
    <li
      className={[
        'flex flex-col gap-1.5 border-b border-border px-4 py-3 last:border-b-0',
        loud ? 'bg-destructive/5' : '',
      ].join(' ')}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-sans text-sm text-foreground">{input.label}</span>
        <StateBadge input={input} />
      </div>

      {input.stateReason && (
        <p
          className={[
            'font-sans text-xs',
            loud ? 'text-destructive' : 'text-amber-700',
          ].join(' ')}
        >
          {input.stateReason}
        </p>
      )}

      {input.present && (
        <p className="font-sans text-xs text-muted-foreground">
          {input.version != null && <>Version {input.version} · </>}
          {input.savedAt && <>Saved {new Date(input.savedAt).toLocaleString()} · </>}
          {/* Identity plus hash, never a link implying today's text is what fed a piece — the
              guideline row mutates in place, so its id alone is not a content anchor. */}
          {input.contentHash && <>Content {input.contentHash.slice(0, 8)}</>}
          {!input.savedAt && input.version == null && !input.contentHash && <>In use</>}
        </p>
      )}
    </li>
  )
}

export function WriterInputsPanel({ workspaceId, runId }: WriterInputsPanelProps) {
  const [standing, setStanding] = useState<StandingWriterInputs | null>(null)
  const [piece, setPiece] = useState<PieceResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const url = runId
        ? `/api/w/${workspaceId}/writer-inputs?runId=${encodeURIComponent(runId)}`
        : `/api/w/${workspaceId}/writer-inputs`
      const res = await fetch(url)
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.detail || data.error || 'Could not load writer inputs')
      if (runId) setPiece(data as PieceResponse)
      else setStanding(data as StandingWriterInputs)
    } catch (err) {
      // An assembly failure must not render as "this client has no inputs" — that is the opposite
      // of what happened, and it is exactly the kind of confident blank this panel exists to end.
      setError(err instanceof Error ? err.message : 'Could not load writer inputs')
    } finally {
      setLoading(false)
    }
  }, [workspaceId, runId])

  useEffect(() => {
    void load()
  }, [load])

  if (loading) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-border bg-card px-4 py-6">
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        <span className="font-sans text-sm text-muted-foreground">
          Reading what the writer uses…
        </span>
      </div>
    )
  }

  if (error) {
    return (
      <div className="rounded-lg border border-destructive/20 bg-destructive/5 px-4 py-3">
        <p className="font-sans text-sm text-destructive">{error}</p>
        <Button variant="outline" size="sm" onClick={() => void load()} className="mt-3 gap-1.5">
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Try again
        </Button>
      </div>
    )
  }

  // ── Per-piece view (R10 / AE9) ──
  if (runId) {
    if (!piece) return null
    if (!piece.recorded) {
      return (
        <div className="rounded-lg border border-border bg-muted/30 px-4 py-3">
          <p className="font-sans text-sm text-muted-foreground">
            {NOT_RECORDED_COPY[piece.reason] ?? NOT_RECORDED_COPY.unknown}
          </p>
        </div>
      )
    }
    return (
      <div className="overflow-hidden rounded-lg border border-border bg-card">
        <div className="border-b border-border px-4 py-3">
          <h3 className="font-display text-sm font-semibold text-foreground">
            What fed this piece
          </h3>
          <p className="font-sans text-xs text-muted-foreground">
            Recorded {new Date(piece.record.recordedAt).toLocaleString()} ·{' '}
            {piece.record.surface === 'chat_turn' ? 'from chat' : 'from the automated pipeline'}
          </p>
        </div>
        <ul>
          {piece.record.entries.map((e) => (
            <InputRow key={e.section} input={{ ...e, state: e.present ? 'live' : 'absent' }} />
          ))}
        </ul>
      </div>
    )
  }

  // ── Workspace view (R9, R11) ──
  if (!standing) return null

  return (
    <div className="space-y-3">
      {standing.hasNotLiveInput && (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/20 bg-destructive/5 px-4 py-3">
          <AlertTriangle
            className="mt-0.5 h-4 w-4 shrink-0 text-destructive"
            aria-hidden="true"
          />
          <p className="font-sans text-sm text-destructive">
            Something you saved is <span className="font-medium">not reaching the writer</span>.
            The rows marked &ldquo;Not live&rdquo; below are saved but unused.
          </p>
        </div>
      )}

      <div className="overflow-hidden rounded-lg border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div>
            <h3 className="font-display text-sm font-semibold text-foreground">
              What the writer reads
            </h3>
            <p className="font-sans text-xs text-muted-foreground">
              {standing.lastGeneration
                ? `Last piece recorded ${new Date(standing.lastGeneration.recordedAt).toLocaleString()}`
                : 'No generation has been recorded for this client yet.'}
            </p>
          </div>
          <Button variant="ghost" size="sm" onClick={() => void load()} className="gap-1.5">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </Button>
        </div>
        <ul>
          {standing.inputs.map((input) => (
            <InputRow key={input.section} input={input} />
          ))}
        </ul>
      </div>
    </div>
  )
}
