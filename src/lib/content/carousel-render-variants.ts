import type { SupabaseClient } from '@supabase/supabase-js'
import { onContentEdited } from '@/lib/compliance/gate'
import {
  isCarouselRenderMethod,
  type CarouselRenderMethod,
} from '@/lib/content/format-intent'

export { isCarouselRenderMethod }
export type { CarouselRenderMethod }
export type StoredCarouselRenderMethod = Exclude<CarouselRenderMethod, 'compare'>
export type CarouselRenderVariantStatus = 'queued' | 'rendering' | 'pass' | 'needs_review' | 'failed'

export interface CarouselRenderVariant {
  id: string
  contentOutputId: string
  runId: string
  clientWorkspaceId: string
  method: StoredCarouselRenderMethod
  status: CarouselRenderVariantStatus
  attemptNumber: number
  isSelected: boolean
  imageUrls: string[]
  qaSnapshot: Record<string, unknown> | null
  renderMetadata: Record<string, unknown>
  model: string | null
  promptVersion: string | null
  createdAt: string
  updatedAt: string
}

/** Deployment compatibility: existing HTML/CSS rendering must survive until the hand-run migration lands. */
export function isMissingCarouselRenderVariantsSchema(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /content_render_variants|select_content_render_variant|schema cache|does not exist/i.test(message)
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function asUrls(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.length > 0) : []
}

export function mapCarouselRenderVariant(row: Record<string, unknown>): CarouselRenderVariant {
  return {
    id: String(row.id),
    contentOutputId: String(row.content_output_id),
    runId: String(row.run_id),
    clientWorkspaceId: String(row.client_workspace_id),
    method: row.method as StoredCarouselRenderMethod,
    status: row.status as CarouselRenderVariantStatus,
    attemptNumber: Number(row.attempt_number ?? 1),
    isSelected: row.is_selected === true,
    imageUrls: asUrls(row.image_urls),
    qaSnapshot: row.qa_snapshot == null ? null : asRecord(row.qa_snapshot),
    renderMetadata: asRecord(row.render_metadata),
    model: typeof row.model === 'string' ? row.model : null,
    promptVersion: typeof row.prompt_version === 'string' ? row.prompt_version : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  }
}

export async function nextCarouselRenderAttempt(
  client: SupabaseClient,
  contentOutputId: string,
  method: StoredCarouselRenderMethod,
): Promise<number> {
  const { data, error } = await client
    .from('content_render_variants')
    .select('attempt_number')
    .eq('content_output_id', contentOutputId)
    .eq('method', method)
    .order('attempt_number', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(`render variant attempt query failed: ${error.message}`)
  return Number((data as { attempt_number?: number } | null)?.attempt_number ?? 0) + 1
}

export async function createCarouselRenderVariant(params: {
  client: SupabaseClient
  contentOutputId: string
  runId: string
  clientWorkspaceId: string
  method: StoredCarouselRenderMethod
  status?: CarouselRenderVariantStatus
  promptVersion?: string
}): Promise<CarouselRenderVariant> {
  for (let retry = 0; retry < 3; retry++) {
    const attemptNumber = await nextCarouselRenderAttempt(params.client, params.contentOutputId, params.method)
    const { data, error } = await params.client
      .from('content_render_variants')
      .insert({
        content_output_id: params.contentOutputId,
        run_id: params.runId,
        client_workspace_id: params.clientWorkspaceId,
        method: params.method,
        status: params.status ?? 'rendering',
        attempt_number: attemptNumber,
        prompt_version: params.promptVersion ?? null,
      })
      .select('*')
      .single()
    if (!error && data) return mapCarouselRenderVariant(data as Record<string, unknown>)
    if (error?.code !== '23505' || retry === 2) {
      throw new Error(`render variant create failed: ${error?.message ?? 'missing row'}`)
    }
  }
  throw new Error('render variant create failed: attempt allocation exhausted')
}

export async function completeCarouselRenderVariant(params: {
  client: SupabaseClient
  variantId: string
  status: Extract<CarouselRenderVariantStatus, 'pass' | 'needs_review' | 'failed'>
  imageUrls: string[]
  qaSnapshot?: unknown
  renderMetadata?: Record<string, unknown>
  model?: string | null
}): Promise<CarouselRenderVariant> {
  const { data, error } = await params.client
    .from('content_render_variants')
    .update({
      status: params.status,
      image_urls: params.imageUrls,
      qa_snapshot: params.qaSnapshot ?? null,
      render_metadata: params.renderMetadata ?? {},
      model: params.model ?? null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', params.variantId)
    .select('*')
    .single()
  if (error || !data) throw new Error(`render variant update failed: ${error?.message ?? 'missing row'}`)
  return mapCarouselRenderVariant(data as Record<string, unknown>)
}

export async function selectCarouselRenderVariant(params: {
  client: SupabaseClient
  variantId: string
  contentOutputId: string
  actorUserId: string | null
}): Promise<void> {
  const { error } = await params.client.rpc('select_content_render_variant', { p_variant_id: params.variantId })
  if (error) throw new Error(`render variant selection failed: ${error.message}`)
  await onContentEdited(params.client, params.contentOutputId, params.actorUserId)
}

export async function listCarouselRenderVariants(
  client: SupabaseClient,
  contentOutputId: string,
): Promise<CarouselRenderVariant[]> {
  const { data, error } = await client
    .from('content_render_variants')
    .select('*')
    .eq('content_output_id', contentOutputId)
    .order('created_at', { ascending: false })
  if (error) {
    if (/content_render_variants|schema cache|does not exist/i.test(error.message)) return []
    throw new Error(`render variants query failed: ${error.message}`)
  }
  return ((data ?? []) as Record<string, unknown>[]).map(mapCarouselRenderVariant)
}
