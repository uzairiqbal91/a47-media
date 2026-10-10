import type { SupabaseClient } from '@supabase/supabase-js'
import { dispatchSeedreamLayerJobSafely } from './seedream-layer-dispatch'
import { SEEDREAM_LAYER_MAX_RESERVED_CREDITS } from './seedream-layer-pricing'
import { assertSeedreamLayerRuntimeSafe } from './seedream-layer-runtime'
import {
  clientOutOfUsageError,
  resolveWorkspaceMediaPayer,
  type WorkspaceMediaPayer,
} from '@/lib/usage/workspace-media-payer'

export { SEEDREAM_LAYER_MAX_RESERVED_CREDITS }

export type SeedreamLayerJobSize = 'auto' | '1K' | '1.5K' | '2K'

export type SeedreamLayerJobStatus =
  | 'queued'
  | 'processing'
  | 'provider_unknown'
  | 'persisting'
  | 'ready'
  | 'persistence_incomplete'
  | 'failed'
  | 'expired'

export type SeedreamLayerJobSummary = {
  id: string
  status: SeedreamLayerJobStatus
  prompt: string | null
  size: SeedreamLayerJobSize
  expected_asset_count: number | null
  error_message: string | null
  created_at: string
  completed_at: string | null
  billing: {
    status: 'reserved' | 'reconciliation_required' | 'charged' | 'released'
    credits_charged: number | null
  } | null
}

export type QueuedSeedreamLayerJob = {
  id: string
  status: SeedreamLayerJobStatus
  size: SeedreamLayerJobSize
  created_at: string
  reused: boolean
}

export function describeSeedreamLayerJobStatus(status: SeedreamLayerJobStatus): string {
  if (status === 'ready') return 'The private layer bundle is ready.'
  if (status === 'provider_unknown') {
    return 'The provider outcome is unknown. Usage remains held for human reconciliation; do not retry automatically.'
  }
  if (status === 'failed' || status === 'expired') {
    return `Layer decomposition is ${status}. A person may deliberately start another split.`
  }
  return 'Layer decomposition is queued in the background. It is not ready yet.'
}

type SeedreamLayerJobListInput = {
  sourceKind: 'ai_image' | 'carousel_slide'
  sourceImageGenerationId?: string
  sourceVariantId?: string
  sourceSlideNumber?: number
  decompositionId?: string
  limit?: number
}

type QueueSeedreamLayerJobInput = {
  publisherId: string
  sourceKind: 'ai_image' | 'carousel_slide'
  sourceImageGenerationId?: string
  sourceVariantId?: string
  sourceSlideNumber?: number
  workspaceId?: string
  sourceImageUrl: string
  prompt?: string
  size: SeedreamLayerJobSize
  requestKey: string
  /** The chat turn that asked for it, when there is one (a staff "Run on A47" choice applies). */
  taskId?: string | null
}

/**
 * Atomically creates a decomposition job and reserves its maximum credit charge.
 * `requestKey` is stable for a UI submission or durable agent effect, so a lost
 * HTTP/effect response cannot reserve a second bundle when the caller retries.
 */
export async function queueSeedreamLayerJob(
  client: SupabaseClient,
  input: QueueSeedreamLayerJobInput,
): Promise<QueuedSeedreamLayerJob> {
  // Fail before reserving credits if a local/preview runtime is pointed at production (or vice
  // versa). This guard belongs at the shared queue boundary so UI and Mission Control cannot drift.
  assertSeedreamLayerRuntimeSafe()
  // ENG-1152 — a workspace's split stays owned by the acting human; the workspace's client account
  // pays when it is the one paying (ENG-1144). Omitted when the owner pays, so that call is unchanged.
  const payer: WorkspaceMediaPayer | null = input.workspaceId
    ? await resolveWorkspaceMediaPayer(client, {
      workspaceId: input.workspaceId,
      ownerId: input.publisherId,
      taskId: input.taskId,
    })
    : null
  const { data, error } = await client.rpc('queue_image_layer_decomposition', {
    ...(payer?.billingPublisherId ? { p_billing_publisher_id: payer.billingPublisherId } : {}),
    p_publisher_id: input.publisherId,
    p_source_kind: input.sourceKind,
    p_source_image_generation_id: input.sourceImageGenerationId ?? null,
    p_source_variant_id: input.sourceVariantId ?? null,
    p_source_slide_number: input.sourceSlideNumber ?? null,
    p_workspace_id: input.workspaceId ?? null,
    p_source_image_url: input.sourceImageUrl,
    p_prompt: input.prompt?.trim() || null,
    p_size: input.size,
    p_request_key: input.requestKey,
  })
  if (error) throw await clientOutOfUsageError(client, payer, error.message, 'a carousel layer split')
  const row = Array.isArray(data) ? data[0] : data
  if (!row?.id) throw new Error('Layer decomposition queue returned no job')
  const job = row as QueuedSeedreamLayerJob
  await dispatchSeedreamLayerJobSafely(client, job.id)
  return job
}

