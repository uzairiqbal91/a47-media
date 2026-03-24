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

    let pluginJson: any
    try {
      pluginJson = await request.json()
    } catch (parseError: any) {
      const isBodyTruncated = parseError?.message?.includes('Unterminated') || parseError?.message?.includes('position')
      if (isBodyTruncated) {
        return NextResponse.json({
          error: 'File is too large to process. Try exporting fewer frames from Figma, or reduce embedded image sizes in your design.'
        }, { status: 413 })
      }
      return NextResponse.json({ error: 'Invalid JSON in request body' }, { status: 400 })
    }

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
