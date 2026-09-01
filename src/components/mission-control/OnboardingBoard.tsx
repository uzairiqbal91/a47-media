'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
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
import { CHAPTER_BODY_CLASS, ChapterHeader } from '@/components/mission-control/journey-chrome'
import { useBoardRetry } from '@/components/mission-control/useBoardRetry'
import { useBoardSkip } from '@/components/mission-control/useBoardSkip'
import {
  BOARD_WORKING_TIMEOUT_MS,
  isSkippableRow,
  type BoardRow,
  type BoardRowId,
  type BoardRowState,
  type OnboardingBoard as BoardState,
} from '@/lib/clients/onboarding-board'
import type { RulesReviewState } from '@/lib/clients/rules-review-state'
import type { OnboardingFinding } from '@/lib/clients/onboarding-findings'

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

/**
 * ENG-477 — the two brand sources, shown as ONE step called "Learning their look".
 *
 * Andre, from the Torchlight AI run-through: *"as long as the website or instagram link is there,
 * it should be running. If both are not present, then it should be marked as not applicable."*
 *
 * The problem was never the logic — each row is already correct on its own. It was that a client
 * with no Instagram saw a row saying "Not applicable" sitting next to a working one, which reads
 * as something being wrong rather than as a source they simply do not have.
 *
 * So this groups at the PRESENTATION layer and leaves the model alone. `website` and `instagram`
 * remain separate rows underneath, which is what keeps retry, skip and `skipped_brand_sources`
 * working per-source — a merged row id would have meant one Retry button that could not say which
 * of two reads to retry, and a migration for a column that keys on the old names.
 */
const LOOK_ROW_IDS: readonly BoardRowId[] = ['website', 'instagram']

/** One thing in the list: an ordinary row, or the two brand sources shown as one step. */
type BoardItem =
  | { kind: 'row'; row: BoardRow }
  | { kind: 'look'; rows: BoardRow[]; state: BoardRowState }

/** What the grouped step is called, and what it is for. */
const LOOK_LABEL = 'Learning their look'
const LOOK_DESCRIPTION =
  'Their website and Instagram, read for the visual style their audience already knows.'

/**
 * The combined state of the look step, and the rule is "either is enough".
 *
 * Order matters and is the whole point:
 *   any done            → done. One good source is a look; the other's absence is not a failure.
 *   all not_applicable  → not_applicable. No website AND no Instagram: nothing to read, honestly.
 *   any working/queued  → still going.
 *   otherwise           → the first row's state, so a genuine double failure still surfaces.
 */
function lookState(rows: BoardRow[]): BoardRowState {
  const look = rows.filter((r) => LOOK_ROW_IDS.includes(r.id))
  if (look.length === 0) return 'unknown'
  if (look.some((r) => r.state === 'done')) return 'done'
  if (look.every((r) => r.state === 'not_applicable')) return 'not_applicable'
  if (look.some((r) => r.state === 'working')) return 'working'
  if (look.some((r) => r.state === 'queued')) return 'queued'
  if (look.every((r) => r.state === 'unknown')) return 'unknown'
  return look.find((r) => r.state === 'failed')?.state ?? look[0].state
}

/**
 * Rows, with the two brand sources collapsed into one "Learning their look" item.
 *
 * Shared by the chapter-scoped list and the verdict's full-build disclosure, so the grouping cannot
 * differ between the two places an operator sees the same rows.
 */
function groupLook(rows: BoardRow[]): BoardItem[] {
  const look = rows.filter((r) => LOOK_ROW_IDS.includes(r.id))
  const rest = rows.filter((r) => !LOOK_ROW_IDS.includes(r.id))
  if (look.length === 0) return rest.map((row) => ({ kind: 'row', row }))

  // The look step takes the position of the first source row, so the order the operator reads still
  // matches the order the work happens in.
  const firstLookIndex = rows.findIndex((r) => LOOK_ROW_IDS.includes(r.id))
  const before = rest.filter((r) => rows.indexOf(r) < firstLookIndex)
  const after = rest.filter((r) => rows.indexOf(r) > firstLookIndex)

  return [
    ...before.map((row) => ({ kind: 'row' as const, row })),
    { kind: 'look' as const, rows: look, state: lookState(look) },
    ...after.map((row) => ({ kind: 'row' as const, row })),
  ]
}

/**
 * A fingerprint of every row's state, used to decide whether the SERVER needs re-rendering.
 *
 * Only a change here can mean new content exists — a row that went `working → done` has produced
 * something the server render owns (the questions, a lens, the receipt). Comparing whole objects
 * would fire on `startedAt` ticking and re-run the page's seven reads on every poll.
 */
