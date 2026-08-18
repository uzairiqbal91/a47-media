/**
 * ENG-335 U6 / KTD7 — the recency window as a block the MODEL can actually read.
 *
 * ── Why a module and not an object literal at each producer ──
 * There are two producers (the inline executor in `agent-tools.ts` and the durable research
 * operation in `effects/handlers/content.ts`) and four layers between them and the model, every one
 * of which deletes what it has not been told about: the durable `research` checkpoint schema
 * (`.strict()`), `persistArticle`'s result rebuild, `TOOL_OUTPUT_SCHEMAS.research_topic` (strips
 * unknown keys) and `TOOL_SAFE_OUTPUT_CONTRACTS.research_topic` (projects, then re-validates
 * strictly). A field declared in only some of them is deleted before the model ever sees it while the
 * prompt keeps pointing at it — the exact way the queued-graphic markers went missing (ENG-217) and
 * the shape `articleIdRescueFields` was written to avoid. One module, emitted by both producers,
 * declared in both contract layers.
 *
 * ── Why it is on EVERY success, not only widened runs (R12) ──
 * A field that appears only when something unusual happened is a field the model cannot reason about
 * when nothing did. The agent has to be able to answer "how far back did you look?" on a follow-up
 * turn, and to size a `widen_search` request against a real number rather than a guess. So the block
 * is always present and `widened` is the flag that varies.
 */

import { z } from 'zod'

import { appendTaskEvent } from '@/lib/agent/durable/task-event-store'
import type { ResearchPosture } from '@/lib/lens/writer-constraints'

/** The window facts, in the snake_case the tool result and the persisted audit record both use. */
export type RecencyWindowReport = Readonly<{
  /** Days the operator's words asked for. Null means no window bound this search. */
  requested_days: number | null
  /** Days the search finished on. Larger than `requested_days` exactly when the ladder climbed. */
  effective_days: number | null
  widened: boolean
  /** Newest publish date seen among candidates, dated or not. Null when nothing dated came back. */
  newest_source_date: string | null
  posture: ResearchPosture
  /** True when the operator's own time words forced news mode over the workspace default (R13). */
  forced_news: boolean
}>

/**
 * ONE schema for the report, shared by the durable checkpoint and the replay parse.
 *
 * Bounded rather than open: `newest_source_date` is a provider-supplied string, so it is length-
 * capped like every other untrusted value that crosses a persistence boundary.
 */
export const recencyWindowReportSchema = z.object({
  requested_days: z.number().int().min(1).max(3_650).nullable(),
  effective_days: z.number().int().min(1).max(3_650).nullable(),
  widened: z.boolean(),
  newest_source_date: z.string().trim().max(100).nullable(),
  posture: z.enum(['evergreen', 'current_news']),
  forced_news: z.boolean(),
}).strict()

/**
 * Read a report off a durable checkpoint, tolerating its absence.
 *
 * `undefined` on a reject rather than a throw, because a `research` checkpoint written before this
 * field existed must still replay: the article was real and persisting it is the whole point of the
 * operation. The cost of the missing block is that one replayed run cannot tell the model how far
 * back it looked — better than a run that dies on a field it never wrote.
 */
export function parseRecencyWindowReport(value: unknown): RecencyWindowReport | undefined {
  const parsed = recencyWindowReportSchema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}

export type RecencyWindowFields = Readonly<{
  recency: RecencyWindowReport & { note: string }
}>

/** How the window reads in prose, for both the model's note and an operator-facing line. */
function describeWindow(days: number | null): string {
  if (days === null) return 'with no date limit'
  if (days === 1) return 'over the last 24 hours'
  if (days === 2) return 'over the last 48 hours'
  return `over the last ${days} days`
}

/**
 * The block the model reads, in the `articleIdRescueFields` shape: machine-readable facts plus one
 * agent-DIRECTED `note` telling it what it owes the operator.
 *
 * The note is deliberately imperative on the widened case only. A run that found what was asked for
 * inside the requested window needs no announcement — narrating an unremarkable window on every turn
 * would train the operator to skip the sentence that matters when it finally does.
 */
export function recencyWindowFields(report: RecencyWindowReport): RecencyWindowFields {
  const note = report.widened
    ? `Nothing was published in the window the operator's words asked for `
      + `(${describeWindow(report.requested_days)}), so the search widened to `
      + `${describeWindow(report.effective_days)}. TELL THE OPERATOR THIS before describing the piece: `
      + `say how far back you actually looked`
      + (report.newest_source_date ? ` and that the newest source is dated ${report.newest_source_date}` : '')
      + '. Do NOT describe these sources as recent, latest, or breaking.'
    : `This search was bounded ${describeWindow(report.effective_days)} and found coverage inside it. `
      + 'If the operator asks how far back you looked, that is the answer; if they ask for older '
      + 'material, call research_topic again with `widen_search`.'
  return { recency: { ...report, note } }
}

/**
 * The same fact as one operator-facing sentence, for a FAILURE message.
 *
 * Separate from the note above for the reason `articleIdRescueFailureNote` is separate from its own:
 * a failed operation's error text is copied verbatim into a chat notice a human reads, and the
 * agent-directed instructions in the note would read to them as gibberish.
 */
export function recencyWindowFailureNote(report: RecencyWindowReport): string {
  const newest = report.newest_source_date
    ? ` The newest coverage found anywhere is dated ${report.newest_source_date}.`
    : ''
  return `Searched ${describeWindow(report.effective_days)}${report.widened ? ' (widened)' : ''}.${newest}`
}

/** Where the widening record is written to. Absent for callers with no task to hang it on. */
export type RecencyWindowAudit = Readonly<{
  taskId?: string | null
  workspaceId?: string | null
  toolCallId?: string | null
}>

/**
 * R5/R12 — one queryable row per run whose window had to widen.
 *
 * BEST-EFFORT: a telemetry failure must never fail research that has already produced a correct,
 * honestly-reported article. IDEMPOTENT: the durable runtime replays operations, and the key is
 * derived from the task plus the model's own tool-call id, so a replay lands on the existing row
 * instead of double-counting one widening as two.
 *
 * Called only when `widened` is true. A run that found coverage in the window it asked for is the
 * normal case, and a row per normal case is a table nobody can query.
 */
export async function recordRecencyWidening(
  report: RecencyWindowReport,
  audit: RecencyWindowAudit,
): Promise<void> {
  if (!report.widened) return
  const taskId = audit.taskId ?? null
  const workspaceId = audit.workspaceId ?? null
  if (!taskId || !workspaceId) {
    // Say so rather than pretending the measurement channel covered this run: an uncounted widening
    // that looks counted is how a "how often does this happen?" question gets the wrong answer.
    console.warn(
      `[recency-window] window widened from ${report.requested_days} to ${report.effective_days} `
      + 'days outside an agent task; no record written.',
    )
    return
  }
  const eventKey = `${taskId}:research-recency-widened:${audit.toolCallId || 'research'}`.slice(0, 200)
  await appendTaskEvent({
    taskId,
    workspaceId,
    eventKey,
    eventType: 'research_recency_widened',
    ...(audit.toolCallId ? { toolCallId: audit.toolCallId } : {}),
    metadata: {
      taskId,
      ...(audit.toolCallId ? { toolCallId: audit.toolCallId } : {}),
      researchRecency: {
        requestedDays: report.requested_days,
        effectiveDays: report.effective_days,
        newestSourceDate: report.newest_source_date,
        posture: report.posture,
        forcedNews: report.forced_news,
      },
    },
  }).catch((error) => {
    console.error('[recency-window] widening record persistence failed:', error)
  })
}
