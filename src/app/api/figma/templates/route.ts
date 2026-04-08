import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Query templates directly from DB (RLS ensures only user's own).
    // Exclude auto-generated carousel templates (slug starts with 'auto-') —
    // those are created silently for carousel rendering and shouldn't clutter the picker.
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
    }))

    return NextResponse.json({ templates: result })
  } catch (error) {
    console.error('[Figma Templates] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
