import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { SlopRun } from './ad-slop'

/**
 * ENG-2266 — reads the saved AI check runs (`ad_check_runs`) in a date range for the staff-only slop
 * dashboard, with each run's ad template and video AI. Server only: call it with the service client
 * AFTER the `is_staff` gate. No paid calls: it only reads what earlier runs saved.
 */

export const SLOP_MAX_RUNS = 5000

export type SlopData =
  | { state: 'ok'; runs: SlopRun[]; truncated: boolean }
  | { state: 'not_set_up' | 'error'; runs: []; truncated: false }

/** Only a missing table means "not set up yet" (production before ENG-2015's migration). */
function isMissingTable(error: { code?: string | null; message?: string | null }): boolean {
  return error.code === '42P01' || error.code === 'PGRST205' || /does not exist|could not find the table/i.test(error.message ?? '')
}

const nextDay = (day: string) => {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

/** Runs created from the start of `fromDay` to the end of `toDay` (UTC). */
export async function loadSlopRuns(service: SupabaseClient, fromDay: string, toDay: string): Promise<SlopData> {
  const { data, error } = await service
    .from('ad_check_runs')
    .select('ad_test_video_id, result, created_at')
    .gte('created_at', `${fromDay}T00:00:00Z`)
    .lt('created_at', `${nextDay(toDay)}T00:00:00Z`)
    .order('created_at', { ascending: false })
    .limit(SLOP_MAX_RUNS + 1)
  if (error) {
    const missing = isMissingTable(error)
    console.error(`[ads/slop] check runs ${missing ? 'table is missing' : 'read failed'}:`, error.message)
    return { state: missing ? 'not_set_up' : 'error', runs: [], truncated: false }
  }
  const rows = (data ?? []) as Array<{ ad_test_video_id: string | null; result: unknown }>
  const truncated = rows.length > SLOP_MAX_RUNS
  const kept = rows.slice(0, SLOP_MAX_RUNS)

  // What each run was about: the test video's template, and the video AI that made its clip.
  const videoIds = [...new Set(kept.flatMap((r) => (r.ad_test_video_id ? [r.ad_test_video_id] : [])))]
  const videos = new Map<string, { template: string | null; generationId: string | null }>()
  const models = new Map<string, string | null>()
  if (videoIds.length > 0) {
    const { data: vs, error: vErr } = await service.from('ad_test_videos').select('id, template, video_generation_id').in('id', videoIds)
    if (vErr) console.error('[ads/slop] test videos read failed, templates show as unknown:', vErr.message)
    for (const v of (vs ?? []) as Array<{ id: string; template: string | null; video_generation_id: string | null }>) {
      videos.set(v.id, { template: v.template, generationId: v.video_generation_id })
    }
    const genIds = [...new Set([...videos.values()].flatMap((v) => (v.generationId ? [v.generationId] : [])))]
    if (genIds.length > 0) {
      const { data: gs, error: gErr } = await service.from('ai_video_generations').select('id, model, parent_video_id').in('id', genIds)
      if (gErr) console.error('[ads/slop] video reads failed, video AIs show as unknown:', gErr.message)
      const gens = (gs ?? []) as Array<{ id: string; model: string | null; parent_video_id: string | null }>
      // A captioned file points at its clean clip; the clean clip names the video AI that made it.
      const parentIds = [...new Set(gens.flatMap((g) => (g.parent_video_id ? [g.parent_video_id] : [])))]
      const parents = new Map<string, string | null>()
      if (parentIds.length > 0) {
        const { data: ps } = await service.from('ai_video_generations').select('id, model').in('id', parentIds)
        for (const p of (ps ?? []) as Array<{ id: string; model: string | null }>) parents.set(p.id, p.model)
      }
      for (const g of gens) models.set(g.id, (g.parent_video_id ? parents.get(g.parent_video_id) : null) ?? g.model)
    }
  }

  return {
    state: 'ok',
    truncated,
    runs: kept.map((r) => {
      const video = r.ad_test_video_id ? videos.get(r.ad_test_video_id) : undefined
      return {
        result: r.result,
        template: video?.template ?? null,
        videoModel: video?.generationId ? (models.get(video.generationId) ?? null) : null,
      }
    }),
  }
}
