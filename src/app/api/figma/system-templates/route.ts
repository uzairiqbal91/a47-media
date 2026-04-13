import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

/**
 * GET /api/figma/system-templates
 * Lists all system templates with layer counts for the base template picker.
 */
export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { data: templates, error } = await supabase
      .from('system_templates')
      .select('id, name, template_slug, width, height, background_color, preview_url')
      .order('name')

    if (error) {
      console.error('[system-templates] Query error:', error)
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    // Count layers per template in a single query
    const templateIds = (templates || []).map(t => t.id)
    const countMap = new Map<string, number>()

    if (templateIds.length > 0) {
      const { data: layerRows } = await supabase
        .from('system_template_layers')
        .select('template_id')
        .in('template_id', templateIds)

      if (layerRows) {
        for (const row of layerRows) {
          countMap.set(row.template_id, (countMap.get(row.template_id) || 0) + 1)
        }
      }
    }

    const result = (templates || []).map(t => ({
      id: t.id,
      name: t.name,
      slug: t.template_slug,
      width: t.width,
      height: t.height,
      backgroundColor: t.background_color,
      previewUrl: t.preview_url,
      layerCount: countMap.get(t.id) || 0,
    }))

    return NextResponse.json({ templates: result })
  } catch (error) {
    console.error('[system-templates] Error:', error)
    return NextResponse.json({ error: 'Failed to fetch system templates' }, { status: 500 })
  }
}
