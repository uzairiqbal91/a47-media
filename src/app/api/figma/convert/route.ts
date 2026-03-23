import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { convertFigmaToTemplate } from '@/lib/figma/template-converter'

export const maxDuration = 60

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const pluginJson = await request.json()

    if (!pluginJson?.pages) {
      return NextResponse.json({ error: 'Invalid plugin JSON: no pages found' }, { status: 400 })
    }

    // Use service client for storage uploads and DB inserts (bypass RLS)
    const serviceClient = await createServiceClient()

    const result = await convertFigmaToTemplate(pluginJson, user.id, serviceClient)

    console.log(`[Figma Convert] Created ${result.templates.length} templates for user ${user.id}`)

    return NextResponse.json({
      templates_created: result.templates.length,
      templates: result.templates,
      warnings: result.warnings,
    })
  } catch (error) {
    console.error('[Figma Convert] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
