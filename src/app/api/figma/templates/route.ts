import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

const FIGMA_API_URL = process.env.FIGMA_API_URL

export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    if (!FIGMA_API_URL) {
      return NextResponse.json({ error: 'Figma API URL not configured' }, { status: 500 })
    }

    // Get user's owned template IDs from user_templates
    const { data: userTemplates, error: dbError } = await supabase
      .from('user_templates')
      .select('figma_template_id')
      .eq('publisher_id', user.id)

    if (dbError) {
      console.error('[Figma Templates] DB error:', dbError)
      return NextResponse.json({ error: 'Failed to fetch user templates' }, { status: 500 })
    }

    const ownedIds = new Set(userTemplates?.map(t => t.figma_template_id) || [])

    // If user has no templates, return empty list
    if (ownedIds.size === 0) {
      return NextResponse.json({ templates: [] })
    }

    // Fetch all templates from backend
    const backendRes = await fetch(`${FIGMA_API_URL}/api/templates`)

    if (!backendRes.ok) {
      console.error('[Figma Templates] Backend error:', backendRes.status)
      return NextResponse.json({ error: 'Failed to fetch templates from backend' }, { status: backendRes.status })
    }

    const backendData = await backendRes.json()

    // Filter to only return templates the user owns
    const filtered = {
      ...backendData,
      templates: (backendData.templates || []).filter(
        (t: { template_id: string }) => ownedIds.has(t.template_id)
      ),
    }

    return NextResponse.json(filtered)
  } catch (error) {
    console.error('[Figma Templates] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
