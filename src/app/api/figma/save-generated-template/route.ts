import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'

export const maxDuration = 15

interface TemplateLayer {
  name: string
  type: string
  x: number
  y: number
  width: number
  height: number
  opacity?: number
  requiresInput?: boolean
  inputName?: string
  fontFamily?: string
  fontWeight?: number
  fontSize?: number
  textColor?: string
  textAlign?: string
  lineHeight?: number
  letterSpacing?: number
  fillColor?: string
  borderRadius?: number
  gradientStops?: { position: number; color: string }[]
  textContent?: string
  assetUrl?: string
  maxWords?: number
  maxCharacters?: number
  rotation?: number
}

/**
 * POST /api/figma/save-generated-template
 * Saves a user-selected AI-generated template to the database.
 */
export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await req.json()
    const { name, width, height, background, layers } = body as {
      name: string
      width: number
      height: number
      background?: { type: string; color?: string }
      layers: TemplateLayer[]
    }

    if (!name || !width || !height || !layers || !Array.isArray(layers)) {
      return NextResponse.json({ error: 'Missing required fields: name, width, height, layers' }, { status: 400 })
    }

    const serviceClient = await createServiceClient()

    // Generate slug
    const slug = `ai-gen-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

    // Insert template
    const { data: templateRow, error: insertError } = await serviceClient
      .from('figma_templates')
      .insert({
        publisher_id: user.id,
        name,
        template_slug: slug,
        width,
        height,
        background_type: background?.type || 'solid',
        background_color: background?.color || '#000000',
        background_stops: null,
      })
      .select('id')
      .single()

    if (insertError || !templateRow) {
      console.error('[save-generated-template] Failed to insert template:', insertError)
      return NextResponse.json({ error: 'Failed to save template' }, { status: 500 })
    }

    const templateId = templateRow.id

    // Build layer rows
    const layerRows = layers.map((layer, index) => ({
      template_id: templateId,
      layer_key: `layer-${index}-${layer.name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '')}`,
      layer_order: index,
      name: layer.name,
      layer_type: layer.type,
      x: layer.x,
      y: layer.y,
      width: layer.width,
      height: layer.height,
      opacity: layer.opacity ?? 1,
      rotation: layer.rotation || 0,
      visible: true,
      requires_input: layer.type === 'image' || layer.type === 'text' ? true : !!layer.requiresInput,
      input_name: layer.type === 'image' ? (layer.inputName || 'image') : (layer.inputName || null),
      asset_url: layer.assetUrl || null,
      clip_mask_url: null,
      clip_bounds: null,
      fill_color: layer.fillColor || null,
      border_radius: layer.borderRadius || null,
      gradient_stops: layer.gradientStops || null,
      font_family: layer.fontFamily || null,
      font_weight: layer.fontWeight || null,
      font_size: layer.fontSize || null,
      text_color: layer.textColor || null,
      text_align: layer.textAlign || null,
      line_height: layer.lineHeight || null,
      letter_spacing: layer.letterSpacing || null,
      text_content: layer.textContent || null,
      min_words: null,
      max_words: layer.maxWords || null,
      max_characters: layer.maxCharacters || null,
    }))

    const { error: layersError } = await serviceClient
      .from('figma_template_layers')
      .insert(layerRows)

    if (layersError) {
      console.error('[save-generated-template] Failed to insert layers:', layersError)
      // Clean up the template row
      await serviceClient.from('figma_templates').delete().eq('id', templateId)
      return NextResponse.json({ error: 'Failed to save template layers' }, { status: 500 })
    }

    console.log(`[save-generated-template] Saved template: id=${templateId}, name="${name}", slug=${slug}`)

    return NextResponse.json({
      success: true,
      templateId,
      templateSlug: slug,
    })
  } catch (error) {
    console.error('[save-generated-template] Error:', error)
    return NextResponse.json({ error: 'Failed to save template' }, { status: 500 })
  }
}
