/** BytePlus keeps a Seedance 2.5 draft task id for seven days from its created_at. */
export const SEEDANCE_DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000

export function seedanceDraftPromoteOpen(createdAt: string, now = Date.now()): boolean {
  const created = Date.parse(createdAt)
  return Number.isFinite(created) && now >= created && now - created <= SEEDANCE_DRAFT_TTL_MS
}

/** Smart duration (-1) is billed at the 15s cap, the same hold the preview already paid. */
export function seedanceChargedSeconds(durationSec: number | null | undefined, options: unknown): number {
  if (typeof durationSec === 'number' && durationSec > 0) return durationSec
  if (!options || typeof options !== 'object' || Array.isArray(options)) return 5
  const raw = (options as { duration?: unknown }).duration
  if (raw === -1) return 15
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
