import type { SupabaseClient } from '@supabase/supabase-js'

import type { AiImageGeneration } from '@/lib/ai/ai-image-models'
import {
  buildSeedreamCarouselEditPrompt,
  seedreamBoundingBoxSelectionSchema,
  seedreamEditInstruction,
  seedreamEditSelectionSchema,
  type SeedreamBoundingBoxSelection,
  type SeedreamEditSelection,
} from '@/lib/content/carousel-seedream-edit'
import { CAROUSEL_RENDER_HEIGHT } from '@/lib/content/carousel-render-contract'
import { probedCarouselFrameHeight } from '@/lib/content/carousel-slide-canvas'
import { seedreamSizeFor } from '@/lib/content/graphic-canvas'
import { readVariantCanvas, variantCanvasIsStored } from '@/lib/content/variant-canvas'
import { clientOutOfUsageError, resolveWorkspaceMediaPayer } from '@/lib/usage/workspace-media-payer'
import { dispatchSeedreamImageEditSafely } from './seedream-image-edit-dispatch'
import { assertSeedreamLayerRuntimeSafe } from './seedream-layer-runtime'
import { requireSeedreamTargetedEditApiKey } from './seedream-targeted-edit'
import { namesForeignObject } from '@/lib/storage/owned-media-url'
import { checkGuestPictureSource } from '@/lib/workspace/guest-own-account'

/**
 * ENG-2012 — a multi-area edit stores its notes, numbered, as the instruction; every other edit
 * stores the instruction it was given. Checked here so a bad request fails before any usage hold.
 */
function storedSeedreamEditInstruction(selection: SeedreamEditSelection, requested: string): string {
  const instruction = seedreamEditInstruction(selection, requested)
  if (instruction.length < 3 || instruction.length > 1_000) {
    throw new Error('Edit instruction must be between 3 and 1,000 characters.')
  }
  return instruction
}

type AiImageEditResultImage = Pick<AiImageGeneration, 'id' | 'image_url'>

/**
 * ENG-732 — the one lookup a targeted edit is allowed to start from, with an error that names the
 * way out. The model called this with a mismatched output/variant pair (prod, Myco, 2026-09-19)
 * and the old refusal — "Only a completed AI + references carousel can be edited." — named neither
 * id, so it gave up and told the operator the edit was "not possible". The refusal now says which
 * variant of that piece IS editable, so the next call can be right.
 */
