/**
 * BytePlus Seedance 2.5 video extend, on the same content-generation call
 * Power Studio already uses. Higgsfield is not involved.
 *
 * BytePlus: set `omni_reference_task_type` to `extend`, send the clip as
 * `reference_video`, set `ratio` to `adaptive`, and open the prompt with
 * "Extend @Video 1". Duration is the new seconds. The clip itself is billed
 * as input on the existing Seedance 2.5 token reservation.
 */

import { calculateSeedance25ReservationCredits, type Seedance25BillableResolution } from '@/lib/ai/seedance-2-5-pricing'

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
