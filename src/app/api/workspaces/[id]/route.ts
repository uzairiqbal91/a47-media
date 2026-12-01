import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { agentConfigSchema } from '@/lib/workspace/workspace-types'
import { resolvePersonalBrandKit } from '@/lib/brand/personal-brand-kit'

/** ENG-2488 — the reply when a workspace read fails for a reason other than "not found". */
const WORKSPACE_READ_FAILED = 'Could not load this workspace. Please try again.'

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
  if (staffError) {
    // ENG-2502 — an outage is a server error, not "no access".
    console.error('[workspaces/[id]] staff check failed:', staffError.message)
    return NextResponse.json({ error: WORKSPACE_READ_FAILED }, { status: 500 })
  }
  if (!isStaff) {
    return NextResponse.json({ error: 'Staff access required' }, { status: 403 })
  }

  const { data: accessible, error: accessError } = await supabase
    .from('client_workspaces')
    .select('id')
    .eq('id', id)
    .eq('workspace_kind', 'standard')
    .is('archived_at', null)
    .single()
  if (accessError || !accessible) {
    const missing = !accessError || accessError.code === 'PGRST116'
    // ENG-2488 — a database error stays in the log, never in the reply.
    if (!missing) console.error('[workspaces/[id]] access read failed:', accessError?.message)
    return NextResponse.json(
      { error: missing ? 'Workspace not found' : WORKSPACE_READ_FAILED },
      { status: missing ? 404 : 500 },
    )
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
    .eq('workspace_kind', 'standard')
    .is('archived_at', null)
    .single()

  if (error) {
    if (error.code === 'PGRST116') {
      return NextResponse.json({ error: 'Workspace not found' }, { status: 404 })
    }
    console.error('[workspaces/[id]] detail read failed:', error.message)
    return NextResponse.json({ error: WORKSPACE_READ_FAILED }, { status: 500 })
  }

  return NextResponse.json({ workspace })
}

/**
 * PATCH /api/workspaces/[id] — Update workspace config
 *
 * Staff-gated via `createStaffWorkspaceSession` (B5 / sec-09). GET already
 * checks `is_staff`; PATCH/DELETE previously relied only on
 * `.eq('created_by', user.id)`, which is safe today because
 * `client_workspaces.created_by` is always a staff user — but the
 * divergence becomes exploitable the moment co-owner / shared-workspace
 * semantics land. Closing the gap proactively keeps the gate uniform.
 *
 * The lens ownership check still runs against the user-scoped client
 * (lenses stay publisher-owned, `publisher_id = user.id`). The brand-kit
 * check now resolves the caller's personal kit through the service-role
 * resolver (#344 — `brand_kits.publisher_id` is being retired); the
 * workspace UPDATE itself uses the staff session.
 */
export async function PATCH(req: NextRequest, { params }: RouteParams) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // ─── Staff gate (B5 / sec-09) ───
  const session = await createStaffWorkspaceSession(id, user.id)
  if (!session.ok) {
    return staffSessionErrorResponse(session)
  }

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
      // #344: `brand_kits.publisher_id` is being nulled (Stage 2), so the old `.eq('publisher_id')`
      // check would 400 every kit post-migration. A user only ever had ONE kit (legacy
      // UNIQUE(publisher_id)), so "owned by you" == "is your personal kit": resolve it workspace-first
      // via the service-role resolver and match by id. `session.client` is already the service client.
      const { kit } = await resolvePersonalBrandKit(session.client, user.id, 'id')
      if (!kit || (kit as { id: string }).id !== body.brand_kit_id) {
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

  // ─── UPDATE via the staff session (RLS bypassed; staff already verified) ───
  // The session already proved the workspace exists and is not archived.
  // We drop the `.eq('created_by', user.id)` filter because the primary
  // gate is now `is_staff`, and keeping the filter would block any future
  // co-owner semantics (the very brittleness this fix removes).
  const { data: workspace, error } = await session.client
    .from('client_workspaces')
    .update(updates)
    .eq('id', session.workspaceId)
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

/**
 * DELETE /api/workspaces/[id] — Archive (soft delete)
 *
 * Staff-gated (B5 / sec-09) for the same reason as PATCH — keeps the gate
 * uniform across the three handlers (GET / PATCH / DELETE).
 */
export async function DELETE(_req: NextRequest, { params }: RouteParams) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // ─── Staff gate (B5 / sec-09) ───
  const session = await createStaffWorkspaceSession(id, user.id)
  if (!session.ok) {
    return staffSessionErrorResponse(session)
  }

  const { error } = await session.client
    .from('client_workspaces')
    .update({ archived_at: new Date().toISOString() })
    .eq('id', session.workspaceId)

  if (error) {
    console.error('[workspaces] DELETE error:', error)
    return NextResponse.json({ error: 'Failed to archive workspace' }, { status: 500 })
  }

  return NextResponse.json({ success: true })
}
