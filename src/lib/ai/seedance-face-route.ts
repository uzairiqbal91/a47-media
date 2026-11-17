import type { SupabaseClient } from '@supabase/supabase-js'
import { formatUsageDollars, isSeedance25Model, seedanceOverflowCents } from '@/lib/usage/prices'

/**
 * Face overflow still uses one pool of 10.
 * Per-account stops (20 and 10) live in byteplus-accounts.
 * A full line goes to Higgsfield, then fal.
 */
export const BYTEPLUS_SEEDANCE_FACE_SLOTS = 10

/** Higgsfield jobs at once, shared with staff Studio. Customer overflow uses only the room left. */
export const HIGGSFIELD_SHARED_SLOTS = 20


export function seedanceFaceVendor(input: {
  hasFace: boolean
  isStaff: boolean
  activeSeedanceJobs: number
  activeStaffSeedanceJobs: number
  /** Jobs already running on Higgsfield, including staff Studio. Defaults to an empty line. */
  higgsfieldActive?: number
}): 'byteplus' | 'higgsfield' | 'fal' {
  if (!input.hasFace) return 'byteplus'
  if (input.activeSeedanceJobs < BYTEPLUS_SEEDANCE_FACE_SLOTS) return 'byteplus'
  if (input.isStaff && input.activeStaffSeedanceJobs < BYTEPLUS_SEEDANCE_FACE_SLOTS) return 'byteplus'
  if ((input.higgsfieldActive ?? 0) < HIGGSFIELD_SHARED_SLOTS) return 'higgsfield'
  return 'fal'
}

/** `cents` is usage in US cents (ENG-1142). */
export function overflowConfirmCopy(cents: number, vendor: 'higgsfield' | 'fal'): string {
  const place = vendor === 'higgsfield' ? 'Higgsfield' : 'fal'
  return `BytePlus is full. This video is ${formatUsageDollars(cents)} of usage on ${place}. Continue only if that price is OK.`
}

/** fal list prices (before tax), for cost recording. The usage price is in `@/lib/usage/prices`. */
export const FAL_SEEDANCE_20_USD_PER_SECOND = 0.3024
export const FAL_SEEDANCE_25_USD_PER_1K_TOKENS = 0.0214
/** fal bills 1080p Seedance 2.5 at a higher token rate than 480p / 720p (ENG-1390). */
export const FAL_SEEDANCE_25_1080P_USD_PER_1K_TOKENS = 0.0234

/** fal's list price for one overflow Seedance video, before tax (cost recording). */
export function falSeedanceProviderUsd(model: string, duration: number, resolution: string): number {
  // ENG-2134: a Flash overflow runs on fal's Seedance 2.5 (fal has no Flash endpoint).
  if (isSeedance25Model(model)) {
    const wide = resolution.toLowerCase() === '1080p'
    const tokens = (wide ? 1920 : 1280) * (wide ? 1080 : 720) * duration * 24 / 1024
    return (tokens / 1000) * (wide ? FAL_SEEDANCE_25_1080P_USD_PER_1K_TOKENS : FAL_SEEDANCE_25_USD_PER_1K_TOKENS)
  }
  return duration * FAL_SEEDANCE_20_USD_PER_SECOND
}

/** ENG-1142: usage cents for a Higgsfield or fal overflow (price list: 2.5 at 51.1¢ / $1.258 a second). */
export function falSeedanceOverflowCredits(model: string, duration: number, resolution: string): number {
  return seedanceOverflowCents(model, duration, resolution)
}

export function staffFaceJobsFirst<T>(rows: T[], isStaffFace: (row: T) => boolean): T[] {
  const staff: T[] = []
  const rest: T[] = []
  for (const row of rows) (isStaffFace(row) ? staff : rest).push(row)
  return [...staff, ...rest]
}

/** BytePlus price (usage cents) saved on an overflow row, so a freed slot can return exactly the extra. */
export function storedByteplusCreditCost(options: unknown): number | null {
  if (!options || typeof options !== 'object') return null
  const value = (options as Record<string, unknown>).byteplusCreditCost
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return null
  return value
}

/**
 * Credits to give back when an overflow video returns to BytePlus.
 * `0` means the extra was already returned. `null` means the cheap price was not saved.
 */