export async function listSeedreamLayerJobs(
  client: SupabaseClient,
  input: SeedreamLayerJobListInput,
): Promise<SeedreamLayerJobSummary[]> {
  const limit = Math.min(Math.max(input.limit ?? 20, 1), 20)
  let query = client
    .from('image_layer_decompositions')
    .select('id,status,prompt,size,expected_asset_count,error_message,created_at,completed_at')
    .eq('source_kind', input.sourceKind)

  if (input.sourceKind === 'ai_image') {
    query = query.eq('source_image_generation_id', input.sourceImageGenerationId ?? '')
  } else {
    query = query
      .eq('source_variant_id', input.sourceVariantId ?? '')
      .eq('source_slide_number', input.sourceSlideNumber ?? 0)
  }
  if (input.decompositionId) query = query.eq('id', input.decompositionId)

  const { data, error } = await query
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) throw new Error(`Failed to read saved layers: ${error.message}`)

  const jobs = (data ?? []) as Omit<SeedreamLayerJobSummary, 'billing'>[]
  if (jobs.length === 0) return []

  const { data: billingRows, error: billingError } = await client
    .from('image_layer_billing')
    .select('decomposition_id,status,credits_charged')
    .in('decomposition_id', jobs.map(job => job.id))
  if (billingError) throw new Error(`Failed to read layer billing: ${billingError.message}`)

  const billingByJob = new Map((billingRows ?? []).map(row => [row.decomposition_id, {
    status: row.status,
    credits_charged: row.credits_charged,
  }]))
  return jobs.map(job => ({
    ...job,
    billing: billingByJob.get(job.id) ?? null,
  })) as SeedreamLayerJobSummary[]
}

export async function queueCarouselSlideLayerJob(input: {
  client: SupabaseClient
  publisherId: string
  workspaceId: string
  contentOutputId: string
  sourceVariantId: string
  slideNumber: number
  prompt?: string
  size: SeedreamLayerJobSize
  requestKey: string
  taskId?: string | null
}): Promise<QueuedSeedreamLayerJob> {
  const { data, error } = await input.client
    .from('content_render_variants')
    .select('id,content_output_id,client_workspace_id,image_urls,status')
    .eq('id', input.sourceVariantId)
    .eq('content_output_id', input.contentOutputId)
    .eq('client_workspace_id', input.workspaceId)
    .in('status', ['pass', 'needs_review'])
    .maybeSingle()
  if (error) throw new Error(`Could not verify the carousel render: ${error.message}`)
  if (!data) throw new Error('Completed carousel render variant was not found')

  const urls = Array.isArray(data.image_urls) ? data.image_urls : []
  const sourceImageUrl = urls[input.slideNumber - 1]
  if (typeof sourceImageUrl !== 'string' || !sourceImageUrl.trim()) {
    throw new Error(`Slide ${input.slideNumber} has no image to decompose`)
  }

  return await queueSeedreamLayerJob(input.client, {
    publisherId: input.publisherId,
    workspaceId: input.workspaceId,
    sourceKind: 'carousel_slide',
    sourceVariantId: input.sourceVariantId,
    sourceSlideNumber: input.slideNumber,
    sourceImageUrl,
    prompt: input.prompt,
    size: input.size,
    requestKey: input.requestKey,
    taskId: input.taskId,
  })
}
