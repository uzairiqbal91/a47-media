import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'

export const maxDuration = 15

// Known A47 brand colors to replace
const A47_ACCENT = '#ff3c51'
const A47_NAVY = '#12122e'
const A47_LOGO_PATTERNS = ['white_transparent', 'a47', 'logo']

/**
 * POST /api/figma/customize-template
 * Clones a system template, applies brand colors/fonts/logo, saves as user template.
 */
export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await req.json()
    const { systemTemplateId, brandProfile } = body as {
      systemTemplateId: string
      brandProfile: {
        colors: string[]
        fonts: string[]
        logoUrl?: string
      }
    }

    if (!systemTemplateId) {
      return NextResponse.json({ error: 'systemTemplateId is required' }, { status: 400 })
    }

    // 1. Fetch system template
    const { data: sysTpl } = await supabase
      .from('system_templates')
      .select('*')
      .eq('id', systemTemplateId)
      .single()

    if (!sysTpl) {
      return NextResponse.json({ error: 'System template not found' }, { status: 404 })
    }

    // 2. Fetch layers
    const { data: sysLayers } = await supabase
      .from('system_template_layers')
      .select('*')
      .eq('template_id', systemTemplateId)
      .order('layer_order')

    if (!sysLayers) {
      return NextResponse.json({ error: 'Failed to fetch template layers' }, { status: 500 })
    }

    // 3. Build color mapping (A47 colors → user brand colors)
    const primaryColor = brandProfile.colors[0] || '#FF3C51'
    const secondaryColor = brandProfile.colors[1] || '#12122E'

    const colorMap: Record<string, string> = {
      [A47_ACCENT]: primaryColor,
      [A47_NAVY]: secondaryColor,
    }

    const mapColor = (color: string | null): string | null => {
      if (!color) return color
      const lower = color.toLowerCase()
      return colorMap[lower] || color
    }

    // 4. Font mapping
    const headlineFont = brandProfile.fonts[0] || undefined
    const bodyFont = brandProfile.fonts[1] || brandProfile.fonts[0] || undefined

    // 5. Insert customized template
    const serviceClient = await createServiceClient()
    const slug = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`

    const { data: newTpl, error: insertError } = await serviceClient
      .from('figma_templates')
      .insert({
        publisher_id: user.id,
        name: `${sysTpl.name} (Branded)`,
        template_slug: slug,
        width: sysTpl.width,
        height: sysTpl.height,
        background_type: sysTpl.background_type,
        background_color: mapColor(sysTpl.background_color) || sysTpl.background_color,
        background_stops: sysTpl.background_stops,
      })
      .select('id')
      .single()

    if (insertError || !newTpl) {
      console.error('[customize-template] Insert error:', insertError)
      return NextResponse.json({ error: 'Failed to create template' }, { status: 500 })
    }

    // 6. Customize and insert layers
    const layerRows = sysLayers.map((layer, idx) => {
      const isHeadline = /headline|title|banner_text/i.test(layer.input_name || layer.name || '')
      const isLogo = A47_LOGO_PATTERNS.some(p =>
        (layer.name || '').toLowerCase().includes(p) ||
        (layer.asset_url || '').toLowerCase().includes(p)
      )

      return {
        template_id: newTpl.id,
        layer_key: `layer-${idx}-${(layer.name || 'l').replace(/\W+/g, '-').slice(0, 30)}`,
        name: layer.name,
        layer_type: layer.layer_type,
        layer_order: layer.layer_order,
        x: layer.x,
        y: layer.y,
        width: layer.width,
        height: layer.height,
        opacity: layer.opacity,
        rotation: layer.rotation,
        visible: layer.visible ?? true,
        requires_input: layer.requires_input,
        input_name: layer.input_name,
        // Typography — swap fonts
        font_family: layer.font_family
          ? (isHeadline ? (headlineFont || layer.font_family) : (bodyFont || layer.font_family))
          : null,
        font_weight: layer.font_weight,
        font_size: layer.font_size,
        text_color: mapColor(layer.text_color),
        text_align: layer.text_align,
        line_height: layer.line_height,
        letter_spacing: layer.letter_spacing,
        text_content: layer.text_content,
        min_words: layer.min_words,
        max_words: layer.max_words,
        max_characters: layer.max_characters,
        // Visual — swap colors
        fill_color: mapColor(layer.fill_color),
        border_radius: layer.border_radius,
        gradient_stops: layer.gradient_stops,
        // Assets — swap logo
        asset_url: isLogo && brandProfile.logoUrl ? brandProfile.logoUrl : layer.asset_url,
        clip_mask_url: layer.clip_mask_url,
      }
    })

    const { error: layerError } = await serviceClient
      .from('figma_template_layers')
      .insert(layerRows)

    if (layerError) {
      console.error('[customize-template] Layer insert error:', layerError)
      await serviceClient.from('figma_templates').delete().eq('id', newTpl.id)
      return NextResponse.json({ error: 'Failed to save template layers' }, { status: 500 })
    }

    console.log(`[customize-template] Created branded template: id=${newTpl.id}, based on "${sysTpl.name}"`)

    return NextResponse.json({
      success: true,
      templateId: newTpl.id,
      templateSlug: slug,
    })
  } catch (error) {
    console.error('[customize-template] Error:', error)
    return NextResponse.json({ error: 'Failed to customize template' }, { status: 500 })
  }
}
