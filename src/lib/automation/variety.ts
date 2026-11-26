/**
 * ENG-2396 — the per-automation "variety" switch: generate a fresh idea/episode each run.
 *
 * Without it, recurring automations repeat the same concept. With it on, each run invents a new
 * idea, and recent runs' concepts are taken into account so ideas don't repeat.
 */

/** Stored on `automations.selection_criteria`. Only `true` turns it on. */
export const VARIETY_KEY = 'variety'

export function isVariety(selectionCriteria: unknown): boolean {
  return Boolean(
    selectionCriteria
    && typeof selectionCriteria === 'object'
    && (selectionCriteria as Record<string, unknown>)[VARIETY_KEY] === true,
  )
}

/**
 * The note appended to the operator's instruction on every run of a variety automation, for the
 * agent. It tells the agent to generate a fresh concept each time and avoid repeating recent runs.
 */
export const VARIETY_NOTE =
  'Generate a fresh idea or episode concept for this run. Take recent runs into account and avoid repeating the same concepts.'

export function withVarietyNote(instruction: string): string {
  return `${instruction}\n\n${VARIETY_NOTE}`
}
