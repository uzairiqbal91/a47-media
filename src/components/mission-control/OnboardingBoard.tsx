'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Circle,
  HelpCircle,
  Loader2,
  MinusCircle,
  RefreshCw,
  UserRound,
} from 'lucide-react'

import { Button } from '@/components/ui/button'
import { RulesReviewNotice } from '@/components/clients/RulesReviewNotice'
import { useBoardRetry } from '@/components/mission-control/useBoardRetry'
import { useBoardSkip } from '@/components/mission-control/useBoardSkip'
import {
  BOARD_WORKING_TIMEOUT_MS,
  isSkippableRow,
  type BoardRow,
  type BoardRowState,
  type OnboardingBoard as BoardState,
} from '@/lib/clients/onboarding-board'
import type { RulesReviewState } from '@/lib/clients/rules-review-state'

/**
 * ENG-421 U6 (R6, R7, R8, R9, R30) — the build board.
 *
 * ─── What it is for ───
 *
 * After the intake, the operator is waiting on machines. This is that wait, made legible: one row
 * per step, each with a state it is honest about, updating without a manual refresh.
 *
 * ─── The rule the whole screen is built on ───
 *
 * A stuck spinner is never an end state (R8). Everything below follows from that:
 *
 *   - a `working` row carries the time it started, and this component flips it to a retryable
 *     failure past the timeout rather than waiting for the hourly reaper to notice;
 *   - a row we could not READ renders `unknown` with a refresh, never `queued` and never a
 *     spinner — "we could not check" is not "it has not started" (AE8);
 *   - a `needs_input` row gets NO retry button. Retrying an extraction that filled five of six
 *     sections produces the same five answers; what it needs is a person (AE9).
 *
 * ─── Resume (AE2) ───
 *
 * Every state comes from the server on mount. An operator who closes the tab mid-pipeline and
 * comes back a week later lands on the board exactly as they left it, and nothing re-fires: this
 * component starts no work, it only reports it.
 *
 * ─── Accessibility baseline (R30) ───
 *
 * Every state carries a TEXT label, never colour alone. The polling region is `aria-live="polite"`
 * so a change announces once rather than on every tick. Every control is a real button. Scope is
 * desktop-first and recorded as such — the self-serve flip inherits a baseline, not a retrofit.
 */

/** The `BrandSources` cadence. Polling matches every other long-run surface in this codebase. */
const POLL_MS = 8_000

const STATE_LABEL: Record<BoardRowState, string> = {
  done: 'Done',
  working: 'Working',
  waiting_on_you: 'Waiting on you',
  needs_input: 'Needs your input',
  queued: 'Not started',
  failed: 'Did not finish',
  unknown: 'Could not check',
  not_applicable: 'Not applicable',
}

const STATE_STYLE: Record<BoardRowState, string> = {
  done: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  working: 'border-sky-200 bg-sky-50 text-sky-800',
  waiting_on_you: 'border-amber-300 bg-amber-50 text-amber-900',
  needs_input: 'border-amber-300 bg-amber-50 text-amber-900',
  queued: 'border-border bg-muted/40 text-muted-foreground',
  failed: 'border-destructive/30 bg-destructive/5 text-destructive',
  unknown: 'border-border bg-muted/40 text-muted-foreground',
  not_applicable: 'border-border bg-muted/30 text-muted-foreground',
}

const STATE_ICON: Record<BoardRowState, typeof CheckCircle2> = {
  done: CheckCircle2,
  working: Loader2,
  waiting_on_you: UserRound,
  needs_input: AlertTriangle,
  queued: Circle,
  failed: AlertTriangle,
  unknown: HelpCircle,
  not_applicable: MinusCircle,
}

export interface OnboardingBoardProps {
  workspaceId: string
  workspaceName: string
  /** Server-rendered first paint, so the board is never blank while the first poll lands. */
  initial: BoardState & { rulesReview: RulesReviewState }
  /** Rendered under the transcript row — the one place a human is expected to act (R7). */
  transcriptSlot?: React.ReactNode
  /** Rendered under the sample-voice row once it exists: READ-ONLY (R9). */
  sampleLensSlot?: React.ReactNode
  /** Rendered under the interview-questions row once it is done: view + print (R10). */
  questionsSlot?: React.ReactNode
  /**
   * Rendered under the voice-guide row once it exists: the lens editor and its review (R12, R13).
   *
   * The editors live on the ROW rather than on a separate page because a workspace mid-onboarding
   * has no Brand Book to send the operator to — `/w/[id]` bounces a locked workspace back here.
   * Same components, two surfaces; U8's Book mounts the identical ones after go-live.
   */
  masterLensSlot?: React.ReactNode
  /** Rendered under the rules row: the guideline editor, the writing limits, the Refresh. */
  rulebookSlot?: React.ReactNode
  /** Rendered once every row is terminal — the receipt (R18). */
  receiptSlot?: React.ReactNode
  /**
   * Override the retry action. Tests pass a spy; production does not pass anything.
   *
   * It DEFAULTS to the real handler rather than to nothing. The previous shape made the button
   * conditional on a prop, and the one production mount omitted it — so every failed row was a dead
   * end, and since a failed row also keeps the board from completing, one failed step blocked
   * go-live permanently. A default no host can forget is the fix; a prop is only an override.
   */
  onRetry?: (rowId: BoardRow['id']) => void | Promise<void>
  /**
   * Override the skip action. Defaults to the real handler, for the reason spelled out above:
   * the one production mount forgot to pass `onRetry`, and a button that renders only when a host
   * remembers a prop is the same dead end this board keeps paying for.
   */
  onSkip?: (rowId: BoardRow['id'], skip: boolean) => void | Promise<void>
}

