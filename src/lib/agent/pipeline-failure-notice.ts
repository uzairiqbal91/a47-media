/**
 * FAILURE HONESTY is keyed off this wording, not a structured flag. The chat notice
 * (`settleFailedPipelineRun`) and the current-turn tool result (workflow adapters) must
 * emit the same sentences so a later edit cannot make the model retry a saved draft on
 * one path and offer a retry on the other.
 */

const SAVED_OUTPUT_MARKER = /\(content_output_id:\s*([^)]+?)\)/
const EXECUTION_FAILED_PREFIX = /^(?:FatalError:\s*)?EXECUTION_FAILED:\s*([\s\S]*)$/
const EXHAUSTED_STEP_PREFIX = /^Step "[^"]+" failed after \d+ retries:\s*([\s\S]*)$/
const TRAILING_SAVED_OUTPUT_MARKER = new RegExp(`\\s*${SAVED_OUTPUT_MARKER.source}\\s*$`)

function savedOutputMarker(contentOutputId: string): string {
  return `(content_output_id: ${contentOutputId})`
}

export function contentOutputIdFromValue(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const candidate = (value as Record<string, unknown>).contentOutputId
  return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : null
}

export function contentOutputIdFromError(error: unknown): string | null {
  if (!(error instanceof Error)) return null
  const match = error.message.match(SAVED_OUTPUT_MARKER)
  const candidate = match?.[1]?.trim()
  return candidate || null
}

export function withSavedOutputMarker(message: string, contentOutputId: string | null): string {
  if (!contentOutputId) return message
  const marker = savedOutputMarker(contentOutputId)
  if (message.includes(marker)) return message
  return `${message} ${marker}`
}

export function unwrapPipelineFailureReason(error: unknown): string {
  let reason = (error instanceof Error ? error.message : String(error)).trim()
  for (;;) {
    const before = reason
    const execution = reason.match(EXECUTION_FAILED_PREFIX)
    if (execution) reason = execution[1].trim()
    const stepFailed = reason.match(EXHAUSTED_STEP_PREFIX)
    if (stepFailed) reason = stepFailed[1].trim()
    reason = reason.replace(TRAILING_SAVED_OUTPUT_MARKER, '').trim()
    if (reason === before) break
  }
  return reason
}

export function formatSavedPipelineFailureNotice(contentOutputId: string, reason: string): string {
  return (
    `Generation hit an error after the piece was saved. The draft is in your feed `
    + `${savedOutputMarker(contentOutputId)}. Do NOT call generate_full_pipeline again for this request — `
    + `that would create a duplicate. The pipeline reported: ${reason}`
  )
}

export function formatUnsavedPipelineFailureNotice(reason: string): string {
  return `Generation did not complete and nothing was saved. The pipeline reported: ${reason}`
}
