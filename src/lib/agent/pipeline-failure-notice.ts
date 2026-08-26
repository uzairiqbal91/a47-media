/**
 * FAILURE HONESTY is keyed off this wording, not a structured flag. The chat notice
 * (`settleFailedPipelineRun`) and the current-turn tool result (workflow adapters) must
 * emit the same sentences so a later edit cannot make the model retry a saved draft on
 * one path and offer a retry on the other.
 */

const SAVED_OUTPUT_MARKER = /\(content_output_id:\s*([^)]+?)\)/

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
  if (message.includes(`(content_output_id: ${contentOutputId})`)) return message
  return `${message} (content_output_id: ${contentOutputId})`
}

export function pipelineFailureReason(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

export function unwrapPipelineFailureReason(error: unknown): string {
  let reason = pipelineFailureReason(error).trim()
  const execution = reason.match(/^EXECUTION_FAILED:\s*([\s\S]*)$/)
  if (execution) reason = execution[1].trim()
  const stepFailed = reason.match(/^Step "[^"]+" failed after \d+ retries:\s*([\s\S]*)$/)
  if (stepFailed) reason = stepFailed[1].trim()
  reason = reason.replace(/\s*\(content_output_id:\s*[^)]+\)\s*$/, '').trim()
  return reason
}

export function formatSavedPipelineFailureNotice(contentOutputId: string, reason: string): string {
  return (
    `Generation hit an error after the piece was saved. The draft is in your feed `
    + `(content_output_id: ${contentOutputId}). Do NOT call generate_full_pipeline again for this request — `
    + `that would create a duplicate. The pipeline reported: ${reason}`
  )
}

export function formatUnsavedPipelineFailureNotice(reason: string): string {
  return `Generation did not complete and nothing was saved. The pipeline reported: ${reason}`
}
