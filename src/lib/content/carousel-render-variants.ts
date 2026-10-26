import type { SupabaseClient } from '@supabase/supabase-js'
import { onContentEdited } from '@/lib/compliance/gate'
import { appendPieceVersion, readPieceLogSnapshot, resolveCreator } from '@/lib/content/content-log'
import {
  isCarouselRenderMethod,
  type CarouselRenderMethod,
} from '@/lib/content/format-intent'
import { syncStyleChoiceWithSelection } from '@/lib/content/run-metadata-merge'
import { postgrestErrorText } from '@/lib/supabase/pg-errors'

export { isCarouselRenderMethod }
export type { CarouselRenderMethod }
/** Retained as a distinct name because it states an intent the alias alone does not: every render
 *  method is now also a stored one. It stopped being an `Exclude` when `compare` was removed. */
export type StoredCarouselRenderMethod = CarouselRenderMethod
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

/**
 * POSITION-ALIGNED. Empty strings are intentional gaps for withheld slides (ENG-454).
 *
 * `select_content_render_variant` and the review panel both pair by index. Filtering '' out here
 * compacted the array on every read — so PR #777's write-path fix still shifted in the detail API,
 * regenerate-slide, and Canva prep the moment a row was mapped. Non-strings become '' so length
 * (and therefore position) is preserved even on a corrupt row.
 */