export function overflowCreditReturn(creditCost: number, byteplusCreditCost: number | null): number | null {
  if (byteplusCreditCost == null || byteplusCreditCost > creditCost) return null
  return creditCost - byteplusCreditCost
}

export interface SeedanceFaceClaim {
  vendor: 'byteplus' | 'higgsfield' | 'fal'
  /** Set only when this press took the BytePlus price. Holds the slot until the row exists. */
  claimId: string | null
}

/**
 * One locked decision for a face press. The database counts running Seedance jobs, face videos
 * already waiting at the BytePlus price, and claims from presses that have not inserted a row yet.
 * The press that commits first keeps the cheap price. A failed check returns null (do not charge).
 */
export async function claimSeedanceFaceSlot(
  client: SupabaseClient,
  publisherId: string,
  quantity: number,
): Promise<SeedanceFaceClaim | null> {
  const { data, error } = await client.rpc('claim_seedance_face_slot', {
    p_publisher_id: publisherId,
    p_quantity: quantity,
    p_byteplus_cap: BYTEPLUS_SEEDANCE_FACE_SLOTS,
    p_higgsfield_cap: HIGGSFIELD_SHARED_SLOTS,
  })
  if (error) return null
  const row = (Array.isArray(data) ? data[0] : data) as { vendor?: unknown; claim_id?: unknown } | null
  if (!row || (row.vendor !== 'byteplus' && row.vendor !== 'higgsfield' && row.vendor !== 'fal')) return null
  const claimId = typeof row.claim_id === 'string' ? row.claim_id : null
  if (row.vendor === 'byteplus' && claimId == null) return null
  return { vendor: row.vendor, claimId }
}

export async function releaseSeedanceFaceClaim(client: SupabaseClient, claimId: string): Promise<void> {
  const { error } = await client.rpc('release_seedance_face_claim', { p_claim_id: claimId })
  if (error) console.error('[seedance-face] claim release failed:', error.message)
}

export async function countByteplusSeedanceSlots(
  client: SupabaseClient,
): Promise<{ activeSeedanceJobs: number; activeStaffSeedanceJobs: number } | null> {
  const { data, error } = await client
    .from('ai_video_generations')
    .select('provider, model, publisher_id')
    .in('status', ['processing', 'downloading'])
  if (error || !data) return null
  const seedance = data.filter(row => row.provider === 'byteplus' && typeof row.model === 'string' && row.model.startsWith('seedance-2'))
  const ids = [...new Set(seedance.map(row => row.publisher_id).filter((id): id is string => typeof id === 'string'))]
  if (ids.length === 0) return { activeSeedanceJobs: seedance.length, activeStaffSeedanceJobs: 0 }
  const { data: publishers, error: staffError } = await client
    .from('publishers')
    .select('id, is_staff')
    .in('id', ids)
  if (staffError || !publishers) return null
  const staffIds = new Set(publishers.filter(row => row.is_staff === true).map(row => row.id))
  return {
    activeSeedanceJobs: seedance.length,
    activeStaffSeedanceJobs: seedance.filter(row => staffIds.has(row.publisher_id)).length,
  }
}

/** Higgsfield slots in use: customer overflow rows plus staff Studio jobs already sent. */
export async function countHiggsfieldActive(client: SupabaseClient): Promise<number | null> {
  const [videos, studio] = await Promise.all([
    client
      .from('ai_video_generations')
      .select('id', { count: 'exact', head: true })
      .eq('provider', 'higgsfield')
      .in('status', ['processing', 'downloading']),
    client
      .from('studio_generations')
      .select('id', { count: 'exact', head: true })
      .in('status', ['rendering', 'saving', 'unconfirmed']),
  ])
  if (videos.error || studio.error) return null
  return (videos.count ?? 0) + (studio.count ?? 0)
}

/**
 * ENG-1688: BytePlus has no room for a new portrait asset, so a face video cannot run there
 * even when its video line has slots. Same order as a full line: Higgsfield while it has
 * room, then fal. Null when the Higgsfield count cannot be read (do not charge).
 */
export async function overflowVendorWhenByteplusFull(client: SupabaseClient): Promise<'higgsfield' | 'fal' | null> {
  const active = await countHiggsfieldActive(client)
  if (active === null) return null
  return active < HIGGSFIELD_SHARED_SLOTS ? 'higgsfield' : 'fal'
}
