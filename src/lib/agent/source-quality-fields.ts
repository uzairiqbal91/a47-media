/**
 * ENG-276 U5 / KTD10 — what the quality gate did, as a block the MODEL can actually read.
 *
 * ── Why a module and not an object literal at each producer ──
 * Exactly the reason `recency-window-fields.ts` is one, and this file deliberately mirrors it line
 * for line. There are TWO producers (the inline executor in `agent-tools.ts` and the durable research
 * operation in `effects/handlers/content.ts`) and FOUR layers between them and the model, every one
 * of which deletes what it has not been told about: the durable `research` and `persist_article`
 * checkpoint schemas (`.strict()`), `persistArticle`'s result rebuild, `TOOL_OUTPUT_SCHEMAS.
 * research_topic` (strips unknown keys) and `TOOL_SAFE_OUTPUT_CONTRACTS.research_topic` (projects,
 * then re-validates strictly). A field declared in only some of them is deleted before the model ever
 * sees it while the prompt keeps pointing at it — the exact way the queued-graphic markers went
 * missing (ENG-217). One module, emitted by both producers, declared in every layer.
 *
 * ── Why the drops are reported even when the cited set is FULL (R11) ──
 * The intuitive design discloses only the thin case: the operator notices a short article, so tell
 * them why. But the common case is a run where the gate removed two junk sources and four good ones
 * still filled the set — nothing looks unusual, and the operator learns nothing about what their
 * sourcing was protected from. Worse, the two cases become indistinguishable from the outside, so
 * "did the gate run?" has no answer on any individual piece. Any run with a drop reports it.
 *
 * ── Why the note is agent-DIRECTED and only present when something happened ──
 * The `articleIdRescueFields` shape: machine-readable facts, plus one imperative sentence telling the
 * model what it owes the operator. Absent on a clean run, because narrating "we removed nothing" on
 * every turn trains the operator to skip the sentence that matters when it finally appears.
 */

import { z } from 'zod'

import { appendTaskEvent } from '@/lib/agent/durable/task-event-store'
// The dependency-free enum module, NOT `source-quality.ts`: this file is compiled into the Vercel
// Workflow bundle, which refuses the `node:crypto` the judge reaches through.
import { SOURCE_DROP_REASONS, type SourceDropReason } from '@/lib/ai/source-quality-types'

/** The gate's facts, in the snake_case the tool result and the persisted audit record both use. */
export type SourceQualityReport = Readonly<{
  /** How many searched sources the gate removed before the cited-set cut. */
  dropped_count: number
  /** The distinct reasons, deduped. A closed enum — never a free-text explanation. */
  reasons: readonly SourceDropReason[]
  /** True when the thin-evidence refill round actually searched again (R8). */
  refill_ran: boolean
  /** True when the set was thin and no refill was possible — the deadline or byte budget was spent. */
  refill_skipped_no_budget: boolean
  /** How many searched sources survived to be ranked. The number the operator can act on. */
  final_searched_count: number
}>

/**
 * ONE schema for the report, shared by the durable checkpoints and the replay parse.
 *
 * Every field is bounded and every string is enum-constrained, because this object crosses a
 * persistence boundary and then goes into a model prompt. There is deliberately no field a page could
 * influence: a URL would be the obvious thing to include, and it is exactly the attacker-controlled
 * string the audit record keeps out of the model's context (the R22/R23 split).
 */
export const sourceQualityReportSchema = z.object({
  dropped_count: z.number().int().min(0).max(1_000),
  reasons: z.array(z.enum(SOURCE_DROP_REASONS)).max(SOURCE_DROP_REASONS.length),
  refill_ran: z.boolean(),
  refill_skipped_no_budget: z.boolean(),
  final_searched_count: z.number().int().min(0).max(1_000),
}).strict()

/**
 * Read a report off a durable checkpoint, tolerating its absence.
 *
 * `undefined` on a reject rather than a throw, for the reason `parseRecencyWindowReport` gives: a
 * `research` checkpoint written before this field existed must still replay into `persist_article`,
 * or an in-flight turn dies on a field it never wrote. The cost is that one replayed run cannot tell
 * the model what it removed — better than a run that fails on an article it already produced.
 */
export function parseSourceQualityReport(value: unknown): SourceQualityReport | undefined {
  const parsed = sourceQualityReportSchema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}

export type SourceQualityFields = Readonly<{
  source_quality: SourceQualityReport & { note: string }
}>

/** How a drop reason reads to a person. */
function describeReason(reason: SourceDropReason): string {
  switch (reason) {
    case 'off_topic':
      return 'not actually about the topic'
    case 'paid_placement':
      return 'a paid placement'
    case 'undated':
      return 'undated, inside a window that needs a date'
  }
}

/** "two sources" / "one source" — the count in the sentence, not as a bare numeral beside a noun. */
function describeCount(count: number): string {
  return count === 1 ? '1 source' : `${count} sources`
}

/**
 * Build the operator-facing prose for a run that dropped something.
 *
 * Split out so the thin case and the full case read as one sentence each rather than as a paragraph
 * that buries the actionable half. Thin is the case that changes what the operator should DO — the
 * piece rests on less evidence than intended — so it leads.
 */