/**
 * Past its timeout, a `working` row is a dead worker (R8).
 *
 * Computed on read rather than stored, and computed HERE rather than on the server, so a board
 * left open past the timeout flips on its own tick instead of waiting for a poll to tell it
 * something the client already knew.
 */
export function withTimeouts(rows: BoardRow[], now: number): BoardRow[] {
  return rows.map((r) => {
    if (r.state !== 'working' || !r.startedAt) return r
    const startedAt = Date.parse(r.startedAt)
    if (Number.isNaN(startedAt) || now - startedAt < BOARD_WORKING_TIMEOUT_MS) return r
    return {
      ...r,
      state: 'failed' as const,
      detail: 'This stopped without finishing. Nothing is lost — you can start it again.',
      retryable: true,
      // Re-derived from the row id, not carried over: a `working` row is not skippable (there is
      // nothing to decide while a read is in flight), so copying the old value would hand every
      // timed-out source read a retry and no way past it — the same permanent block, reached
      // through the timeout instead of through a failure the server recorded.
      skippable: isSkippableRow(r.id),
    }
  })
}

export function OnboardingBoard({
  workspaceId,
  workspaceName,
  initial,
  transcriptSlot,
  sampleLensSlot,
  questionsSlot,
  masterLensSlot,
  rulebookSlot,
  receiptSlot,
  onRetry,
  onSkip,
}: OnboardingBoardProps) {
  const defaultRetry = useBoardRetry(workspaceId)
  const retry = onRetry ?? defaultRetry
  const defaultSkip = useBoardSkip(workspaceId)
  const skip = onSkip ?? defaultSkip
  const [board, setBoard] = useState<BoardState & { rulesReview: RulesReviewState }>(initial)
  const [refreshing, setRefreshing] = useState(false)
  /**
   * Advanced by the poll, and by a timer while anything is `working`.
   *
   * The timeout is a function of wall-clock, so a board with nothing to poll (the last row failed)
   * still has to re-render to cross the threshold — otherwise a row spins until the operator
   * happens to click something.
   */
  const [now, setNow] = useState(() => Date.now())
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/clients/${workspaceId}/onboarding/board`)
      if (!res.ok) return
      const next = (await res.json()) as BoardState & { rulesReview: RulesReviewState }
      setBoard(next)
      setNow(Date.now())
    } catch {
      // A dropped poll is not news. The next tick retries, and every row keeps the last state the
      // server actually reported rather than being blanked by a network hiccup.
    }
  }, [workspaceId])

  const rows = useMemo(() => withTimeouts(board.rows, now), [board.rows, now])
  // Recomputed from the TIMED-OUT rows, not from the server's flag: a board whose last working row
  // has just timed out is no longer in flight, and must stop polling.
  const anyInFlight = rows.some((r) => r.state === 'working' || r.state === 'queued')
  const complete = rows.every((r) => r.state === 'done' || r.state === 'not_applicable')

  useEffect(() => {
    if (!anyInFlight) {
      if (pollRef.current) {
        clearInterval(pollRef.current)
        pollRef.current = null
      }
      return
    }
    pollRef.current = setInterval(() => {
      setNow(Date.now())
      void refresh()
    }, POLL_MS)
    return () => {
      if (pollRef.current) clearInterval(pollRef.current)
      pollRef.current = null
    }
  }, [anyInFlight, refresh])

  const handleManualRefresh = useCallback(async () => {
    setRefreshing(true)
    try {
      await refresh()
    } finally {
      setRefreshing(false)
    }
  }, [refresh])

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold text-foreground">
            Building {workspaceName}
          </h1>
          <p className="font-sans text-sm text-muted-foreground">
            {complete
              ? 'Everything is ready. Check it over below.'
              : 'This runs on its own — you can close the tab and come back.'}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={handleManualRefresh}
          disabled={refreshing}
          className="gap-2"
        >
          <RefreshCw
            className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          Refresh
        </Button>
      </header>

      <RulesReviewNotice state={board.rulesReview} />

      <ol className="space-y-3" aria-live="polite" aria-label="Build progress">
        {rows.map((row) => (
          <li key={row.id}>
            <BoardRowCard
              row={row}
              onRetry={retry}
              onSkip={skip}
              onRefresh={handleManualRefresh}
              slot={slotFor(row, {
                transcriptSlot,
                sampleLensSlot,
                questionsSlot,
                masterLensSlot,
                rulebookSlot,
              })}
            />
          </li>
        ))}
      </ol>

      {complete && receiptSlot}
    </div>
  )
}

/**
 * Which row a slot belongs under.
 *
 * The editors appear only once their row has something to edit: a lens editor above a lens that
 * does not exist is a form that cannot be saved, and an operator who tries has learned nothing
 * except that the screen lies.
 */
function slotFor(
  row: BoardRow,
  slots: {
    transcriptSlot?: React.ReactNode
    sampleLensSlot?: React.ReactNode
    questionsSlot?: React.ReactNode
    masterLensSlot?: React.ReactNode
    rulebookSlot?: React.ReactNode
  },
): React.ReactNode {
  if (row.id === 'transcript') return slots.transcriptSlot
  if (row.id === 'sample_lens' && row.state === 'done') return slots.sampleLensSlot
  if (row.id === 'interview_questions' && row.state === 'done') return slots.questionsSlot
  if (row.id === 'master_lens' && row.state === 'done') return slots.masterLensSlot
  if (row.id === 'rulebook' && (row.state === 'done' || row.state === 'working')) {
    // `working` too: a rebuild in flight is exactly when an operator wants the Refresh control and
    // the re-confirm notice in front of them, not hidden until it finishes.
    return slots.rulebookSlot
  }
  return undefined
}

function BoardRowCard({
  row,
  onRetry,
  onSkip,
  onRefresh,
  slot,
}: {
  row: BoardRow
  onRetry?: (rowId: BoardRow['id']) => void | Promise<void>
  onSkip?: (rowId: BoardRow['id'], skip: boolean) => void | Promise<void>
  onRefresh: () => void
  slot?: React.ReactNode
}) {
  const Icon = STATE_ICON[row.state]
  return (
    <div
      data-testid={`board-row-${row.id}`}
      data-state={row.state}
      className={`rounded-lg border p-4 ${STATE_STYLE[row.state]}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <Icon
            className={`mt-0.5 h-4 w-4 shrink-0 ${row.state === 'working' ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <div className="space-y-0.5">
            <p className="font-sans text-sm font-semibold">{row.label}</p>
            <p className="font-sans text-xs opacity-80">{row.description}</p>
          </div>
        </div>
        {/* R30: the state is TEXT. Colour and icon are reinforcement, never the only signal. */}
        <span className="rounded-sm border border-current/20 px-2 py-0.5 font-sans text-xs font-medium">
          {STATE_LABEL[row.state]}
        </span>
      </div>

      {row.detail && <p className="mt-2.5 font-sans text-sm">{row.detail}</p>}

      <div className="mt-3 flex flex-wrap gap-2 empty:mt-0">
        {/*
          Keyed on `retryable`, not on `failed` (R30's keyboard-operable control, and the fix for a
          row that nothing was ever going to start): a `queued` source with no run behind it needs
          the same button, labelled for what it does.
        */}
        {row.retryable && onRetry && (
          <Button size="sm" variant="outline" onClick={() => void onRetry(row.id)}>
            {row.state === 'queued' ? 'Start it' : 'Try again'}
          </Button>
        )}
        {/*
          The second answer, and the one that decides whether this client can ever go live.

          "Try again" assumes the read can be made to work. When it cannot — a host that refuses
          every request — a row with only that button is a permanent block on the receipt, because
          `complete` needs every row terminal. This says "we will go on without it", and says the
          opposite on a row already skipped, so one wrong click is one click to undo.
        */}
        {row.skippable && onSkip && (
          <Button size="sm" variant="ghost" onClick={() => void onSkip(row.id, !row.skipped)}>
            {row.skipped ? 'Read it after all' : 'Skip it'}
          </Button>
        )}
        {/*
          `unknown` gets a REFRESH, not a retry (AE8). Retrying would start work that may already
          have finished; the row's problem is that we could not read it, not that it failed.
        */}
        {row.state === 'unknown' && (
          <Button size="sm" variant="outline" onClick={onRefresh}>
            Check again
          </Button>
        )}
      </div>

      {slot && <div className="mt-4 border-t border-current/10 pt-4">{slot}</div>}
    </div>
  )
}
