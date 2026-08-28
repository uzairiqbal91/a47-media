import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import {
  patchClientWorkspace,
  type ClientPatchUpdates,
} from '@/lib/clients/client-crud'
import { isValidSlug } from '@/lib/workspace/workspace-types'

/**
 * GET /api/clients/[workspaceId] — staff-scoped client detail
 * PATCH /api/clients/[workspaceId] — optimistic-locking PATCH with audit log
 *
 * Both routes go through `createStaffWorkspaceSession` (B4 / rel-005) which
 * combines the `is_staff` RPC check and the workspace lookup, returning a
 * discriminated result so infra failures map to 500 (logged) and genuine
 * "not staff / not found" failures collapse to 403 (no enumeration leak).
 * Operator-owned routes at `/api/workspaces/[id]` stay single-owner; this
 * route is the Clients-section staff entry point.
 */

type Params = { params: Promise<{ workspaceId: string }> }

export async function GET(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const session = await createStaffWorkspaceSession(workspaceId, user.id)
  if (!session.ok) {
    return staffSessionErrorResponse(session)
  }

  return NextResponse.json({ workspace: session.workspace })
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const session = await createStaffWorkspaceSession(workspaceId, user.id)
  if (!session.ok) {
    return staffSessionErrorResponse(session)
  }

  const body = (await req.json().catch(() => ({}))) as {
    expected_version?: unknown
    name?: unknown
    slug?: unknown
    am_user_id?: unknown
    editorial_owner_name?: unknown
    primary_beats?: unknown
    next_refresh_due?: unknown
    interview_date?: unknown
    is_test?: unknown
  }

  if (typeof body.expected_version !== 'number') {
    return NextResponse.json(
      { error: 'expected_version (number) is required' },
      { status: 400 }
    )
  }

  const updates: ClientPatchUpdates = {}

  if (body.name !== undefined) {
    if (typeof body.name !== 'string' || body.name.trim().length === 0) {
      return NextResponse.json(
        { error: 'name cannot be empty' },
        { status: 400 }
      )
    }
    updates.name = body.name.trim()
  }

  if (body.slug !== undefined) {
    if (typeof body.slug !== 'string' || !isValidSlug(body.slug)) {
      return NextResponse.json(
        { error: 'Invalid slug format' },
        { status: 400 }
      )
    }
    updates.slug = body.slug
  }

  if (body.am_user_id !== undefined) {
    if (body.am_user_id !== null) {
      if (typeof body.am_user_id !== 'string') {
        return NextResponse.json(
          { error: 'am_user_id must be a uuid string or null' },
          { status: 400 }
        )
      }
      // Verify the target publisher exists AND is staff. The UI in U9 also
      // filters the AM dropdown to staff, but enforce here so direct API
      // callers can't assign a non-staff user as account manager.
      const { data: target } = await session.client
        .from('publishers')
        .select('id, is_staff')
        .eq('id', body.am_user_id)
        .maybeSingle()
      if (!target) {
        return NextResponse.json(
          { error: 'am_user_id does not match an existing publisher' },
          { status: 400 }
        )
      }
      if ((target as { is_staff?: boolean }).is_staff !== true) {
        return NextResponse.json(
          { error: 'am_user_id must reference a staff user' },
          { status: 400 }
        )
      }
    }
    updates.am_user_id = body.am_user_id as string | null
  }

  if (body.editorial_owner_name !== undefined) {
    if (
      body.editorial_owner_name !== null &&
      typeof body.editorial_owner_name !== 'string'
    ) {
      return NextResponse.json(
        { error: 'editorial_owner_name must be a string or null' },
        { status: 400 }
      )
    }
    updates.editorial_owner_name =
      typeof body.editorial_owner_name === 'string'
        ? body.editorial_owner_name.trim() || null
        : null
  }

  if (body.primary_beats !== undefined) {
    if (
      !Array.isArray(body.primary_beats) ||
      body.primary_beats.some(b => typeof b !== 'string')
    ) {
      return NextResponse.json(
        { error: 'primary_beats must be an array of strings' },
        { status: 400 }
      )
    }
    updates.primary_beats = (body.primary_beats as string[]).map(b => b.trim()).filter(Boolean)
  }

  if (body.next_refresh_due !== undefined) {
    if (body.next_refresh_due === null) {
      updates.next_refresh_due = null
    } else if (
      typeof body.next_refresh_due === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(body.next_refresh_due)
    ) {
      updates.next_refresh_due = body.next_refresh_due
    } else {
      return NextResponse.json(
        { error: 'next_refresh_due must be an ISO date (YYYY-MM-DD) or null' },
        { status: 400 }
      )
    }
  }

  if (body.interview_date !== undefined) {
    if (body.interview_date === null) {
      updates.interview_date = null
    } else if (typeof body.interview_date === 'string') {
      const parsed = new Date(body.interview_date)
      if (Number.isNaN(parsed.getTime())) {
        return NextResponse.json(
          { error: 'interview_date must be an ISO timestamp or null' },
          { status: 400 }
        )
      }
      updates.interview_date = parsed.toISOString()
    } else {
      return NextResponse.json(
        { error: 'interview_date must be an ISO timestamp or null' },
        { status: 400 }
      )
    }
  }

  // ENG-436 — the "test client" switch. `false` is a meaningful value here (it is how staff correct
  // a workspace the migration pre-flagged by name), so the presence check is `!== undefined` and the
  // type check is strict: a truthy string like "yes" must 400, not coerce into a flag that removes a
  // client from the launchpad grid and every total on the page.
  if (body.is_test !== undefined) {
    if (typeof body.is_test !== 'boolean') {
      return NextResponse.json(
        { error: 'is_test must be a boolean' },
        { status: 400 }
      )
    }
    updates.is_test = body.is_test
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json(
      { error: 'No fields to update' },
      { status: 400 }
    )
  }

  const result = await patchClientWorkspace(session.client, {
    workspaceId,
    expectedVersion: body.expected_version,
    updates,
    changedByUserId: user.id,
  })

  if (result.status === 'not_found') {
    return NextResponse.json({ error: 'Workspace not found' }, { status: 404 })
  }
  if (result.status === 'stale') {
    return NextResponse.json(
      { error: 'stale', current_version: result.currentVersion },
      { status: 409 }
    )
  }
  if (result.status === 'slug_conflict') {
    return NextResponse.json(
      { error: 'Slug already taken' },
      { status: 409 }
    )
  }
  return NextResponse.json({ workspace: result.workspace })
}
