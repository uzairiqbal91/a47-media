import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import { formatUsageDollars, isSeedance25Model } from '@/lib/usage/prices'

/** Stored on a Seedance 2.5 row at submit: the hold taken, before settlement rewrites `credit_cost` (ENG-1334). */
export const HELD_USAGE_CENTS_OPTION = 'heldUsageCents'

/** Why an edit-retry video keeps its reference clip's length (ENG-1331, ENG-1730). */
const SEEDANCE_EDIT_NOTE = 'Seedance treated your prompt as an edit, so the video keeps your clip\'s length.'

/** The edit note for a video resent as an edit (flag set by the ENG-1331 retry), else null. */
export function seedanceEditNote(options: Record<string, unknown> | null | undefined): string | null {
  return options?.seedanceEditRetry === true ? SEEDANCE_EDIT_NOTE : null
}

/** Why a video has no music: its first try's music was refused as possible copyright (ENG-2247). */
const SEEDANCE_SOUND_NOTE = 'The video service blocked the first try\'s music as possible copyright, so this video was made again without music. No extra charge.'

/** The sound note for a video resent without its music (flag set by the ENG-2247 retry), else null. */
export function seedanceSoundNote(options: Record<string, unknown> | null | undefined): string | null {
  return options?.seedanceCopyrightRetry === true ? SEEDANCE_SOUND_NOTE : null
}

const SETTLED = new Set(['applied', 'no-adjustment', 'absorbed-overage'])

type ChargeRow = Pick<AiVideoGeneration, 'model' | 'status' | 'credit_cost' | 'usage_reconciliation_status' | 'options'>

/** True when the video finished but its Seedance 2.5 settlement has not landed yet. */
export function seedanceChargePending(video: ChargeRow): boolean {
  return isSeedance25Model(video.model) && video.status === 'completed'
    && (video.usage_reconciliation_status == null || video.usage_reconciliation_status === 'pending')
}

/**
 * "Charged $3.36. $8.61 of your hold was returned." for a settled Seedance 2.5 video; null before
 * settlement or for any other model. Settlement rewrites `credit_cost` to the final charge.
 */
export function seedanceChargeLine(video: ChargeRow): string | null {
  if (!isSeedance25Model(video.model) || video.status !== 'completed') return null
  if (!video.usage_reconciliation_status || !SETTLED.has(video.usage_reconciliation_status)) return null
  const charged = video.credit_cost
  const held = video.options?.[HELD_USAGE_CENTS_OPTION]
  const returned = typeof held === 'number' && Number.isInteger(held) ? held - charged : 0
  return returned > 0
    ? `Charged ${formatUsageDollars(charged)}. ${formatUsageDollars(returned)} of your hold was returned.`
    : `Charged ${formatUsageDollars(charged)}.`
}

/** The ready toast for a Seedance 2.5 video: its length, the edit or sound note when it was resent, and the charge. */
export function seedanceReadyToast(video: ChargeRow & Pick<AiVideoGeneration, 'duration_sec'>): { title: string; description: string } | null {
  if (!isSeedance25Model(video.model) || video.status !== 'completed') return null
  const charge = seedanceChargeLine(video)
  const editNote = seedanceEditNote(video.options)
  const soundNote = seedanceSoundNote(video.options)
  if (!charge && !editNote && !soundNote) return null
  const seconds = video.duration_sec ? `${video.duration_sec} s` : null
  const title = editNote
    ? (seconds ? `Your video is ready (${seconds}, same as your clip)` : 'Your video is ready')
    : (seconds ? `Your video is ready (${seconds})` : 'Your video is ready')
  const description = [editNote, soundNote, charge].filter(Boolean).join(' ')
  return { title, description }
}