export async function resolveEditableCarouselVariant(
  client: SupabaseClient,
  input: { workspaceId: string; contentOutputId: string; sourceVariantId: string },
): Promise<{ id: string; image_urls: unknown; status: string; method: string; render_metadata: unknown }> {
  const { data: variant, error } = await client.from('content_render_variants')
    .select('id,image_urls,status,method,render_metadata')
    .eq('id', input.sourceVariantId)
    .eq('content_output_id', input.contentOutputId)
    .eq('client_workspace_id', input.workspaceId)
    .eq('method', 'ai_reference')
    .in('status', ['pass', 'needs_review'])
    .maybeSingle()
  if (error) throw new Error(`Could not verify the carousel render: ${error.message}`)
  if (variant) return variant as { id: string; image_urls: unknown; status: string; method: string; render_metadata: unknown }
  const { data: selected } = await client.from('content_render_variants')
    .select('id')
    .eq('content_output_id', input.contentOutputId)
    .eq('client_workspace_id', input.workspaceId)
    .eq('method', 'ai_reference')
    .in('status', ['pass', 'needs_review'])
    .order('is_selected', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const editable = (selected as { id?: string } | null)?.id
  throw new Error(
    editable
      ? `Variant ${input.sourceVariantId} is not a completed AI + references render of piece ${input.contentOutputId}. The editable render of that piece is variant ${editable} — call edit_carousel_image again with variant_id "${editable}".`
      : `Piece ${input.contentOutputId} has no completed AI + references render in this workspace, so there is nothing to edit yet.`,
  )
}

/** The sentence a 3:4 deck, or a slide that cannot be read, returns. Nothing was queued or painted. */
export const CAROUSEL_EDIT_SHAPE_REFUSAL = 'This carousel was made at a different shape, so one slide cannot be edited without mixing the two shapes. Nothing was changed.'

/**
 * Null when the deck is already 4:5, or its saved size is a real canvas (a Graphic stays its own shape).
 * Otherwise the refusal sentence. A missing size is read from the first slide, never assumed to be 1350.
 */
export async function carouselEditFrameRefusal(variant: {
  render_metadata: unknown
  image_urls: unknown
}): Promise<string | null> {
  const metadata = variant.render_metadata && typeof variant.render_metadata === 'object'
    ? variant.render_metadata as Record<string, unknown>
    : null
  if (variantCanvasIsStored(metadata)) return null
  const urls = Array.isArray(variant.image_urls) ? variant.image_urls : []
  const first = typeof urls[0] === 'string' && urls[0] ? urls[0] : null
  const probed = first ? await probedCarouselFrameHeight(first) : null
  return probed === CAROUSEL_RENDER_HEIGHT ? null : CAROUSEL_EDIT_SHAPE_REFUSAL
}

export async function queueCarouselSeedreamImageEdit(input: {
  client: SupabaseClient
  publisherId: string
  workspaceId: string
  contentOutputId: string
  sourceVariantId: string
  slideNumber: number
  instruction: string
  selection: SeedreamEditSelection
  protectedAreas: SeedreamBoundingBoxSelection[]
  requestKey: string
  /** The chat turn that asked for it, when there is one (a staff "Run on A47" choice applies). */
  taskId?: string | null
}) {
  assertSeedreamLayerRuntimeSafe()
  requireSeedreamTargetedEditApiKey()
  const selection = seedreamEditSelectionSchema.parse(input.selection)
  const instruction = storedSeedreamEditInstruction(selection, input.instruction)
  const protectedAreas = input.protectedAreas.map(area => seedreamBoundingBoxSelectionSchema.parse(area))
  const variant = await resolveEditableCarouselVariant(input.client, {
    workspaceId: input.workspaceId,
    contentOutputId: input.contentOutputId,
    sourceVariantId: input.sourceVariantId,
  })
  const metadata = variant.render_metadata && typeof variant.render_metadata === 'object'
    ? variant.render_metadata as Record<string, unknown>
    : null
  const frameRefusal = await carouselEditFrameRefusal(variant)
  if (frameRefusal) throw new Error(frameRefusal)
  const sourceUrl = Array.isArray(variant.image_urls) ? variant.image_urls[input.slideNumber - 1] : null
  if (typeof sourceUrl !== 'string' || !sourceUrl) throw new Error(`Slide ${input.slideNumber} has no editable image.`)
  const prompt = buildSeedreamCarouselEditPrompt({ selection, instruction, protectedAreas })
  // ENG-1152 — the edit stays owned by the acting human; the workspace's client account pays when
  // it is the one paying (ENG-1144). Omitted when the owner pays, so that call is unchanged.
  const payer = await resolveWorkspaceMediaPayer(input.client, {
    workspaceId: input.workspaceId,
    ownerId: input.publisherId,
    taskId: input.taskId,
  })
  const { data, error: queueError } = await input.client.rpc('queue_seedream_image_edit', {
    ...(payer.billingPublisherId ? { p_billing_publisher_id: payer.billingPublisherId } : {}),
    p_publisher_id: input.publisherId,
    p_workspace_id: input.workspaceId,
    p_source_kind: 'carousel_slide',
    p_source_image_generation_id: null,
    p_source_variant_id: input.sourceVariantId,
    p_source_slide_number: input.slideNumber,
    p_source_image_url: sourceUrl,
    p_instruction: instruction,
    p_selection: selection,
    p_protected_areas: protectedAreas,
    // ENG-708 — the size is the picture's own canvas: a 1:1 or 9:16 Graphic edited at 1080x1350
    // would come back as a centre-cropped 4:5 of itself. Carousel slides read 1080x1350 as before.
    p_size: seedreamSizeFor(readVariantCanvas(metadata)),
    p_request_key: input.requestKey,
  })
  if (queueError) throw await clientOutOfUsageError(input.client, payer, queueError.message, 'a carousel image edit')
  const row = Array.isArray(data) ? data[0] : data
  if (!row?.id) throw new Error('Seedream edit queue returned no job.')
  await dispatchSeedreamImageEditSafely(input.client, String(row.id))
  return {
    ...row,
    source_variant_id: input.sourceVariantId,
    source_slide_number: input.slideNumber,
    instruction,
    selection,
    protected_areas: protectedAreas,
    result_variant_id: null,
    error_code: null,
    error_message: null,
    completed_at: null,
    prompt,
  }
}

export async function queueAiImageSeedreamEdit(input: {
  client: SupabaseClient
  publisherId: string
  sourceImageGenerationId: string
  instruction: string
  selection: SeedreamEditSelection
  protectedAreas: SeedreamBoundingBoxSelection[]
  requestKey: string
}) {
  assertSeedreamLayerRuntimeSafe()
  requireSeedreamTargetedEditApiKey()
  const selection = seedreamEditSelectionSchema.parse(input.selection)
  const instruction = storedSeedreamEditInstruction(selection, input.instruction)
  const protectedAreas = input.protectedAreas.map((area) => seedreamBoundingBoxSelectionSchema.parse(area))
  const { data: source, error } = await input.client.from('ai_image_generations')
    .select('id,status,image_url')
    .eq('id', input.sourceImageGenerationId)
    .eq('publisher_id', input.publisherId)
    .eq('status', 'completed')
    .is('deleted_at', null)
    .maybeSingle()
  if (error) throw new Error(`Could not verify the source image: ${error.message}`)
  // ENG-2367: `image_url` is the owner's to edit and the server signs what it names, so it must be their own file.
  if (!source?.image_url || namesForeignObject(source.image_url, input.publisherId)) {
    throw new Error('Only a completed image you own can be edited.')
  }
  // ENG-2365: read and checked here, beside the queue call, so the address cannot change in between.
  const guest = await checkGuestPictureSource(input.client, input.publisherId, source.image_url)
  if (guest === 'unknown') throw new Error('We could not check your access just now. Please try again in a moment.')
  if (guest === 'refused') throw new Error('Only a completed image you own can be edited.')
  const prompt = buildSeedreamCarouselEditPrompt({ selection, instruction, protectedAreas })
  const { data, error: queueError } = await input.client.rpc('queue_seedream_image_edit', {
    p_publisher_id: input.publisherId,
    p_workspace_id: null,
    p_source_kind: 'ai_image',
    p_source_image_generation_id: input.sourceImageGenerationId,
    p_source_variant_id: null,
    p_source_slide_number: null,
    p_source_image_url: source.image_url,
    p_instruction: instruction,
    p_selection: selection,
    p_protected_areas: protectedAreas,
    p_size: '2K',
    p_request_key: input.requestKey,
  })
  if (queueError) throw new Error(queueError.message)
  const row = Array.isArray(data) ? data[0] : data
  if (!row?.id) throw new Error('Seedream edit queue returned no job.')
  await dispatchSeedreamImageEditSafely(input.client, String(row.id))
  return {
    ...row,
    source_image_generation_id: input.sourceImageGenerationId,
    instruction,
    selection,
    protected_areas: protectedAreas,
    result_image_generation_id: null,
    error_code: null,
    error_message: null,
    completed_at: null,
    prompt,
  }
}

export async function listCarouselSeedreamImageEdits(client: SupabaseClient, sourceVariantId: string, slideNumber: number) {
  const { data, error } = await client.from('seedream_image_edits')
    // ENG-2010 — the source fields are part of the answer: the editor files each edit under its
    // source and slide, and without them its next check asked about slide "undefined" and never
    // saw the edit finish (stuck on "Creating…" until a reload, staging 10 Nov).
    .select('id,status,instruction,selection,protected_areas,source_variant_id,source_slide_number,result_variant_id,error_code,error_message,created_at,completed_at')
    .eq('source_kind', 'carousel_slide').eq('source_variant_id', sourceVariantId).eq('source_slide_number', slideNumber)
    .order('created_at', { ascending: false }).limit(20)
  if (error) throw new Error(`Could not read saved edits: ${error.message}`)
  return data ?? []
}

export async function listAiImageSeedreamEdits(
  client: SupabaseClient,
  sourceImageGenerationId: string,
  publisherId: string,
) {
  const { data, error } = await client.from('seedream_image_edits')
    .select('id,status,instruction,selection,protected_areas,source_image_generation_id,result_image_generation_id,error_code,error_message,created_at,completed_at')
    .eq('source_kind', 'ai_image')
    .eq('source_image_generation_id', sourceImageGenerationId)
    .order('created_at', { ascending: false })
    .limit(20)
  if (error) throw new Error(`Could not read saved edits: ${error.message}`)
  const edits = data ?? []
  const resultIds = edits.flatMap((edit) => (
    typeof edit.result_image_generation_id === 'string' ? [edit.result_image_generation_id] : []
  ))
  if (resultIds.length === 0) return edits.map((edit) => ({ ...edit, result_image: null }))

  const { data: resultImages, error: resultError } = await client.from('ai_image_generations')
    .select('id,image_url')
    .eq('publisher_id', publisherId)
    .in('id', resultIds)
    .is('deleted_at', null)
  if (resultError) throw new Error(`Could not read edited image results: ${resultError.message}`)
  const resultsById = new Map(
    ((resultImages ?? []) as AiImageEditResultImage[]).map((image) => [image.id, image]),
  )
  return edits.map((edit) => ({
    ...edit,
    result_image: typeof edit.result_image_generation_id === 'string'
      ? resultsById.get(edit.result_image_generation_id) ?? null
      : null,
  }))
}
