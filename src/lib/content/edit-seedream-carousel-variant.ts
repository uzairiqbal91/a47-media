import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'

import { SEEDREAM_PRO_MODEL } from '@/lib/ai/ai-image-models'
import { generateSingleImage } from '@/lib/ai/seedream'
import {
  buildSeedreamCarouselEditPrompt,
  seedreamEditSelectionSchema,
  type SeedreamBoundingBoxSelection,
  type SeedreamEditSelection,
} from '@/lib/content/carousel-seedream-edit'
import {
  completeCarouselRenderVariant,
  createCarouselRenderVariant,
  mapCarouselRenderVariant,
  type CarouselRenderVariant,
} from '@/lib/content/carousel-render-variants'
import { safeFetch } from '@/lib/net/safe-fetch'

const WIDTH = 1080
const HEIGHT = 1350
const PROMPT_VERSION = 'carousel-seedream-edit-v1'

export async function editSeedreamCarouselVariant(params: {
  client: SupabaseClient
  workspaceId: string
  contentOutputId: string
  sourceVariantId: string
  slideIndex: number
  instruction: string
  selection: SeedreamEditSelection
  protectedAreas?: SeedreamBoundingBoxSelection[]
}): Promise<CarouselRenderVariant> {
  const selection = seedreamEditSelectionSchema.parse(params.selection)
  if (!Number.isInteger(params.slideIndex) || params.slideIndex < 0 || params.slideIndex >= 20) {
    throw new Error('Slide index must be between 0 and 19.')
  }
  const instruction = params.instruction.trim().slice(0, 1_000)
  if (instruction.length < 3) throw new Error('Edit instruction must be at least 3 characters.')

  const { data: sourceRow, error: sourceError } = await params.client
    .from('content_render_variants')
    .select('*')
    .eq('id', params.sourceVariantId)
    .eq('content_output_id', params.contentOutputId)
    .eq('client_workspace_id', params.workspaceId)
    .eq('method', 'ai_reference')
    .single()
  if (sourceError || !sourceRow) throw new Error('AI carousel render variant was not found.')

  const source = mapCarouselRenderVariant(sourceRow as Record<string, unknown>)
  const sourceUrl = source.imageUrls[params.slideIndex]
  if (!sourceUrl) throw new Error(`Slide ${params.slideIndex + 1} has no editable image.`)

  const variant = await createCarouselRenderVariant({
    client: params.client,
    contentOutputId: params.contentOutputId,
    runId: source.runId,
    clientWorkspaceId: params.workspaceId,
    method: 'ai_reference',
    promptVersion: PROMPT_VERSION,
  })

  const prompt = buildSeedreamCarouselEditPrompt({
    selection,
    instruction,
    protectedAreas: params.protectedAreas,
  })

  try {
    const generated = await generateSingleImage(
      prompt,
      `${WIDTH}x${HEIGHT}`,
      false,
      undefined,
      [sourceUrl],
      SEEDREAM_PRO_MODEL,
    )
    const response = await safeFetch(generated.tempUrl, {
      signal: AbortSignal.timeout(30_000),
    })
    if (!response.ok) throw new Error(`Edited image download failed (${response.status}).`)
    const png = await sharp(Buffer.from(await response.arrayBuffer()))
      .resize(WIDTH, HEIGHT, { fit: 'cover', position: 'centre' })
      .png()
      .toBuffer()
    const path = `CarouselVariants/${source.runId}/${variant.id}/slide-${params.slideIndex + 1}.png`
    const { error: uploadError } = await params.client.storage.from('A47').upload(path, png, {
      contentType: 'image/png',
      upsert: true,
    })
    if (uploadError) throw new Error(`Edited image upload failed: ${uploadError.message}`)

    const imageUrls = [...source.imageUrls]
    imageUrls[params.slideIndex] = params.client.storage.from('A47').getPublicUrl(path).data.publicUrl
    return await completeCarouselRenderVariant({
      client: params.client,
      variantId: variant.id,
      status: 'needs_review',
      imageUrls,
      model: 'seedream-pro',
      qaSnapshot: {
        version: 1,
        status: 'needs_review',
        renderedCount: imageUrls.filter(Boolean).length,
        expectedCount: imageUrls.length,
        reasonCodes: ['seedream_targeted_edit', 'human_review_required'],
        safeSummary: `Slide ${params.slideIndex + 1} was edited with Seedream 5.0 Pro. Compare it with the source before selecting.`,
      },
      renderMetadata: {
        ...source.renderMetadata,
        renderer: 'seedream_targeted_edit',
        version: 1,
        parent_variant_id: source.id,
        edited_slide_index: params.slideIndex,
        selection,
        protected_areas: params.protectedAreas ?? [],
        instruction,
        model: 'seedream-pro',
        model_id: SEEDREAM_PRO_MODEL,
        prompt_version: PROMPT_VERSION,
        flattened_output: true,
      },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await completeCarouselRenderVariant({
      client: params.client,
      variantId: variant.id,
      status: 'failed',
      imageUrls: source.imageUrls,
      model: 'seedream-pro',
      qaSnapshot: {
        version: 1,
        status: 'failed',
        renderedCount: 0,
        expectedCount: 1,
        reasonCodes: ['seedream_targeted_edit_failed'],
        safeSummary: 'The targeted Seedream edit failed; the source variant was not changed.',
      },
      renderMetadata: {
        renderer: 'seedream_targeted_edit',
        parent_variant_id: source.id,
        edited_slide_index: params.slideIndex,
        selection,
        error: message,
      },
    }).catch(() => undefined)
    throw error
  }
}
