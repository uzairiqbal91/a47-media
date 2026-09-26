import type { SupabaseClient } from '@supabase/supabase-js'

/** Real BytePlus Seedance slots. The app cap stays 200 until ENG-676. */
export const BYTEPLUS_SEEDANCE_FACE_SLOTS = 10

const FAL_SEEDANCE_20_USD_PER_SECOND = 0.3024
const FAL_SEEDANCE_25_USD_PER_1K_TOKENS = 0.0214
const SEEDANCE_20_CREDIT_BUDGET_USD = 0.1169
const SEEDANCE_25_CREDIT_BUDGET_USD = 0.12525

export function seedanceFaceVendor(input: {
  hasFace: boolean
  isStaff: boolean
  activeSeedanceJobs: number
  activeStaffSeedanceJobs: number
}): 'byteplus' | 'fal' {
  if (!input.hasFace) return 'byteplus'
  if (input.activeSeedanceJobs < BYTEPLUS_SEEDANCE_FACE_SLOTS) return 'byteplus'
  if (input.isStaff && input.activeStaffSeedanceJobs < BYTEPLUS_SEEDANCE_FACE_SLOTS) return 'byteplus'
  return 'fal'
}

/** Credits for a fal overflow. 5s 720p is 13 on Seedance 2.0 and 19 on 2.5. */
export function falSeedanceOverflowCredits(model: string, duration: number, resolution: string): number {
  if (model === 'seedance-2-5') {
    const wide = resolution.toLowerCase() === '1080p'
    const tokens = (wide ? 1920 : 1280) * (wide ? 1080 : 720) * duration * 24 / 1024
    return Math.max(1, Math.ceil((tokens / 1000) * FAL_SEEDANCE_25_USD_PER_1K_TOKENS / SEEDANCE_25_CREDIT_BUDGET_USD))
  }
  return Math.max(1, Math.ceil(duration * FAL_SEEDANCE_20_USD_PER_SECOND / SEEDANCE_20_CREDIT_BUDGET_USD))
}

export function staffFaceJobsFirst<T>(rows: T[], isStaffFace: (row: T) => boolean): T[] {
  const staff: T[] = []
  const rest: T[] = []
  for (const row of rows) (isStaffFace(row) ? staff : rest).push(row)
  return [...staff, ...rest]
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
