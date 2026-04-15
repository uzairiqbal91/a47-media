import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  insertFigmaTemplate,
  type InsertFigmaTemplateLayer,
} from '@/lib/figma/insertFigmaTemplate'
import { validateAssetUrl } from '@/lib/figma/template-generation'

export const maxDuration = 15

// Known A47 brand colors to replace when cloning a system template.
const A47_ACCENT = '#ff3c51'
const A47_NAVY = '#12122e'
const A47_LOGO_PATTERNS = ['white_transparent', 'a47', 'logo']

/**
 * POST /api/figma/customize-template
 * Clones a system template, applies brand colors/fonts/logo, saves as a user template.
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

    const { data: sysTpl } = await supabase
      .from('system_templates')
      .select('*')
      .eq('id', systemTemplateId)
      .maybeSingle()

    if (!sysTpl) {
      return NextResponse.json({ error: 'System template not found' }, { status: 404 })
    }

    const { data: sysLayers } = await supabase
      .from('system_template_layers')
      .select('*')
      .eq('template_id', systemTemplateId)
      .order('layer_order')

    if (!sysLayers) {
      return NextResponse.json({ error: 'Failed to fetch template layers' }, { status: 500 })
    }

    // Build color mapping (A47 colors → user brand colors).
    const primaryColor = brandProfile.colors[0] || '#FF3C51'
    const secondaryColor = brandProfile.colors[1] || '#12122E'
    const colorMap: Record<string, string> = {
      [A47_ACCENT]: primaryColor,
      [A47_NAVY]: secondaryColor,
    }
    const mapColor = (color: string | null): string | null => {
      if (!color) return color
      return colorMap[color.toLowerCase()] ?? color
    }

    const headlineFont = brandProfile.fonts[0] || undefined
    const bodyFont = brandProfile.fonts[1] || brandProfile.fonts[0] || undefined

    // Only honor user-supplied logoUrl if it passes the SSRF allowlist.
    const safeLogoUrl = validateAssetUrl(brandProfile.logoUrl) ? brandProfile.logoUrl! : null

    const mappedLayers: InsertFigmaTemplateLayer[] = sysLayers.map((layer, idx) => {
      const isHeadline = /headline|title|banner_text/i.test(layer.input_name || layer.name || '')
      const isLogo = A47_LOGO_PATTERNS.some(p =>
        (layer.name || '').toLowerCase().includes(p) ||
        (layer.asset_url || '').toLowerCase().includes(p),
      )

      return {
        name: layer.name,
        layer_type: layer.layer_type,
        layer_order: layer.layer_order ?? idx,
        x: layer.x,
        y: layer.y,
        width: layer.width,
        height: layer.height,
        opacity: layer.opacity,
        rotation: layer.rotation,
        visible: layer.visible ?? true,
        requires_input: layer.requires_input,
        input_name: layer.input_name,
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
        fill_color: mapColor(layer.fill_color),
        border_radius: layer.border_radius,
        gradient_stops: layer.gradient_stops,
        asset_url: isLogo && safeLogoUrl ? safeLogoUrl : layer.asset_url,
        clip_mask_url: layer.clip_mask_url,
        clip_bounds: layer.clip_bounds ?? null,
      }
    })

    const result = await insertFigmaTemplate({
      publisherId: user.id,
      name: `${sysTpl.name} (Branded)`,
      slugPrefix: 'custom',
      width: sysTpl.width,
      height: sysTpl.height,
      backgroundType: sysTpl.background_type,
      backgroundColor: mapColor(sysTpl.background_color) || sysTpl.background_color,
      backgroundStops: sysTpl.background_stops,
      layers: mappedLayers,
    })

    return NextResponse.json({
      success: true,
      templateId: result.templateId,
      templateSlug: result.templateSlug,
    })
  } catch (error) {
    console.error('[customize-template] Error:', error)
    const message = error instanceof Error ? error.message : 'Failed to customize template'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
