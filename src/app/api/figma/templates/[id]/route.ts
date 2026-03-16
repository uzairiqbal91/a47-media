import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

const FIGMA_API_URL = process.env.FIGMA_API_URL

// Helper to verify template ownership and get storage info
async function verifyOwnershipAndGetStorage(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  templateId: string
) {
  console.log('[Figma Template] Checking ownership:', { userId, templateId })

  const { data: ownership, error } = await supabase
    .from('user_templates')
    .select('id, storage_bucket')
    .eq('publisher_id', userId)
    .eq('figma_template_id', templateId)
    .single()

  console.log('[Figma Template] Ownership result:', { ownership, error })

  return ownership
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    if (!FIGMA_API_URL) {
      return NextResponse.json({ error: 'Figma API URL not configured' }, { status: 500 })
    }

    const { id } = await params

    // Verify ownership and get storage info
    const ownership = await verifyOwnershipAndGetStorage(supabase, user.id, id)
    if (!ownership) {
      return NextResponse.json({ error: 'Template not found' }, { status: 404 })
    }

    const isA47Bucket = ownership.storage_bucket === 'figma_templates'
    let backendRes: Response

    if (isA47Bucket) {
      // Use new A47 endpoint with storage_config
      const storageConfig = {
        supabase_url: process.env.NEXT_PUBLIC_SUPABASE_URL,
        supabase_key: process.env.SUPABASE_SERVICE_ROLE_KEY,
        bucket: 'figma_templates',
        path_prefix: `${user.id}`,
      }

      backendRes = await fetch(
        `${FIGMA_API_URL}/api/a47/templates/${encodeURIComponent(id)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ storage_config: storageConfig }),
        }
      )
    } else {
      // Legacy template - use old endpoint
      backendRes = await fetch(
        `${FIGMA_API_URL}/api/templates/${encodeURIComponent(id)}`
      )
    }

    const data = await backendRes.json()

    // Debug: Log ALL layers from VPS to diagnose position/structure issues
    if (data?.template_data?.layers) {
      const layers = data.template_data.layers
      const layerOrder = data.template_data.layer_order || Object.keys(layers)
      console.log('[Figma Template GET] layer_order:', layerOrder)
      for (const key of layerOrder) {
        const l = layers[key] as any
        if (!l) continue
        console.log(`[Figma Template GET] Layer "${l.name}" (${key}):`, {
          type: l.type,
          pos: l.position,
          dims: l.dimensions,
          color: l.color,
          fill_color: l.fill_color,
          font: l.font,
          asset_url: l.asset_url ? `${l.asset_url.substring(0, 80)}...` : undefined,
          input_required: l.input_required,
          visible: l.visible,
          locked: l.locked,
        })
      }
    }

    return NextResponse.json(data, { status: backendRes.status })
  } catch (error) {
    console.error('[Figma Template GET] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    if (!FIGMA_API_URL) {
      return NextResponse.json({ error: 'Figma API URL not configured' }, { status: 500 })
    }

    const { id } = await params

    // Verify ownership
    const ownership = await verifyOwnershipAndGetStorage(supabase, user.id, id)
    if (!ownership) {
      return NextResponse.json({ error: 'Template not found' }, { status: 404 })
    }

    const body = await request.json()
    const isA47Bucket = ownership.storage_bucket === 'figma_templates'

    let backendRes: Response

    if (isA47Bucket) {
      // Use new A47 endpoint with storage_config
      const storageConfig = {
        supabase_url: process.env.NEXT_PUBLIC_SUPABASE_URL,
        supabase_key: process.env.SUPABASE_SERVICE_ROLE_KEY,
        bucket: 'figma_templates',
        path_prefix: `${user.id}`,
      }

      backendRes = await fetch(
        `${FIGMA_API_URL}/api/a47/templates/${encodeURIComponent(id)}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            storage_config: storageConfig,
            updates: body,
          }),
        }
      )
    } else {
      // Legacy template - use old endpoint
      backendRes = await fetch(
        `${FIGMA_API_URL}/api/templates/${encodeURIComponent(id)}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      )
    }

    const data = await backendRes.json()

    // Update name in user_templates if changed
    if (body.name) {
      await supabase
        .from('user_templates')
        .update({ name: body.name })
        .eq('publisher_id', user.id)
        .eq('figma_template_id', id)
    }

    return NextResponse.json(data, { status: backendRes.status })
  } catch (error) {
    console.error('[Figma Template PUT] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    if (!FIGMA_API_URL) {
      return NextResponse.json({ error: 'Figma API URL not configured' }, { status: 500 })
    }

    const { id } = await params

    // Verify ownership
    const ownership = await verifyOwnershipAndGetStorage(supabase, user.id, id)
    if (!ownership) {
      return NextResponse.json({ error: 'Template not found' }, { status: 404 })
    }

    // TODO: When backend adds DELETE /api/a47/templates/{id}, update this for A47 bucket templates
    const backendRes = await fetch(
      `${FIGMA_API_URL}/api/templates/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    )

    if (backendRes.status === 204 || backendRes.ok) {
      // Remove ownership record
      await supabase
        .from('user_templates')
        .delete()
        .eq('publisher_id', user.id)
        .eq('figma_template_id', id)

      return NextResponse.json({ success: true })
    }

    const data = await backendRes.json()
    return NextResponse.json(data, { status: backendRes.status })
  } catch (error) {
    console.error('[Figma Template DELETE] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