function terminalSignature(rows: BoardRow[]): string {
  return rows.map((r) => `${r.id}:${r.state}`).join('|')
}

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

/**
 * The eight states' colours (DESIGN.md §3.3 — the one place non-editorial colour is allowed,
 * because success/warning/error must read instantly).
 *
 * ENG-477 U2 flattened these from filled tiles to TEXT colour: the row is now a hairline in the
 * editorial register, so the status tints the icon and the state word rather than a whole box.
 * The semantics are untouched — same eight states, same meanings, and the state word is still
 * present in text on every row (R18), which is what carries the state for anyone who cannot use
 * the colour at all.
 *
 * `waiting_on_you` and `needs_input` share amber deliberately: both mean a person has to act. They
 * are distinguished by their state WORD and by whether a retry button exists, never by hue.
 */
const STATE_TEXT: Record<BoardRowState, string> = {
  done: 'text-emerald-700',
  working: 'text-editorial-teal',
  waiting_on_you: 'text-amber-700',
  needs_input: 'text-amber-700',
  queued: 'text-editorial-muted',
  failed: 'text-destructive',
  unknown: 'text-editorial-muted',
  not_applicable: 'text-editorial-muted',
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

/**
 * ENG-477 — which rows belong to which chapter.
 *
 * The board still resolves ALL seven rows and still polls all of them: the read must keep running
 * while the operator works on the interview (KD13), so filtering the DATA would be the same
 * false dependency the chapter derivation exists to avoid. Only the rendering is scoped.
 */
export const CHAPTER_ROW_IDS: Record<'read' | 'interview' | 'verdict', readonly BoardRowId[]> = {
  read: ['website', 'instagram', 'sample_lens'],
  interview: ['interview_questions', 'transcript'],
  verdict: ['master_lens', 'rulebook'],
}

/**
 * What each chapter's screen says about itself.
 *
 * One place, because three chapters now share this component, and copy invented at each call site
 * is how a flow ends up telling an operator three different things about the same machine.
 */
const CHAPTER_COPY: Record<
  'read' | 'interview' | 'verdict',
  {
    kicker: string
    title: (name: string, complete: boolean) => string
    lede: (complete: boolean) => string
  }
> = {
  read: {
    kicker: 'The read',
    title: (name) => `Reading ${name}.`,
    // Says out loud that leaving is allowed. Moving on while a machine is working is exactly what
    // an operator hesitates over, and the whole point of the concurrency is that they need not.
    lede: () =>
      'This runs on its own. You can go to the interview now — it does not wait for this, and neither do you.',
  },
  interview: {
    kicker: 'The interview',
    title: (name) => `What ${name} told you.`,
    lede: () =>
      'Take the questions to the call, then paste the transcript. It builds their voice guide directly.',
  },
  verdict: {
    kicker: 'The verdict',
    title: (name, complete) => (complete ? `${name} is ready to go live.` : `Building ${name}.`),
    lede: (complete) =>
      complete
        ? 'Read it over, pick their first story, and open the workspace.'
        : 'Their voice guide and rules are still being built. This opens as soon as they are ready.',
  },
}

export interface OnboardingBoardProps {
  workspaceId: string
  workspaceName: string
  /**
   * The chapter on screen. The board renders that chapter's rows only — the rest are still polled,
   * still advancing, and still counted for `complete`.
   */
  chapter: 'read' | 'interview' | 'verdict'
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
   * ENG-477 U3 — what the completed steps have established, derived on the server from the tables
   * that already store it. Optional and defaulted: the board must render without it.
   */
  findings?: OnboardingFinding[]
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
  chapter,
  initial,
  transcriptSlot,
  sampleLensSlot,
  questionsSlot,
  masterLensSlot,
  rulebookSlot,
  receiptSlot,
  findings = [],
  onRetry,
  onSkip,
}: OnboardingBoardProps) {
  const router = useRouter()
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

      /**
       * ENG-477 — pull the SERVER's render too, whenever a row reaches a new terminal state.
       *
       * The bug this fixes, reported from a live run-through of Torchlight AI: "the interview
       * questions are done, but I don't see any interview questions. Only once I refresh the page
       * do they come out." Same for the sample lens and the master lens.
       *
       * The cause is a split the board never reconciled. This poll updates row STATES, which are
       * JSON. But the row's CONTENT — the questions card, the lens editors, the receipt — arrives
       * as `slot` props rendered by the server component. Polling could turn a row green and had
       * no way to fetch the thing the row had just produced, so the operator was left looking at
       * "Done" above an empty space, and the only way out was F5.
       *
       * `router.refresh()` re-runs the server component and re-delivers the slots, preserving
       * client state. Fired only on a state TRANSITION, never on every tick — the poll runs every
       * 8s and re-running seven Supabase reads that often would be a self-inflicted load problem.
       */
      const changed = terminalSignature(next.rows) !== terminalSignature(board.rows)

      setBoard(next)
      setNow(Date.now())

      if (changed) router.refresh()
    } catch {
      // A dropped poll is not news. The next tick retries, and every row keeps the last state the
      // server actually reported rather than being blanked by a network hiccup.
    }
  }, [workspaceId, board.rows, router])

  const rows = useMemo(() => withTimeouts(board.rows, now), [board.rows, now])

  /**
   * The rows as the operator sees them: `website` and `instagram` collapsed into one look step.
   *
   * A list of items rather than a list of rows, because one item now stands for two rows. The
   * grouped item keeps both underneath so each keeps its own Retry and Skip — the model is
   * untouched, only the presentation is joined (see `LOOK_ROW_IDS`).
   */
  // ENG-477 — render THIS chapter's rows. The rest are still polled and still advancing; only the
  // display is scoped, because the read must keep running while the operator works on the
  // interview (KD13).
  const items = useMemo(
    () => groupLook(rows.filter((r) => CHAPTER_ROW_IDS[chapter].includes(r.id))),
    [rows, chapter],
  )

  /**
   * Every row, grouped — the full build record behind the verdict's disclosure.
   *
   * The main list is scoped to the chapter; this deliberately is not. "Show how we got here" means
   * the whole build, not the two rows that happen to belong to the screen you are standing on.
   */
  const allItems = useMemo(() => groupLook(rows), [rows])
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
    // ENG-477 U2 — the editorial register (KD11). The width comes off the journey frame now, so
    // this no longer centres its own column; a second `mx-auto max-w-*` inside the frame's would
    // narrow the board against every other chapter.
    <div className={CHAPTER_BODY_CLASS}>
      <ChapterHeader
        kicker={CHAPTER_COPY[chapter].kicker}
        title={CHAPTER_COPY[chapter].title(workspaceName, complete)}
        lede={CHAPTER_COPY[chapter].lede(complete)}
        actions={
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
        }
      />

      {/* The rules-review notice belongs to the verdict, where the rules are signed off. On the
          read or interview screens it is a warning about a document that does not exist yet. */}
      {chapter === 'verdict' && <RulesReviewNotice state={board.rulesReview} />}

      {/*
        ENG-477 U5 — THE DECISION COMES FIRST once there is one to make.

        Measured on prod 2026-09-01: the gap between the chain finishing and the operator clicking
        apply was 26 minutes on the cleaner of the two real onboardings — the single largest block
        in the whole flow, and three times what this plan had budgeted for it. Part of that is
        simply that the receipt used to render BELOW all seven rows and their mounted editors, so
        reaching the decision meant scrolling past every artifact that fed it.

        So when the board is complete the receipt leads, and the rows become the detail underneath
        it. Nothing is removed and nothing is hidden from anyone who wants it — `<details>` is open
        to keyboard and screen readers, and the summary says how many rows are in there. What
        changes is the default: read the conclusion, and open the working only if you doubt it.

        While the board is NOT complete the old order stands, because then the rows are the whole
        story and there is no conclusion yet to put above them.
      */}
      {chapter === 'verdict' && complete && receiptSlot}

      {chapter === 'verdict' && complete ? (
        <details className="group border-t border-editorial-rule pt-4">
          <summary className="cursor-pointer list-none font-sans text-sm font-medium text-editorial-rust marker:content-none hover:text-editorial-rust-hover">
            <span className="group-open:hidden">
              Show how we got here — all {rows.length} steps, and the editors
            </span>
            <span className="hidden group-open:inline">Hide the detail</span>
          </summary>
          {/*
            `aria-live` stays on this branch too. A complete board is not a frozen one — a retry
            or a skip still changes a row, and dropping the live region here would silence exactly
            those changes for a screen reader while leaving them visible on screen. Caught by
            `OnboardingBoard.test.tsx`'s R30 case when this branch first shipped without it.
          */}
          <ol className="mt-4" aria-live="polite" aria-label="Build progress">
            {allItems.map((item) =>
              item.kind === 'look' ? (
                <li key="brand_look">
                  <LookStepCard
                    item={item}
                    onRetry={retry}
                    onSkip={skip}
                    onRefresh={handleManualRefresh}
                  />
                </li>
              ) : (
                <li key={item.row.id}>
                  <BoardRowCard
                    row={item.row}
                    onRetry={retry}
                    onSkip={skip}
                    onRefresh={handleManualRefresh}
                    slot={slotFor(item.row, {
                      transcriptSlot,
                      sampleLensSlot,
                      questionsSlot,
                      masterLensSlot,
                      rulebookSlot,
                    })}
                  />
                </li>
              ),
            )}
          </ol>
        </details>
      ) : (
        // ENG-477 U3 — the steps, and what they are learning, side by side.
        //
        // The findings column is the reason a client watches this screen at all (KD4). It buys no
        // time — the build is 2–3 minutes, measured — so it earns its place only by being true:
        // every line is read back from a table that already stores it (KD5), and a step with
        // nothing specific to say contributes nothing rather than filling the space (R6).
        <div
          className={
            chapter === 'read'
              ? 'grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-12'
              : 'grid gap-8'
          }
        >
          {/* No gap between rows: they are separated by their own hairline rules now, and a gap as
              well would re-introduce the stack-of-cards reading the rules exist to replace. */}
          <ol aria-live="polite" aria-label="Build progress">
            {items.map((item) =>
              item.kind === 'look' ? (
                <li key="brand_look">
                  <LookStepCard
                    item={item}
                    onRetry={retry}
                    onSkip={skip}
                    onRefresh={handleManualRefresh}
                  />
                </li>
              ) : (
                <li key={item.row.id}>
                  <BoardRowCard
                    row={item.row}
                    onRetry={retry}
                    onSkip={skip}
                    onRefresh={handleManualRefresh}
                    slot={slotFor(item.row, {
                      transcriptSlot,
                      sampleLensSlot,
                      questionsSlot,
                      masterLensSlot,
                      rulebookSlot,
                    })}
                  />
                </li>
              ),
            )}
          </ol>

          {/* Only on the read. On the interview screen the machine is not the story, and a column
              of what a finished read noticed would compete with the transcript for attention. */}
          {chapter === 'read' && <FindingsStream findings={findings} />}
        </div>
      )}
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

