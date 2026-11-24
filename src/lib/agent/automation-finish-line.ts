/**
 * ENG-848 (A6a) — an unattended turn ends when its one draft exists.
 *
 * Every automation and morning-routine turn carries the same standing order: "Produce exactly one
 * on-brand draft for later review, then call complete_task" (`HEADLESS_DIRECTIVE`,
 * `execution-directive.ts`). After the pipeline returned, the runtime spent two more full model
 * calls on a ~26k-token prompt — one to call `complete_task`, one to write a closing message —
 * about 25 s per run measured on production 2026-09-26, for a reply nobody was watching.
 *
 * So the unattended turn stops right after the step whose `generate_full_pipeline` result carries a
 * saved draft, and a fixed summary built from that result stands in for the model's closing reply.
 *
 * What does NOT stop the turn: a failed pipeline (the model may still recover — research again, fix
 * an argument), a pipeline that returned no draft id, or any other tool. Chat turns never use this:
 * a person is reading, and the closing reply is where warnings get explained.
 *
 * ENG-991 — the other way an unattended turn ends: its window had nothing new. A scheduled run's
 * research is strict (`unattendedStrictWindowDays`), and nothing verified inside the window comes
 * back as the "nothing new" refusal. The model may try ONE more story from the same window; the
 * second such refusal ends the turn, and a fixed "Nothing new today" note stands in for the reply.
 *
 * Pure and workflow-safe: imported by `src/workflows/agent-turn.ts`, whose bundle has no Node.js.
 */
import { parseNothingNewFinding } from '@/lib/ai/recency-window'


export interface AutomationDraft {
  contentOutputId: string
  format: string | null
  article: string | null
  /** True when a graphic's picture was handed to the render queue and is not drawn yet. */
  imageQueued: boolean
  /** The carousel check's own summary, only when it asks for a human look. */
  reviewNote: string | null
}

const FINISH_TOOL = 'generate_full_pipeline'

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function text(value: unknown, max = 200): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.replace(/\s+/g, ' ').trim()
  if (!trimmed) return null
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed
}

/** The draft a tool result proves exists, or null when this result does not end the turn. */
export function automationDraftFromToolResult(
  toolName: string,
  result: unknown,
): AutomationDraft | null {
  if (toolName !== FINISH_TOOL) return null
  const outer = record(result)
  if (!outer || outer.success !== true) return null
  const data = record(outer.data)
  const contentOutputId = text(data?.contentOutputId, 500)
  if (!data || !contentOutputId) return null
  const qa = record(data.carouselQa)
  const qaStatus = typeof qa?.status === 'string' ? qa.status : null
  return {
    contentOutputId,
    format: text(data.format, 80),
    // The finalize step writes the literal 'Article' when it could not read a headline.
    article: data.article === 'Article' ? null : text(data.article),
    imageQueued: data.queued === true,
    reviewNote: qaStatus === 'needs_review' || qaStatus === 'failed' ? text(qa?.safeSummary, 400) : null,
  }
}

/** The closing message an unattended turn leaves in its conversation. */
export function automationDraftSummary(draft: AutomationDraft): string {
  const what = draft.format ? `one ${draft.format} draft` : 'one draft'
  const lines = [
    `Done. I made ${what}${draft.article ? ` about “${draft.article}”` : ''} and saved it for review. Nothing was published.`,
  ]
  if (draft.imageQueued) lines.push('The picture is still being drawn and will appear on the card when it is ready.')
  if (draft.reviewNote) lines.push(`Check before approving: ${draft.reviewNote}`)
  return lines.join('\n\n')
}

/**
 * Watches tool results for the turn's finish line. `observe` is fed every tool result in order;
 * `reached` is the stop condition the agent loop checks after each step.
 */
export function createAutomationFinishLine() {
  let draft: AutomationDraft | null = null
  let nothingNewCount = 0
  let nothingNewFinding: string | null = null
  return {
    observe(toolName: string, result: unknown): void {
      if (draft) return
      draft = automationDraftFromToolResult(toolName, result)
      const finding = nothingNewFromToolResult(toolName, result)
      if (finding) {
        nothingNewCount += 1
        nothingNewFinding = finding
      } else if (toolName === 'research_topic' && record(result)?.success === true) {
        // The second story WAS found: whatever happens next (a failed pipeline, say) is not a quiet
        // day, and must not be reported or held as one.
        nothingNewFinding = null
      }
    },
    reached(): boolean {
      return draft !== null || nothingNewCount >= NOTHING_NEW_ATTEMPTS
    },
    draft(): AutomationDraft | null {
      return draft
    },
    /** The latest "nothing new" finding this turn, or null. Read only when the turn made no draft. */
    nothingNew(): string | null {
      return nothingNewFinding
    },
  }
}

/** ENG-991 — "nothing new" refusals an unattended turn may hit before it ends: its story, plus one more. */
export const NOTHING_NEW_ATTEMPTS = 2

/** The finding of a strict window's "nothing new" research refusal, or null for any other result. */
export function nothingNewFromToolResult(toolName: string, result: unknown): string | null {
  if (toolName !== 'research_topic') return null
  const outer = record(result)
  if (!outer || outer.success !== false) return null
  return parseNothingNewFinding(outer.error)
}

const NOTHING_NEW_LEAD = 'Nothing new today, so I made no piece rather than present older news as new. Nothing was published.'

/** ENG-991 — the closing message of an unattended turn that found nothing new in its window. */
export function automationNothingNewSummary(finding: string): string {
  return [
    NOTHING_NEW_LEAD,
    finding,
  ].join('\n\n')
}

/** ENG-991 — the run ended because its strict window had nothing new (`output.nothingNew`). */
export function taskFoundNothingNew(task: { output?: unknown }): boolean {
  return record(task.output)?.nothingNew === true
}

/** ENG-2185 — the reason of a nothing-new run that ended by itself and wrote no words. */
export const NOTHING_NEW_REASON = 'Its search found nothing new.'

/** ENG-2185 — true when a stop reason is our own nothing-new text, not the model's words (which may name another cause). */
export function isFixedNothingNewReason(reason: string): boolean {
  return reason === NOTHING_NEW_REASON || reason.startsWith(NOTHING_NEW_LEAD)
}

/** ENG-1580 — how much of an unattended turn's stop reason the routine's card carries. */
export const AUTOMATION_STOP_REASON_MAX_CHARS = 300

/**
 * ENG-1580 (berita ks, 19 Oct) — an unattended turn that made no piece and stopped on purpose ("the
 * source is about a homestay cleaning bill, not a fine") said why only in the conversation, so the
 * card read "the run finished without producing a piece". Its last reply, as one plain line (no
 * Markdown), clipped at a word: the reason the task records. Null with no words. PURE.
 */
export function automationStopReason(assistantTexts: readonly string[]): string | null {
  const last = [...assistantTexts].reverse().find((text) => text.trim().length > 0)
  if (!last) return null
  const line = last
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_`#>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!line) return null
  if (line.length <= AUTOMATION_STOP_REASON_MAX_CHARS) return line
  const cut = line.slice(0, AUTOMATION_STOP_REASON_MAX_CHARS - 1)
  const atWord = cut.lastIndexOf(' ')
  return `${(atWord > AUTOMATION_STOP_REASON_MAX_CHARS / 2 ? cut.slice(0, atWord) : cut).trimEnd()}…`
}
