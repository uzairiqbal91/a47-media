import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'

/**
 * GET /api/clients/[workspaceId]/lens-versions?type=sample|qa|master
 *
 * Returns the version history for the (workspace, lens_type) pair, ordered
 * newest first. Includes the full `json_payload` so the U10 history accordion
 * can render expanded previews without a second round-trip — version payloads
 * are small Markdown strings in v1.
 *
 * Auth: staff via `createStaffWorkspaceClient`. Same cross-staff access model
 * as the rest of the Clients pipeline.
 *
 * 200 → `{ versions: Array<{ id, version_number, created_at, created_by_name, json_payload, is_current, is_definitive }> }`
 *       Empty `versions` array when no lens row exists yet.
 * 400 → invalid `type` query param
 * 401 → not authenticated
 * 403 → not staff, or workspace missing / archived
 */

const VALID_LENS_TYPES = ['sample', 'qa', 'master'] as const
type LensType = (typeof VALID_LENS_TYPES)[number]

type Params = { params: Promise<{ workspaceId: string }> }

export async function GET(req: NextRequest, { params }: Params) {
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

  const type = req.nextUrl.searchParams.get('type') as LensType | null
  if (!type || !VALID_LENS_TYPES.includes(type)) {
    return NextResponse.json(
      { error: `type query param must be one of: ${VALID_LENS_TYPES.join(', ')}` },
      { status: 400 }
    )
  }

  // Find the lens row first (may not exist yet — return empty list).
  // Soft-delete filter so archived lenses don't surface version history.
  const { data: lens } = await session.client
    .from('lenses')
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .eq('lens_type', type)
    .is('archived_at', null)
    .maybeSingle()

  if (!lens?.id) {
    return NextResponse.json({ versions: [] })
  }

  // Pull all versions for that lens, newest first.
  const { data: versions, error: versionsError } = await session.client
    .from('lens_versions')
    .select('id, version_number, json_payload, created_at, created_by, is_current, is_definitive')
    .eq('lens_id', lens.id)
    .order('version_number', { ascending: false })

  if (versionsError) {
    return NextResponse.json(
      { error: 'Failed to load lens versions', detail: versionsError.message },
      { status: 500 }
    )
  }

  const rows = (versions ?? []) as Array<{
    id: string
    version_number: number
    json_payload: Record<string, unknown> | null
    created_at: string
    created_by: string | null
    is_current: boolean
    is_definitive: boolean
  }>

  // Batch-resolve creator display names via a single .in() lookup.
  const creatorIds = Array.from(
    new Set(rows.map(r => r.created_by).filter((id): id is string => !!id))
  )
  let nameMap = new Map<string, string>()
  if (creatorIds.length > 0) {
    const { data: publishers } = await session.client
      .from('publishers')
      .select('id, name, display_name')
      .in('id', creatorIds)
    nameMap = new Map(
      (publishers ?? []).map(p => {
        const row = p as {
          id: string
          name: string | null
          display_name: string | null
        }
        return [row.id, row.display_name || row.name || 'Unknown']
      })
    )
  }

  return NextResponse.json({
    versions: rows.map(r => ({
      id: r.id,
      version_number: r.version_number,
      created_at: r.created_at,
      created_by_name: r.created_by ? nameMap.get(r.created_by) ?? 'Unknown' : null,
      json_payload: r.json_payload ?? {},
      is_current: r.is_current,
      is_definitive: r.is_definitive,
    })),
  })
}
