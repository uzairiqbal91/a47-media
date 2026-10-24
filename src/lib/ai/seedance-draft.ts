import { getModelDurationBounds, seedance25MeasuredClipHold, seedanceReferenceVideoHoldSeconds } from '@/lib/ai/ai-video-models'

/** BytePlus keeps a Seedance 2.5 draft task id for seven days from its created_at. */
export const SEEDANCE_DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000

export function seedanceDraftPromoteOpen(createdAt: string, now = Date.now()): boolean {
  const created = Date.parse(createdAt)
  return Number.isFinite(created) && now >= created && now - created <= SEEDANCE_DRAFT_TTL_MS
}

/**
 * Seconds held for the 1080p version of a Seedance 2.5 draft.
 * A positive stored length is used as-is. Smart duration and an edit both store -1,
 * and that output can be as long as the model's cap (30 s), the same hold the draft paid.
 */
export function seedanceChargedSeconds(durationSec: number | null | undefined, options: unknown): number {
  if (typeof durationSec === 'number' && durationSec > 0) return durationSec
  if (!options || typeof options !== 'object' || Array.isArray(options)) return 5
  const raw = (options as { duration?: unknown }).duration
  if (raw === -1) return getModelDurationBounds('seedance-2-5').max
  if (typeof raw === 'number' && raw > 0) return raw
  return 5
}

export function referenceVideoSeconds(options: unknown): number {
  if (!options || typeof options !== 'object' || Array.isArray(options)) return 0
  const refs = (options as { references?: unknown }).references
  if (!Array.isArray(refs)) return 0
  return refs.reduce((sum: number, ref: unknown) => {
    if (!ref || typeof ref !== 'object') return sum
    const row = ref as { role?: unknown; durationSec?: unknown }
    if (row.role !== 'reference_video') return sum
    return sum + (typeof row.durationSec === 'number' && row.durationSec > 0 ? row.durationSec : 0)
  }, 0)
}

/**
 * Clip seconds the 1080p version holds: the clips' server-measured lengths when the draft stored
 * them for every clip (ENG-1334), otherwise the Seedance 2.5 cap, as the draft did (ENG-1193).
 */
export function referenceVideoHoldSeconds(options: unknown): number {
  if (referenceVideoSeconds(options) <= 0) return 0
  const refs = (options as { references?: unknown }).references as unknown[]
  const measured = refs
    .filter((ref): ref is { role: string; measuredDurationSec?: unknown } =>
      !!ref && typeof ref === 'object' && (ref as { role?: unknown }).role === 'reference_video')
    .map(ref => typeof ref.measuredDurationSec === 'number' ? ref.measuredDurationSec : undefined)
  return seedance25MeasuredClipHold(0, measured)?.clipSec ?? seedanceReferenceVideoHoldSeconds('seedance-2-5')
}
