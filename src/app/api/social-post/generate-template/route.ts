import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolvePersonalBrandKit } from '@/lib/brand/personal-brand-kit'

export const maxDuration = 30

interface TemplateLayerDef {
  name: string
  type: string
  x: number; y: number; width: number; height: number
  opacity: number
  requiresInput?: boolean
  inputName?: string
  fillColor?: string
  gradientStops?: { position: number; color: string }[]
  fontFamily?: string
  fontWeight?: number
  fontSize?: number
  textColor?: string
  textAlign?: string
  lineHeight?: number
  maxWords?: number
  maxCharacters?: number
}

/**
 * POST /api/social-post/generate-template
 * Creates a branded 1080x1350 (4:5 portrait) carousel template using brand colors.
 * No AI call — deterministic layout, instant, always correct hierarchy.
 * Inserts into figma_templates + figma_template_layers, returns { templateId, templateName }.
 */
export async function POST() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Fetch brand kit for colors — #344 workspace-first (personal workspace) with a legacy fallback.
    const service = await createServiceClient()
    const { kit: brandKit } = await resolvePersonalBrandKit(service, user.id, 'colors')

    const brandColors = brandKit?.colors as Record<string, string> | null

    // Pick brand accent color for overlay tint (first non-white, non-black color)
    let accentColor = '#FF3C51' // Default A47 red
    if (brandColors) {
      const candidates = Object.values(brandColors).filter(c => {
        const hex = c.toLowerCase().replace('#', '')
        return hex !== 'ffffff' && hex !== '000000' && hex !== 'fff' && hex !== '000'
      })
      if (candidates.length > 0) accentColor = candidates[0]
    }

    // Build deterministic template — fixed layout, brand colors only
    const templateName = 'Brand Carousel Template'
    const layers: TemplateLayerDef[] = [
      {
        name: 'Background Image',
        type: 'image',
        x: 0, y: 0, width: 1080, height: 1350,
        opacity: 1,
        requiresInput: true,
        inputName: 'image',
      },
      {
        name: 'Text Overlay',
        type: 'overlay',
        x: 0, y: 550, width: 1080, height: 800,
        opacity: 0.9,
        fillColor: '#000000',
        gradientStops: [
          { position: 0, color: 'rgba(0,0,0,0)' },
          { position: 0.4, color: 'rgba(0,0,0,0.6)' },
          { position: 1, color: 'rgba(0,0,0,0.92)' },
        ],
      },
      {
        name: 'Headline',
        type: 'text',
        x: 54, y: 920, width: 972, height: 180,
        opacity: 1,
        requiresInput: true,
        inputName: 'headline',
        fontFamily: 'Inter',
        fontWeight: 800,
        fontSize: 72,
        textColor: '#FFFFFF',
        textAlign: 'left',
        lineHeight: 1.05,
        maxWords: 8,
        maxCharacters: 60,
      },
      {
        name: 'Body Text',
        type: 'text',
        x: 54, y: 1110, width: 972, height: 160,
        opacity: 0.95,
        requiresInput: true,
        inputName: 'body',
        fontFamily: 'Inter',
        fontWeight: 400,
        fontSize: 30,
        textColor: accentColor === '#FF3C51' ? '#FFFFFF' : accentColor,
        textAlign: 'left',
        lineHeight: 1.3,
        maxWords: 30,
        maxCharacters: 180,
      },
    ]

    // Clean up previous auto-generated templates for this user (prevent accumulation)
    const serviceClient = await createServiceClient()
    try {
      const { data: oldTemplates } = await serviceClient
        .from('figma_templates')
        .select('id')
        .eq('publisher_id', user.id)
        .like('template_slug', 'auto-%')
      if (oldTemplates && oldTemplates.length > 0) {
        const oldIds = oldTemplates.map(t => t.id)
        await serviceClient.from('figma_template_layers').delete().in('template_id', oldIds)
        await serviceClient.from('figma_templates').delete().in('id', oldIds)
      }
    } catch {
      // Non-critical — proceed with creating new template
    }

    const slug = `auto-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

    const { data: templateRow, error: insertError } = await serviceClient
      .from('figma_templates')
      .insert({
        publisher_id: user.id,
        name: templateName,
        template_slug: slug,
        width: 1080,
        height: 1350,
        background_type: 'solid',
        background_color: '#000000',
        background_stops: null,
      })
      .select('id')
      .single()

    if (insertError || !templateRow) {
      console.error('[generate-template] Failed to insert template:', insertError)
      return NextResponse.json({ error: 'Failed to save template' }, { status: 500 })
    }

    const templateId = templateRow.id

    // Build layer rows
    const layerRows = layers.map((layer, index) => ({
      template_id: templateId,
      layer_key: `layer-${index}-${layer.name.toLowerCase().replace(/\s+/g, '-')}`,
      layer_order: index,
      name: layer.name,
      layer_type: layer.type,
      x: layer.x,
      y: layer.y,
      width: layer.width,
      height: layer.height,
      opacity: layer.opacity,
      rotation: 0,
      visible: true,
      requires_input: !!layer.requiresInput,
      input_name: layer.inputName || null,
      asset_url: null,
      clip_mask_url: null,
      clip_bounds: null,
      fill_color: layer.fillColor || null,
      border_radius: null,
      gradient_stops: layer.gradientStops || null,
      font_family: layer.fontFamily || null,
      font_weight: layer.fontWeight || null,
      font_size: layer.fontSize || null,
      text_color: layer.textColor || null,
      text_align: layer.textAlign || null,
      line_height: layer.lineHeight || null,
      letter_spacing: null,
      text_content: null,
      min_words: null,
      max_words: layer.maxWords || null,
      max_characters: layer.maxCharacters || null,
    }))

    const { error: layersError } = await serviceClient
      .from('figma_template_layers')
      .insert(layerRows)

    if (layersError) {
      console.error('[generate-template] Failed to insert layers:', layersError)
      await serviceClient.from('figma_templates').delete().eq('id', templateId)
      return NextResponse.json({ error: 'Failed to save template layers' }, { status: 500 })
    }

    console.log(`[generate-template] Created template: id=${templateId}, name="${templateName}", accent=${accentColor}`)

    return NextResponse.json({
      success: true,
      templateId,
      templateName,
    })
  } catch (error) {
    console.error('[generate-template] Error:', error)
    return NextResponse.json(
      { error: 'Failed to generate template' },
      { status: 500 },
    )
  }
}
