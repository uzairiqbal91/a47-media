import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import type { DbFigmaTemplateLayer } from '@/lib/figma/types'

export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Explicit publisher_id filter as defense-in-depth over RLS (per CLAUDE.md
    // convention). Excludes auto-generated carousel templates (slug starts
    // with 'auto-') which are created silently for carousel rendering.
    const { data: templates, error } = await supabase
      .from('figma_templates')
      .select(`
        id,
        name,
        template_slug,
        width,
        height,
        preview_url,
        created_at,
        updated_at
      `)
      .eq('publisher_id', user.id)
      .not('template_slug', 'like', 'auto-%')
      .order('created_at', { ascending: false })

    if (error) {
      console.error('[Figma Templates] DB error:', error)
      return NextResponse.json({ error: 'Failed to fetch templates' }, { status: 500 })
    }

    // Get input field counts for each template
    const templateIds = (templates || []).map(t => t.id)
    let inputCounts: Record<string, number> = {}

    if (templateIds.length > 0) {
      const { data: layers } = await supabase
        .from('figma_template_layers')
        .select('template_id, requires_input')
        .in('template_id', templateIds)
        .eq('requires_input', true)

      if (layers) {
        for (const l of layers) {
          inputCounts[l.template_id] = (inputCounts[l.template_id] || 0) + 1
        }
      }
    }

    // For templates without a preview_url (e.g. AI-generated), include layer data
    // so the frontend can render an inline preview without extra API calls.
    const noPreviewIds = (templates || []).filter(t => !t.preview_url).map(t => t.id)
    const layerDataMap: Record<string, (DbFigmaTemplateLayer & { template_id: string })[]> = {}

    if (noPreviewIds.length > 0) {
      const { data: allLayers } = await supabase
        .from('figma_template_layers')
        .select('template_id, layer_key, name, layer_type, layer_order, x, y, width, height, opacity, fill_color, text_color, font_family, font_weight, font_size, text_align, line_height, gradient_stops, asset_url, input_name, border_radius, requires_input')
        .in('template_id', noPreviewIds)
        .order('layer_order')

      if (allLayers) {
        for (const lr of allLayers as (DbFigmaTemplateLayer & { template_id: string })[]) {
          ;(layerDataMap[lr.template_id] ??= []).push(lr)
        }
      }
    }

    // Also fetch background_color for templates (needed for inline preview)
    const bgMap: Record<string, string | null> = {}
    if (noPreviewIds.length > 0) {
      const { data: tplDetails } = await supabase
        .from('figma_templates')
        .select('id, background_color')
        .in('id', noPreviewIds)

      if (tplDetails) {
        for (const t of tplDetails) {
          bgMap[t.id] = t.background_color
        }
      }
    }

    const result = (templates || []).map(t => ({
      id: t.id,
      name: t.name,
      template_slug: t.template_slug,
      width: t.width,
      height: t.height,
      preview_url: t.preview_url,
      input_field_count: inputCounts[t.id] || 0,
      created_at: t.created_at,
      updated_at: t.updated_at,
      // Include for inline preview rendering (only for templates without preview_url)
      ...(layerDataMap[t.id] ? {
        background_color: bgMap[t.id] || null,
        layers: layerDataMap[t.id],
      } : {}),
    }))

    return NextResponse.json({ templates: result })
  } catch (error) {
    console.error('[Figma Templates] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
