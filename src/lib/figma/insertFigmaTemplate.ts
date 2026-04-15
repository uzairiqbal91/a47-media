import { randomUUID } from 'crypto'
import { createServiceClient } from '@/lib/supabase/server'

export interface InsertFigmaTemplateLayer {
  name: string
  layer_type: string
  layer_order: number
  x: number
  y: number
  width: number
  height: number
  opacity?: number | null
  rotation?: number | null
  visible?: boolean | null
  requires_input?: boolean | null
  input_name?: string | null
  asset_url?: string | null
  clip_mask_url?: string | null
  clip_bounds?: { x: number; y: number; width: number; height: number } | null
  fill_color?: string | null
  border_radius?: number | null
  gradient_stops?: { position: number; color: string }[] | null
  font_family?: string | null
  font_weight?: number | null
  font_size?: number | null
  text_color?: string | null
  text_align?: string | null
  line_height?: number | null
  letter_spacing?: number | null
  text_content?: string | null
  min_words?: number | null
  max_words?: number | null
  max_characters?: number | null
}

export interface InsertFigmaTemplateInput {
  publisherId: string
  name: string
  /** Slug prefix, e.g. 'ai-gen' or 'custom'. A UUID suffix is appended. */
  slugPrefix: string
  width: number
  height: number
  backgroundType?: string
  backgroundColor?: string | null
  backgroundStops?: { position: number; color: string }[] | null
  layers: InsertFigmaTemplateLayer[]
}

export interface InsertFigmaTemplateResult {
  templateId: string
  templateSlug: string
}

/** Hard cap on layers per template — guards against memory/cost abuse. */
export const MAX_LAYERS_PER_TEMPLATE = 100

/**
 * Insert a figma_templates row plus its layers under a single logical
 * operation. On layer-insert failure the template row is deleted so no
 * orphaned rows are left behind.
 *
 * Uses the service client intentionally: the caller has already verified the
 * authed user's identity (and `publisherId` is set from the session, never
 * from a request body).
 */
export async function insertFigmaTemplate(
  input: InsertFigmaTemplateInput,
): Promise<InsertFigmaTemplateResult> {
  if (input.layers.length === 0) {
    throw new Error('insertFigmaTemplate: layers must not be empty')
  }
  if (input.layers.length > MAX_LAYERS_PER_TEMPLATE) {
    throw new Error(`insertFigmaTemplate: layers exceeds cap of ${MAX_LAYERS_PER_TEMPLATE}`)
  }

  const serviceClient = await createServiceClient()
  const slug = `${input.slugPrefix}-${randomUUID()}`

  const { data: tplRow, error: insertError } = await serviceClient
    .from('figma_templates')
    .insert({
      publisher_id: input.publisherId,
      name: input.name,
      template_slug: slug,
      width: input.width,
      height: input.height,
      background_type: input.backgroundType || 'solid',
      background_color: input.backgroundColor ?? '#000000',
      background_stops: input.backgroundStops ?? null,
    })
    .select('id')
    .single()

  if (insertError || !tplRow) {
    throw new Error(`Failed to insert template: ${insertError?.message || 'unknown'}`)
  }

  const templateId = tplRow.id as string

  const layerRows = input.layers.map((layer, idx) => ({
    template_id: templateId,
    layer_key: `layer-${idx}-${layer.name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '').slice(0, 30)}`,
    layer_order: layer.layer_order ?? idx,
    name: layer.name,
    layer_type: layer.layer_type,
    x: layer.x,
    y: layer.y,
    width: layer.width,
    height: layer.height,
    opacity: layer.opacity ?? 1,
    rotation: layer.rotation ?? 0,
    visible: layer.visible ?? true,
    requires_input: layer.requires_input ?? false,
    input_name: layer.input_name ?? null,
    asset_url: layer.asset_url ?? null,
    clip_mask_url: layer.clip_mask_url ?? null,
    clip_bounds: layer.clip_bounds ?? null,
    fill_color: layer.fill_color ?? null,
    border_radius: layer.border_radius ?? null,
    gradient_stops: layer.gradient_stops ?? null,
    font_family: layer.font_family ?? null,
    font_weight: layer.font_weight ?? null,
    font_size: layer.font_size ?? null,
    text_color: layer.text_color ?? null,
    text_align: layer.text_align ?? null,
    line_height: layer.line_height ?? null,
    letter_spacing: layer.letter_spacing ?? null,
    text_content: layer.text_content ?? null,
    min_words: layer.min_words ?? null,
    max_words: layer.max_words ?? null,
    max_characters: layer.max_characters ?? null,
  }))

  const { error: layerError } = await serviceClient
    .from('figma_template_layers')
    .insert(layerRows)

  if (layerError) {
    const { error: deleteError } = await serviceClient
      .from('figma_templates')
      .delete()
      .eq('id', templateId)
    if (deleteError) {
      console.error('[insertFigmaTemplate] Orphan cleanup failed after layer insert error:', deleteError)
    }
    throw new Error(`Failed to insert template layers: ${layerError.message}`)
  }

  return { templateId, templateSlug: slug }
}
