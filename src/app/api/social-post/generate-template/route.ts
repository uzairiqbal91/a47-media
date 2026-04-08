import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'

export const maxDuration = 30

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

    // Fetch brand kit for colors
    const { data: brandKit } = await supabase
      .from('brand_kits')
      .select('colors')
      .eq('publisher_id', user.id)
      .single()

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
    const layers = [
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

    // Insert into DB
    const serviceClient = await createServiceClient()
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
      requires_input: !!(layer as any).requiresInput,
      input_name: (layer as any).inputName || null,
      asset_url: null,
      clip_mask_url: null,
      clip_bounds: null,
      fill_color: (layer as any).fillColor || null,
      border_radius: null,
      gradient_stops: (layer as any).gradientStops || null,
      font_family: (layer as any).fontFamily || null,
      font_weight: (layer as any).fontWeight || null,
      font_size: (layer as any).fontSize || null,
      text_color: (layer as any).textColor || null,
      text_align: (layer as any).textAlign || null,
      line_height: (layer as any).lineHeight || null,
      letter_spacing: null,
      text_content: null,
      min_words: null,
      max_words: (layer as any).maxWords || null,
      max_characters: (layer as any).maxCharacters || null,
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
      { error: error instanceof Error ? error.message : 'Failed to generate template' },
      { status: 500 },
    )
  }
}
