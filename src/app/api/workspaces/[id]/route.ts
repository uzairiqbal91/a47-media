import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { agentConfigSchema } from '@/lib/workspace/workspace-types'

type RouteParams = { params: Promise<{ id: string }> }

/** GET /api/workspaces/[id] — Workspace detail with lens + brand kit */
export async function GET(_req: NextRequest, { params }: RouteParams) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: isStaff, error: staffError } = await supabase.rpc('is_staff', { uid: user.id })
  if (staffError || !isStaff) {
    return NextResponse.json({ error: 'Staff access required' }, { status: 403 })
  }

  const { data: workspace, error } = await supabase
    .from('client_workspaces')
    .select(`
      *,
      lenses!client_workspaces_lens_id_fkey (id, name),
      brand_kits!client_workspaces_brand_kit_id_fkey (id, colors, guidelines, avatar_url),
      workspace_content_stats (
        draft_count,
        pending_review_count,
        approved_count,
        published_count
      )
    `)
    .eq('id', id)
    .is('archived_at', null)
    .single()

  if (error) {
    if (error.code === 'PGRST116') {
      return NextResponse.json({ error: 'Workspace not found' }, { status: 404 })
    }
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ workspace })
}

/** PATCH /api/workspaces/[id] — Update workspace config */
export async function PATCH(req: NextRequest, { params }: RouteParams) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json()
  const updates: Record<string, unknown> = {}

  if (body.name !== undefined) {
    if (typeof body.name !== 'string' || body.name.trim().length === 0) {
      return NextResponse.json({ error: 'Name cannot be empty' }, { status: 400 })
    }
    updates.name = body.name.trim()
  }

  if (body.slug !== undefined) {
    const { isValidSlug } = await import('@/lib/workspace/workspace-types')
    if (!isValidSlug(body.slug)) {
      return NextResponse.json({ error: 'Invalid slug format' }, { status: 400 })
    }
    updates.slug = body.slug
  }

  if (body.lens_id !== undefined) {
    if (body.lens_id !== null) {
      const { data: lens } = await supabase
        .from('lenses')
        .select('id')
        .eq('id', body.lens_id)
        .eq('publisher_id', user.id)
        .is('archived_at', null)
        .single()
      if (!lens) {
        return NextResponse.json({ error: 'Lens not found or not owned by you' }, { status: 400 })
      }
    }
    updates.lens_id = body.lens_id
  }

  if (body.brand_kit_id !== undefined) {
    if (body.brand_kit_id !== null) {
      const { data: kit } = await supabase
        .from('brand_kits')
        .select('id')
        .eq('id', body.brand_kit_id)
        .eq('publisher_id', user.id)
        .single()
      if (!kit) {
        return NextResponse.json({ error: 'Brand kit not found or not owned by you' }, { status: 400 })
      }
    }
    updates.brand_kit_id = body.brand_kit_id
  }

  if (body.agent_config !== undefined) {
    const parsed = agentConfigSchema.safeParse(body.agent_config)
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid agent_config', details: parsed.error.flatten() },
        { status: 400 }
      )
    }
    updates.agent_config = parsed.data
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: 'No fields to update' }, { status: 400 })
  }

  const { data: workspace, error } = await supabase
    .from('client_workspaces')
    .update(updates)
    .eq('id', id)
    .eq('created_by', user.id)
    .select()
    .single()

  if (error) {
    if (error.code === 'PGRST116') {
      return NextResponse.json({ error: 'Workspace not found' }, { status: 404 })
    }
    if (error.code === '23505') {
      return NextResponse.json({ error: 'Slug already taken' }, { status: 409 })
    }
    console.error('[workspaces] PATCH error:', error)
    return NextResponse.json({ error: 'Failed to update workspace' }, { status: 500 })
  }

  return NextResponse.json({ workspace })
}

/** DELETE /api/workspaces/[id] — Archive (soft delete) */
export async function DELETE(_req: NextRequest, { params }: RouteParams) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { error } = await supabase
    .from('client_workspaces')
    .update({ archived_at: new Date().toISOString() })
    .eq('id', id)
    .eq('created_by', user.id)

  if (error) {
    console.error('[workspaces] DELETE error:', error)
    return NextResponse.json({ error: 'Failed to archive workspace' }, { status: 500 })
  }

  return NextResponse.json({ success: true })
}