/**
 * ENG-477 U3 — the findings column.
 *
 * Deliberately quiet. This decorates a wait measured at 1.9–2.8 minutes, so the choreography suits
 * about 150 seconds of arrivals, not the five minutes the plan originally imagined — one line at a
 * time, no counters, no spinner racing a bar. The animation is suppressed under
 * `prefers-reduced-motion` by `motion-reduce:animate-none` (R19): the findings still arrive, they
 * simply stop sliding.
 *
 * `aria-live="polite"` so a screen reader hears each finding once as it lands, and the heading is
 * present even when the list is empty — a column that appears from nowhere mid-build is more
 * startling than one that was always there and filled up.
 */
function FindingsStream({ findings }: { findings: OnboardingFinding[] }) {
  return (
    <aside className="h-fit border-t-2 border-editorial-rust pt-5">
      <p className="font-sans text-[11px] font-semibold uppercase tracking-[0.2em] text-editorial-rust">
        What we&rsquo;re learning
      </p>

      {findings.length === 0 ? (
        <p className="mt-4 font-sans text-sm leading-relaxed text-editorial-muted">
          Nothing to report yet. Findings appear here as each step finishes.
        </p>
      ) : (
        <ul className="mt-4 space-y-4" aria-live="polite" aria-label="What we are learning">
          {findings.map((finding) => (
            <li
              key={finding.id}
              className="animate-in fade-in slide-in-from-bottom-1 border-l-2 border-editorial-rule pl-3 duration-300 motion-reduce:animate-none"
            >
              <p className="font-sans text-[10px] uppercase tracking-[0.14em] text-editorial-muted">
                {ROW_LABEL[finding.source] ?? finding.source}
              </p>
              <p className="font-sans text-[13px] leading-relaxed text-editorial-ink">
                {finding.text}
              </p>
            </li>
          ))}
        </ul>
      )}
    </aside>
  )
}

