import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

const FIGMA_API_URL = process.env.FIGMA_API_URL

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    if (!FIGMA_API_URL) {
      return NextResponse.json({ error: 'Figma API URL not configured' }, { status: 500 })
    }

    const body = await request.json()
    const { template_id } = body

    if (!template_id) {
      return NextResponse.json({ error: 'template_id is required' }, { status: 400 })
    }

    // Verify ownership and get storage bucket info
    const { data: ownership } = await supabase
      .from('user_templates')
      .select('id, storage_bucket')
      .eq('publisher_id', user.id)
      .eq('figma_template_id', template_id)
      .single()

    if (!ownership) {
      return NextResponse.json({ error: 'Template not found' }, { status: 404 })
    }

    // Check if this is an A47 bucket template or a legacy template
    const isA47Bucket = ownership.storage_bucket === 'figma_templates'

    let backendRes: Response

    if (isA47Bucket) {
      // Build storage config for A47 bucket
      // IMPORTANT: path_prefix must match what convert used (user_id only, no template_id)
      // Backend does NOT auto-append template_id - paths must be identical
      const storageConfig = {
        supabase_url: process.env.NEXT_PUBLIC_SUPABASE_URL,
        supabase_key: process.env.SUPABASE_SERVICE_ROLE_KEY,
        bucket: 'figma_templates',
        path_prefix: `${user.id}`,
      }

      const requestBody = {
        ...body,
        storage_config: storageConfig,
      }
      console.log('[Figma Render] A47 bucket request:', {
        url: `${FIGMA_API_URL}/api/a47/render`,
        template_id: body.template_id,
        path_prefix: storageConfig.path_prefix,
      })

      // Call the new A47-specific render endpoint
      backendRes = await fetch(`${FIGMA_API_URL}/api/a47/render`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
      })
    } else {
      console.log('[Figma Render] Legacy request:', {
        url: `${FIGMA_API_URL}/api/render`,
        template_id: body.template_id,
      })
      // Legacy template - use old render endpoint (no storage_config)
      backendRes = await fetch(`${FIGMA_API_URL}/api/render`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    }

    console.log('[Figma Render] Backend response status:', backendRes.status)

    const responseText = await backendRes.text()
    console.log('[Figma Render] Backend response body:', responseText.slice(0, 500))

    let data
    try {
      data = JSON.parse(responseText)
    } catch (parseErr) {
      console.error('[Figma Render] Failed to parse response as JSON:', parseErr)
      return NextResponse.json({
        error: 'Backend returned invalid JSON',
        details: responseText.slice(0, 200)
      }, { status: 502 })
    }

    return NextResponse.json(data, { status: backendRes.status })
  } catch (error) {
    console.error('[Figma Render] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
