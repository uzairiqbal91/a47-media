/**
 * BytePlus Seedance 2.5 video extend and edit, on the same content-generation call
 * Power Studio already uses. Higgsfield is not involved.
 *
 * Extend: set `omni_reference_task_type` to `extend`, send the clip as
 * `reference_video`, set `ratio` to `adaptive`, and open the prompt with
 * "Extend @Video 1". Duration is the new seconds. The clip itself is billed
 * as input on the existing Seedance 2.5 token reservation.
 *
 * Edit (ENG-1155, Seedance 2.5 only): set `omni_reference_task_type` to `edit`, send one
 * 4–30 s clip as `reference_video`, `ratio: adaptive`, `duration: -1` (the clip's own
 * length), and open the prompt with "Edit @Video 1". Seedance also reads the task from
 * the prompt and refuses a job whose words and settings disagree.
 */

import { calculateSeedance25ReservationCredits, type Seedance25BillableResolution } from '@/lib/ai/seedance-2-5-pricing'
import { withTaskOpening } from '@/lib/studio/models'

export function seedanceExtendPrompt(prompt: string): string {
  const trimmed = prompt.trim()
  return /^\s*extend\b/i.test(trimmed) ? trimmed : `Extend @Video 1: ${trimmed}`
}

/** ENG-1142: the usage hold, in US cents, for an extend (clip seconds + new seconds). */
export function seedanceExtendCredits(
  newSeconds: number,
  sourceSeconds: number,
  resolution: Seedance25BillableResolution,
): number {
  return calculateSeedance25ReservationCredits(
    newSeconds,
    'with-reference-video',
    sourceSeconds,
    resolution,
  )
}

export function seedanceEditPrompt(prompt: string): string {
  return withTaskOpening(prompt.trim(), 'edit')
}

/** Seedance treats a prompt that opens with "Edit" as an edit of the clip it is given. */
export function readsAsSeedanceEdit(prompt: string): boolean {
  return /^\s*edit\b/i.test(prompt)
}

/** Stored when Seedance read the prompt as an edit and refused the length. Under the 200-character column. */
export const SEEDANCE_EDIT_REFUSAL_MESSAGE =
  "Seedance read this prompt as an edit of the clip, so the new video must keep the clip's own length. Use Edit, or reword the prompt to ask for a new video."