function asUrls(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map((item) => (typeof item === 'string' ? item : ''))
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
  id?: string
  contentOutputId: string
  runId: string
  clientWorkspaceId: string
  method: StoredCarouselRenderMethod
  status?: CarouselRenderVariantStatus
  promptVersion?: string
}): Promise<CarouselRenderVariant> {
  if (params.id) {
    const { data: existing, error: existingError } = await params.client
      .from('content_render_variants')
      .select('*')
      .eq('id', params.id)
      .eq('content_output_id', params.contentOutputId)
      .eq('client_workspace_id', params.clientWorkspaceId)
      .maybeSingle()
    if (existingError) throw new Error(`render variant resume failed: ${existingError.message}`)
    if (existing) return mapCarouselRenderVariant(existing as Record<string, unknown>)
  }
  for (let retry = 0; retry < 3; retry++) {
    const attemptNumber = await nextCarouselRenderAttempt(params.client, params.contentOutputId, params.method)
    const { data, error } = await params.client
      .from('content_render_variants')
      .insert({
        ...(params.id ? { id: params.id } : {}),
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
    if (error?.code === '23505' && params.id) {
      const { data: existing, error: existingError } = await params.client
        .from('content_render_variants')
        .select('*')
        .eq('id', params.id)
        .eq('content_output_id', params.contentOutputId)
        .eq('client_workspace_id', params.clientWorkspaceId)
        .eq('method', params.method)
        .maybeSingle()
      if (existingError) throw new Error(`render variant resume failed: ${existingError.message}`)
      if (existing) return mapCarouselRenderVariant(existing as Record<string, unknown>)
      throw new Error('render variant id already belongs to another render')
    }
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

/**
 * Patch one or more top-level metadata keys without re-settling the render variant.
 *
 * Editable-export preparation happens after a variant is complete and can overlap with UI reads or
 * a retry. A blind update would replace renderer/model/reference metadata written by the render.
 * The updated_at compare makes the read/merge/write optimistic; a conflicting writer causes a
 * bounded retry with the new metadata instead of silent data loss.
 */
export async function patchCarouselRenderVariantMetadata(params: {
  client: SupabaseClient
  variantId: string
  patch: Record<string, unknown>
  retries?: number
}): Promise<CarouselRenderVariant> {
  const result = await updateCarouselRenderVariantMetadataIf({
    client: params.client,
    variantId: params.variantId,
    retries: params.retries,
    buildPatch: () => params.patch,
  })
  return result.variant
}

export async function updateCarouselRenderVariantMetadataIf(params: {
  client: SupabaseClient
  variantId: string
  buildPatch: (current: CarouselRenderVariant) => Record<string, unknown> | null
  retries?: number
}): Promise<{ variant: CarouselRenderVariant; applied: boolean }> {
  const retries = Math.max(1, params.retries ?? 4)
  for (let attempt = 0; attempt < retries; attempt += 1) {
    const { data: current, error: loadError, status: loadStatus } = await params.client
      .from('content_render_variants')
      .select('*')
      .eq('id', params.variantId)
      .maybeSingle()
    if (loadError) throw new Error(`render variant metadata load failed: ${postgrestErrorText(loadError, loadStatus)}`)
    if (!current) throw new Error('render variant metadata load failed: missing row')

    const row = current as Record<string, unknown>
    const mapped = mapCarouselRenderVariant(row)
    const patch = params.buildPatch(mapped)
    if (!patch) return { variant: mapped, applied: false }
    const updatedAt = String(row.updated_at)
    const nextMetadata = { ...asRecord(row.render_metadata), ...patch }
    const nextUpdatedAt = new Date().toISOString()
    const { data: updated, error: updateError, status: updateStatus } = await params.client
      .from('content_render_variants')
      .update({ render_metadata: nextMetadata, updated_at: nextUpdatedAt })
      .eq('id', params.variantId)
      .eq('updated_at', updatedAt)
      .select('*')
      .maybeSingle()
    if (updateError) throw new Error(`render variant metadata patch failed: ${postgrestErrorText(updateError, updateStatus)}`)
    if (updated) return { variant: mapCarouselRenderVariant(updated as Record<string, unknown>), applied: true }
  }
  throw new Error('render variant metadata patch conflicted too many times')
}

async function selectedVariantId(client: SupabaseClient, contentOutputId: string): Promise<string | null> {
  const { data, error } = await client
    .from('content_render_variants')
    .select('id')
    .eq('content_output_id', contentOutputId)
    .eq('is_selected', true)
    .maybeSingle()
  if (error) {
    console.warn('[content-log] could not read the selected render:', error.message)
    return null
  }
  const id = data && typeof data === 'object' ? (data as { id?: unknown }).id : null
  return typeof id === 'string' ? id : null
}

async function versionChangeLabel(client: SupabaseClient, variantId: string): Promise<string> {
  const { data } = await client
    .from('content_render_variants')
    .select('render_metadata')
    .eq('id', variantId)
    .maybeSingle()
  const metadata = data && typeof data === 'object' ? (data as { render_metadata?: unknown }).render_metadata : null
  const record = metadata && typeof metadata === 'object' && !Array.isArray(metadata)
    ? metadata as Record<string, unknown>
    : null
  const index = typeof record?.edited_slide_index === 'number' ? record.edited_slide_index : null
  if (index != null && index >= 0) return `Changed slide ${index + 1}.`
  return 'A new version of this piece was selected.'
}

export async function selectCarouselRenderVariant(params: {
  client: SupabaseClient
  variantId: string
  contentOutputId: string
  actorUserId: string | null
}): Promise<void> {
  const selectedId = await selectedVariantId(params.client, params.contentOutputId)
  const replacing = Boolean(selectedId && selectedId !== params.variantId)
  const logBefore = replacing
    ? await readPieceLogSnapshot(params.client, params.contentOutputId).catch(() => null)
    : null
  const { error } = await params.client.rpc('select_content_render_variant', { p_variant_id: params.variantId })
  if (error) throw new Error(`render variant selection failed: ${error.message}`)
  // ENG-1547 — the piece's stored style choice follows the version now on screen (a switch, or the
  // version a switch replaced), whether the render selected it or a person did.
  try {
    await syncStyleChoiceWithSelection(params.client, params.variantId)
  } catch (syncError) {
    console.warn('[style-choice] selected version, but the stored choice was not updated:', syncError instanceof Error ? syncError.message : syncError)
  }
  try {
    await onContentEdited(params.client, params.contentOutputId, params.actorUserId)
  } catch (editError) {
    console.warn('[content-log] compliance edit hook failed after the selection:', editError instanceof Error ? editError.message : editError)
  }
  if (!replacing || !logBefore) return
  const maker = await resolveCreator(params.client, params.actorUserId).catch(() => ({
    createdBy: 'The agent' as const,
    createdByKind: 'agent' as const,
  }))
  await appendPieceVersion(params.client, logBefore, {
    createdBy: maker.createdBy,
    createdByKind: maker.createdByKind,
    changed: await versionChangeLabel(params.client, params.variantId),
    key: `variant:${params.variantId}`,
    ...(selectedId ? { previousVariantId: selectedId } : {}),
  })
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
