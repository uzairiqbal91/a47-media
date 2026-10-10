import { getModelDurationBounds, seedanceReferenceVideoHoldSeconds } from '@/lib/ai/ai-video-models'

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

/** Clip seconds the 1080p version holds: the Seedance 2.5 cap, as the draft did (ENG-1193). */
export function referenceVideoHoldSeconds(options: unknown): number {
  return referenceVideoSeconds(options) > 0 ? seedanceReferenceVideoHoldSeconds('seedance-2-5') : 0
}
