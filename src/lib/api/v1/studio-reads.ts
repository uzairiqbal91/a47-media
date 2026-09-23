import type { createServiceClient } from '@/lib/supabase/server'
import type { DeskReadResult } from '@/lib/api/v1/desk-read-schemas'
import {
  studioJobEstimateSchema,
  studioJobStatusSchema,
  type StudioJobEstimate,
  type StudioJobStatus,
} from '@/lib/api/v1/studio-read-schemas'
import { catalogueModel, findFeaturedModel, previewUsd, type StudioOptions } from '@/lib/studio/models'
import type { StudioInput, StudioKind } from '@/lib/studio/types'

/**
 * ENG-738 Studio reads. No writes.
 *
 * Tables: `studio_generations` (status + stored options), `studio_assets`
 * (output path only), `studio_settings` (team USD cap). Paths point at the
 * private `studio` bucket; this module does not upload, sign, or download.
 * Price is `previewUsd` (composer list price). No provider HTTP.
 */

type ServiceClient = Awaited<ReturnType<typeof createServiceClient>>

/** Same fallback as `loadSettings` when the settings row is absent. Not publisher credits. */
const DEFAULT_DAILY_CAP_USD = 50

function optionsOf(raw: unknown): StudioOptions {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: StudioOptions = {}
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      out[key] = value
    }
  }
  return out
}

function inputsOf(raw: unknown): StudioInput[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const row = item as { assetId?: unknown; role?: unknown }
    if (typeof row.assetId !== 'string') return []
    const role = row.role === 'start' || row.role === 'end' || row.role === 'reference' ? row.role : 'reference'
    return [{ assetId: row.assetId, role }]
  })
}

function kindOf(raw: string): StudioKind {
  return raw === 'image' ? 'image' : 'video'
}

/** Local list price for a stored job. Calls `previewUsd` only. */
function previewUsdForStoredJob(row: {
  model_id: string
  endpoint: string
  kind: string
  options: unknown
  inputs: unknown
}): number {
  const featured = findFeaturedModel(row.model_id)
  const model =
    featured ??
    catalogueModel(
      row.model_id.startsWith('catalogue:') ? row.model_id.slice('catalogue:'.length) : row.endpoint,
      row.endpoint,
      kindOf(row.kind),
      [],
    )
  return previewUsd(model, optionsOf(row.options), inputsOf(row.inputs))
}

export async function readStudioJobStatus(
  supabase: ServiceClient,
  jobId: string,
): Promise<DeskReadResult<StudioJobStatus>> {
  const { data, error } = await supabase
    .from('studio_generations')
    .select(
      'id, status, kind, model_id, endpoint, created_by, created_at, submitted_at, completed_at, error_message, cost_estimate_usd',
    )
    .eq('id', jobId)
    .maybeSingle()

  if (error) {
    console.error('[api/v1] studio job lookup failed', error)
    return { ok: false, reason: 'server_error' }
  }
  if (!data) return { ok: false, reason: 'not_found' }

  const { data: assets, error: assetsError } = await supabase
    .from('studio_assets')
    .select('id, kind, storage_path')
    .eq('generation_id', jobId)

  if (assetsError) {
    console.error('[api/v1] studio asset lookup failed', assetsError)
    return { ok: false, reason: 'server_error' }
  }

  const parsed = studioJobStatusSchema.safeParse({
    id: data.id,
    status: data.status,
    kind: data.kind,
    model_id: data.model_id,
    endpoint: data.endpoint,
    created_by: data.created_by,
    created_at: data.created_at,
    submitted_at: data.submitted_at,
    completed_at: data.completed_at,
    error_message: data.error_message,
    cost_estimate_usd: Number(data.cost_estimate_usd),
    assets: (assets ?? []).map((asset) => ({
      id: asset.id,
      kind: asset.kind,
      storage_path: asset.storage_path,
    })),
  })
  if (!parsed.success) {
    console.error('[api/v1] studio job status failed output schema', parsed.error)
    return { ok: false, reason: 'server_error' }
  }
  return { ok: true, data: parsed.data }
}

export async function readStudioJobEstimate(
  supabase: ServiceClient,
  jobId: string,
): Promise<DeskReadResult<StudioJobEstimate>> {
  const { data, error } = await supabase
    .from('studio_generations')
    .select('id, model_id, endpoint, kind, options, inputs')
    .eq('id', jobId)
    .maybeSingle()

  if (error) {
    console.error('[api/v1] studio estimate lookup failed', error)
    return { ok: false, reason: 'server_error' }
  }
  if (!data) return { ok: false, reason: 'not_found' }

  const { data: settings, error: settingsError } = await supabase
    .from('studio_settings')
    .select('daily_cap_usd')
    .eq('id', 1)
    .maybeSingle()

  if (settingsError) {
    console.error('[api/v1] studio settings lookup failed', settingsError)
    return { ok: false, reason: 'server_error' }
  }

  const parsed = studioJobEstimateSchema.safeParse({
    id: data.id,
    usd: previewUsdForStoredJob(data),
    daily_cap_usd: settings ? Number(settings.daily_cap_usd) : DEFAULT_DAILY_CAP_USD,
  })
  if (!parsed.success) {
    console.error('[api/v1] studio estimate failed output schema', parsed.error)
    return { ok: false, reason: 'server_error' }
  }
  return { ok: true, data: parsed.data }
}
