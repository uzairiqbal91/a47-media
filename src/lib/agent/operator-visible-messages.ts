/**
 * ENG-1020 — what the OPERATOR sees of a pipeline failure notice.
 *
 * `settleFailedPipelineRun` persists the failure as an agent `text` row on purpose: that is the only
 * row shape `historyToModelMessages` hands the next turn, so the model can read why the last attempt
 * failed. Its wording is written for the model ("Call research_topic first…", "Do NOT tell the
 * operator…") and the unsaved shape opens with "nothing was saved" — which is false the moment the
 * model retries and a later step saves the piece.
 *
 * The model still reads the row verbatim from the database. Only the chat read path rewrites it:
 * - a later finishing agent reply in the same turn exists → the row is dropped; it states the outcome.
 * - otherwise → a short plain status replaces it, never the model-directed text.
 */

export const UNSAVED_FAILURE_STATUS = 'One step didn’t finish.'
export const SAVED_FAILURE_STATUS =
  'One step hit an error after the piece was saved. The draft is in your feed.'

interface MessageRow {
  role: string
  message_type: string
  content: string
  metadata?: unknown
  task_id?: string | null
}

function failureNotice(metadata: unknown): { saved: boolean } | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null
  const notice = (metadata as Record<string, unknown>).generation_failure
  if (!notice || typeof notice !== 'object') return null
  const contentOutputId = (notice as Record<string, unknown>).content_output_id
  return { saved: typeof contentOutputId === 'string' && contentOutputId.length > 0 }
}

/**
 * A step's text is persisted AFTER the step ends, so narration written beside the failing tool call
 * ("Generating now…") lands later than the notice. `done: false` marks that narration; only a
 * finishing reply states the outcome.
 */
function isMidTurnNarration(metadata: unknown): boolean {
  return Boolean(metadata) && typeof metadata === 'object'
    && (metadata as Record<string, unknown>).done === false
}

/** Rows must be in chronological order. Returns a new array; rows that are not notices pass through. */
export function operatorVisibleMessages<T extends MessageRow>(rows: readonly T[]): T[] {
  const out: T[] = []
  rows.forEach((row, index) => {
    const notice = row.role === 'agent' ? failureNotice(row.metadata) : null
    if (!notice) {
      out.push(row)
      return
    }
    const answeredLater = Boolean(row.task_id) && rows.slice(index + 1).some((later) =>
      later.task_id === row.task_id
      && later.role === 'agent'
      && later.message_type === 'text'
      && !failureNotice(later.metadata)
      && !isMidTurnNarration(later.metadata))
    if (answeredLater) return
    out.push({ ...row, content: notice.saved ? SAVED_FAILURE_STATUS : UNSAVED_FAILURE_STATUS })
  })
  return out
}
