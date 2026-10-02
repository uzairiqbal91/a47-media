/**
 * ENG-848 — the server-side `widen_search` guard, shared by both research producers.
 *
 * The decision itself is {@link guardWidenSearch} in `recency-window.ts` (dependency-free, next to
 * the R4 clamp it feeds). This module holds the two agent-side halves that need the turn state and
 * the event store: what counts as a THIN search, and the countable record of every ignored widen.
 *
 * Both producers — the durable `research` handler that serves live chat, and the inline executor —
 * call the same three functions in the same order, so the two runtimes cannot disagree about when a
 * model may lift the window. That is the ENG-335 R12 parity rule applied to the new knob.
 */
import { appendTaskEvent } from '@/lib/agent/durable/task-event-store'
import { guardWidenSearch, type WidenGuardVerdict, type WidenToken } from '@/lib/ai/recency-window'
import type { ResearchFailureReason } from '@/lib/ai/research-topic'
import type { RecencyWindowReport } from './recency-window-fields'
import type { SourceQualityReport } from './source-quality-fields'

/** The slice of the turn's recency state the guard reads and writes. */
export interface WidenGuardTurnState {
  timeWordsPresent: boolean
  /** Did the operator's own message ask for older/background coverage? Fixed at turn start. */
  olderCoverageAsked?: boolean
  /** Has a research call THIS turn come back thin? Only ever set, never cleared. */
  thinSearchSeen?: boolean
}

/** Apply the guard to one call's `widen_search`, from this turn's server-held state. */
export function guardTurnWidenSearch(
  widen: WidenToken | null | undefined,
  state: WidenGuardTurnState | undefined,
  /** ENG-991 — a scheduled run's strict window (`unattendedStrictWindowDays` returned a number). */
  strictWindow = false,
): WidenGuardVerdict {
  return guardWidenSearch({
    widen,
    olderCoverageAsked: state?.olderCoverageAsked === true,
    operatorSetWindow: state?.timeWordsPresent === true,
    earlierSearchThin: state?.thinSearchSeen === true,
    strictWindow,
  })
}

/**
 * Failures that mean "not enough material in this window" — the only ones a wider window can fix.
 * An outage, a refused link or a bad argument is not thin evidence, and widening would not help.
 */
const THIN_FAILURE_REASONS: ReadonlySet<ResearchFailureReason> = new Set(['no_survivors', 'absence_report'])

/** Did this research call come back thin? Records it on the turn so a follow-up may widen. */
export function recordResearchThinness(
  state: WidenGuardTurnState | undefined,
  outcome:
    | { ok: false; reason: ResearchFailureReason }
    // Optional in practice: a replayed or legacy result can predate either report.
    | { ok: true; recency?: RecencyWindowReport | null; sourceQuality?: SourceQualityReport | null },
): void {
  if (!state) return
  const thin = outcome.ok
    // The ladder had to climb, or the source gate left the set short enough to need (or want) a
    // refill — the same signals the model is shown in the recency and source-quality blocks.
    ? outcome.recency?.widened === true
      || outcome.sourceQuality?.refill_ran === true
      || outcome.sourceQuality?.refill_skipped_no_budget === true
    : THIN_FAILURE_REASONS.has(outcome.reason)
  if (thin) state.thinSearchSeen = true
}

/**
 * One countable row per overridden widen: `agent_task_events.event_type = 'research_widen_ignored'`.
 * A CLAMP (the model's token reduced to a week, not dropped) is the same row with
 * `widenSearchIgnored.clampedTo` set, so both are counted from one place:
 *   `metadata->'widenSearchIgnored'->>'clampedTo' = 'week'` counts clamps, its absence counts drops.
 * Best-effort and idempotent (keyed on the tool call), like the recency and source-quality records.
 */
export async function recordIgnoredWiden(
  verdict: Pick<WidenGuardVerdict, 'ignored' | 'clampedTo'>,
  audit: { taskId?: string | null; workspaceId?: string | null; toolCallId?: string | null; timeWordsPresent: boolean },
): Promise<void> {
  const ignored = verdict.ignored
  if (!ignored) return
  if (!audit.taskId || !audit.workspaceId) {
    console.warn(`[widen-guard] widen_search "${ignored}" ignored outside an agent task; no record written.`)
    return
  }
  await appendTaskEvent({
    taskId: audit.taskId,
    workspaceId: audit.workspaceId,
    eventKey: `${audit.taskId}:research-widen-ignored:${audit.toolCallId || 'research'}`.slice(0, 200),
    eventType: 'research_widen_ignored',
    ...(audit.toolCallId ? { toolCallId: audit.toolCallId } : {}),
    metadata: {
      taskId: audit.taskId,
      ...(audit.toolCallId ? { toolCallId: audit.toolCallId } : {}),
      widenSearchIgnored: {
        requested: ignored,
        operatorSetWindow: audit.timeWordsPresent,
        ...(verdict.clampedTo ? { clampedTo: verdict.clampedTo } : {}),
      },
    },
  }).catch((error) => {
    console.error('[widen-guard] ignored-widen record persistence failed:', error)
  })
}