/** Attribution labels, in the same client-readable language the rows use. */
const ROW_LABEL: Partial<Record<BoardRow['id'], string>> = {
  website: 'Their website',
  instagram: 'Their Instagram',
  sample_lens: 'Their writing',
  interview_questions: 'Interview questions',
}

/**
 * The two brand sources, as one step.
 *
 * The combined state is the headline; each source's own state and controls sit underneath, muted.
 * That is the shape Andre asked for — one step, with what each source gave you below it — and it
 * is also what keeps a per-source Retry meaningful when a website blocks us and Instagram works.
 *
 * A source that is `not_applicable` because the client does not have one is rendered quietly
 * rather than omitted: "no Instagram on file" is a fact worth being able to see, it just should
 * not look like a failure sitting in the main list.
 */
function LookStepCard({
  item,
  onRetry,
  onSkip,
  onRefresh,
}: {
  item: Extract<BoardItem, { kind: 'look' }>
  onRetry?: (rowId: BoardRow['id']) => void | Promise<void>
  onSkip?: (rowId: BoardRow['id'], skip: boolean) => void | Promise<void>
  onRefresh: () => void
}) {
  const Icon = STATE_ICON[item.state]

  return (
    <div
      data-testid="board-row-brand_look"
      data-state={item.state}
      className="border-t border-editorial-rule py-4 first:border-t-0"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className={`flex items-start gap-3 ${STATE_TEXT[item.state]}`}>
          <Icon
            className={`mt-1 h-4 w-4 shrink-0 ${item.state === 'working' ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <div className="space-y-1">
            <p className="font-display text-base font-medium leading-tight text-editorial-ink">
              {LOOK_LABEL}
            </p>
            <p className="max-w-prose font-sans text-[13px] leading-relaxed text-editorial-muted">
              {LOOK_DESCRIPTION}
            </p>
          </div>
        </div>
        {/* R18 — the state in words, never colour alone. */}
        <span
          className={`shrink-0 font-sans text-[11px] font-semibold uppercase tracking-[0.14em] ${STATE_TEXT[item.state]}`}
        >
          {STATE_LABEL[item.state]}
        </span>
      </div>

      <ul className="mt-3 space-y-2 pl-7">
        {item.rows.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-sans text-[13px] text-editorial-ink">
              {row.id === 'website' ? 'Website' : 'Instagram'}
            </span>
            <span
              className={`font-sans text-[11px] uppercase tracking-[0.12em] ${STATE_TEXT[row.state]}`}
            >
              {STATE_LABEL[row.state]}
            </span>
            {row.detail && (
              <span className="basis-full font-sans text-[12px] leading-relaxed text-editorial-muted">
                {row.detail}
              </span>
            )}
            {row.retryable && onRetry && (
              <Button size="sm" variant="ghost" onClick={() => void onRetry(row.id)}>
                {row.state === 'queued' ? 'Start it' : 'Try again'}
              </Button>
            )}
            {row.skippable && onSkip && (
              <Button size="sm" variant="ghost" onClick={() => void onSkip(row.id, !row.skipped)}>
                {row.skipped ? 'Read it after all' : 'Skip it'}
              </Button>
            )}
            {row.state === 'unknown' && (
              <Button size="sm" variant="ghost" onClick={onRefresh}>
                Check again
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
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
    // ENG-477 U2 — a hairline row, not a filled tile (KD11). The eight states keep their §3.3
    // status colours, which the icon and the state word carry; what changed is that the colour no
    // longer floods a box. Seven stacked tiles read as configuration — the operator register's
    // device — and this page is shown to a client.
    <div
      data-testid={`board-row-${row.id}`}
      data-state={row.state}
      className="border-t border-editorial-rule py-4 first:border-t-0"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className={`flex items-start gap-3 ${STATE_TEXT[row.state]}`}>
          <Icon
            className={`mt-1 h-4 w-4 shrink-0 ${row.state === 'working' ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <div className="space-y-1">
            <p className="font-display text-base font-medium leading-tight text-editorial-ink">
              {row.label}
            </p>
            <p className="max-w-prose font-sans text-[13px] leading-relaxed text-editorial-muted">
              {row.description}
            </p>
          </div>
        </div>
        {/* R30/R18: the state is TEXT. Colour and icon are reinforcement, never the only signal. */}
        <span
          className={`shrink-0 font-sans text-[11px] font-semibold uppercase tracking-[0.14em] ${STATE_TEXT[row.state]}`}
        >
          {STATE_LABEL[row.state]}
        </span>
      </div>

      {row.detail && (
        <p className="mt-2.5 max-w-prose pl-7 font-sans text-sm leading-relaxed text-editorial-ink">
          {row.detail}
        </p>
      )}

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

      {/* The row's own editors, indented under it so the hairline above still reads as the row's
          boundary rather than the slot's. */}
      {slot && <div className="mt-4 border-l border-editorial-rule pl-6">{slot}</div>}
    </div>
  )
}