function buildNote(report: SourceQualityReport, fillTarget: number, pinnedCount: number): string {
  const reasons = report.reasons.map(describeReason).join(' and ')
  const removed = `The source quality gate removed ${describeCount(report.dropped_count)} before `
    + `writing — ${reasons}.`

  const thin = report.final_searched_count < fillTarget
  if (!thin) {
    return `${removed} The piece still has its full set of sources. TELL THE OPERATOR in one line `
      + 'that some results were excluded and why; do not list the URLs.'
  }

  const recovery = report.refill_ran
    ? 'A broader second search ran and could not fill the gap.'
    : report.refill_skipped_no_budget
      ? 'There was no time or fetch budget left to search again.'
      : 'No further search was attempted.'
  // ENG-775 — the pasted links COUNT. "Written from 0 sources" on a run that cited two pinned
  // sources made the model tell the operator their link "appears to be a future date". The
  // searched count is what fell short of the target; the pinned ones are the evidence it has.
  if (pinnedCount > 0) {
    return `${removed} ${recovery} The piece is written from ${describeCount(pinnedCount)} the operator `
      + `pasted plus ${describeCount(report.final_searched_count)} found by search, rather than the `
      + `${fillTarget} searched ${fillTarget === 1 ? 'source' : 'sources'} it aims for. The pasted `
      + `${pinnedCount === 1 ? 'source is' : 'sources are'} the evidence: TELL THE OPERATOR the web search added `
      + `${report.final_searched_count === 0 ? 'nothing' : 'little'} and why, and do NOT call the piece unsourced or the link unreadable.`
  }
  return `${removed} ${recovery} The piece is written from `
    + `${describeCount(report.final_searched_count)} rather than the ${fillTarget} it aims for. `
    + 'TELL THE OPERATOR THIS before describing the piece: say that the evidence is thin and why, '
    + 'and do NOT present the piece as comprehensively sourced.'
}

/**
 * The block the model reads.
 *
 * `fillTarget` is a parameter rather than a field on the report because it is a property of the RUN
 * (five, minus whatever the operator pinned), not of the gate. Baking `5` in here would tell an
 * operator who pasted four URLs that their one-source search came up short of five.
 */
export function sourceQualityFields(
  report: SourceQualityReport,
  fillTarget: number,
  /** ENG-775 — how many sources the operator pasted and the run cited. Default 0: the old wording. */
  pinnedCount = 0,
): SourceQualityFields {
  // R11's trigger is a DROP, not thinness. A run that removed nothing gets the facts with an empty
  // note: the model has something to answer "did you filter anything?" with, and nothing to announce.
  const note = report.dropped_count > 0 ? buildNote(report, fillTarget, pinnedCount) : ''
  return { source_quality: { ...report, note } }
}

/**
 * The same fact as one operator-facing sentence, for a FAILURE message.
 *
 * Separate from the note above for the reason `recencyWindowFailureNote` is separate from its own: a
 * failed operation's error text is copied verbatim into a chat notice a HUMAN reads, and the
 * agent-directed imperatives in the note would read to them as gibberish.
 */
export function sourceQualityFailureNote(report: SourceQualityReport): string {
  if (report.dropped_count === 0) return ''
  const reasons = report.reasons.map(describeReason).join(' and ')
  return `${describeCount(report.dropped_count)} were excluded by the source quality check (${reasons}).`
}

/** Where the gate record is written to. Absent for callers with no task to hang it on. */
export type SourceQualityAudit = Readonly<{
  taskId?: string | null
  workspaceId?: string | null
  toolCallId?: string | null
}>

/**
 * R6/R11 — one queryable row per run whose quality gate removed something.
 *
 * BEST-EFFORT and IDEMPOTENT, mirroring `recordRecencyWidening`: a telemetry failure must never fail
 * research that already produced a correct, honestly-reported article, and the durable runtime
 * replays operations, so the key is derived from the task plus the model's own tool-call id — a
 * replay lands on the existing row instead of counting one gate run twice.
 *
 * Called only when something was dropped. A row per clean run is a table nobody can query, and the
 * question this table exists to answer ("how often does the gate fire, and on what?") is about the
 * runs where it did.
 */
export async function recordSourceQualityDrops(
  report: SourceQualityReport,
  audit: SourceQualityAudit,
): Promise<void> {
  if (report.dropped_count === 0) return
  const taskId = audit.taskId ?? null
  const workspaceId = audit.workspaceId ?? null
  if (!taskId || !workspaceId) {
    // Say so rather than pretending the measurement channel covered this run: an uncounted gate
    // firing that looks counted is how "how often does this happen?" gets the wrong answer — the
    // failure `recordRecencyWidening` names, and the one U7's measurement would inherit.
    console.warn(
      `[source-quality] gate dropped ${report.dropped_count} source(s) outside an agent task; `
      + 'no record written.',
    )
    return
  }
  const eventKey = `${taskId}:source-quality-drops:${audit.toolCallId || 'research'}`.slice(0, 200)
  await appendTaskEvent({
    taskId,
    workspaceId,
    eventKey,
    eventType: 'source_quality_drops',
    ...(audit.toolCallId ? { toolCallId: audit.toolCallId } : {}),
    metadata: {
      taskId,
      ...(audit.toolCallId ? { toolCallId: audit.toolCallId } : {}),
      sourceQuality: {
        droppedCount: report.dropped_count,
        reasons: report.reasons,
        refillRan: report.refill_ran,
        refillSkippedNoBudget: report.refill_skipped_no_budget,
        finalSearchedCount: report.final_searched_count,
      },
    },
  }).catch((error) => {
    console.error('[source-quality] drop record persistence failed:', error)
  })
}
