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

import { calculateSeedance25ReservationCredits, type Seedance25BillableResolution, type Seedance25Model } from '@/lib/ai/seedance-2-5-pricing'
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
  model: Seedance25Model = 'seedance-2-5',
): number {
  return calculateSeedance25ReservationCredits(
    newSeconds,
    'with-reference-video',
    sourceSeconds,
    resolution,
    model,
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

/** The new seconds the video side card offers, at the resolution it charges for. */
export const SIDE_CARD_EXTEND_RESOLUTION = '720p' as const

/** Why a video in the side card cannot be extended, or null when it can. */
export function extendBlockedReason(video: { status: string; mediaUrl?: string | null; durationSeconds?: number | null }): string | null {
  if ((video.status !== 'completed' && video.status !== 'ready') || !video.mediaUrl) {
    return 'Only a finished video can be extended.'
  }
  const seconds = video.durationSeconds
  if (typeof seconds === 'number' && seconds > 0 && (seconds < 4 || seconds > 30)) {
    return 'Seedance can extend a clip between 4 and 30 seconds.'
  }
  return null
}

/** Sequel continues after the clip's last frame; Prequel builds what came before its first. */
export type ExtendDirection = 'sequel' | 'prequel'

export const EXTEND_DIRECTIONS: { value: ExtendDirection; label: string; hint: string; defaultPrompt: string }[] = [
  { value: 'sequel', label: 'Sequel', hint: 'Continue after the end', defaultPrompt: 'What happens next' },
  { value: 'prequel', label: 'Prequel', hint: 'Build before the start', defaultPrompt: 'What happened just before' },
]

/**
 * BytePlus has no direction setting: the prompt says it. A sequel keeps the plain "Extend @Video 1:"
 * opening measured on production; a prequel asks for the seconds before the clip's first frame.
 */
export function directedExtendPrompt(prompt: string, direction: ExtendDirection): string {
  const trimmed = prompt.trim()
  return direction === 'prequel'
    ? `Extend @Video 1 backwards, ending on its first frame: ${trimmed}`
    : seedanceExtendPrompt(trimmed)
}

/** The POST /api/v1/ai-videos body for a side-card extend of a clip already in the caller's uploads. */
export function extendVideoRequest(input: { prompt: string; direction: ExtendDirection; newSeconds: number; clipUrl: string; clipSeconds: number }) {
  return {
    prompt: directedExtendPrompt(input.prompt, input.direction),
    model: 'seedance-2-5',
    options: {
      duration: input.newSeconds,
      resolution: SIDE_CARD_EXTEND_RESOLUTION,
      ratio: 'adaptive',
      omniReferenceTaskType: 'extend',
      quantity: 1,
      references: [{
        type: 'video',
        role: 'reference_video',
        url: input.clipUrl,
        fileName: 'extend_source.mp4',
        durationSec: input.clipSeconds,
      }],
    },
  }
}
