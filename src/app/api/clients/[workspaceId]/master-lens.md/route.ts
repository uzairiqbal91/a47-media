import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { buildMasterLensFilename } from '@/lib/clients/master-lens-filename'

/**
 * GET /api/clients/[workspaceId]/master-lens.md
 *
 * Staff-session-authed download of the workspace's Definitive Master Lens as
 * `text/markdown` with `Content-Disposition: attachment` so the browser
 * triggers a file download. Used by the Download action on the
 * `/dashboard/clients` index table when the workspace has a Definitive
 * master lens.
 *
 * Sibling routes:
 *   - `/api/v1/clients/[workspaceId]/master-lens.md` — bearer-authed equivalent
 *     for external services. Same payload, different auth model.
 *
 * Filters on `is_definitive=true` (NOT `is_current=true`) so a Definitive
 * version that was already promoted is served even if a subsequent regenerate
 * created a newer draft. Mirrors U9's behavior.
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

  const { name, slug } = session.workspace

  // Look up the Definitive Master Lens row. is_definitive is the promotion
  // flag; the prior Definitive row (if any) was atomically cleared by the
  // promote_master_to_definitive RPC, so exactly zero or one row matches.
  const { data: lensRow, error: lensError } = await session.client
    .from('lens_versions')
    .select(
      'version_number, created_at, json_payload, lens_id, lenses!inner(client_workspace_id, archived_at)'
    )
    .eq('lens_type', 'master')
    .eq('is_definitive', true)
    .eq('lenses.client_workspace_id', workspaceId)
    .is('lenses.archived_at', null)
    .order('version_number', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (lensError) {
    console.error('[master-lens.md] lens lookup failed', lensError)
    return NextResponse.json({ error: 'server_error' }, { status: 500 })
  }
  if (!lensRow) {
    // Mirror the v1 route's body shape — `not_found` is the stable contract
    // (no_definitive_lens leaks state shape and confuses staff UI tooling
    // that already keys on the 404 body).
    return NextResponse.json({ error: 'not_found' }, { status: 404 })
  }

  const jsonPayload = lensRow.json_payload as
    | { master_lens_md?: unknown }
    | null
  const masterLensMd =
    jsonPayload && typeof jsonPayload.master_lens_md === 'string'
      ? jsonPayload.master_lens_md
      : null
  if (!masterLensMd) {
    console.error(
      '[master-lens.md] definitive lens row exists but master_lens_md is missing',
      { workspaceId, version: lensRow.version_number }
    )
    return NextResponse.json({ error: 'server_error' }, { status: 500 })
  }

  const filename = buildMasterLensFilename(
    { id: workspaceId, slug, name },
    lensRow.version_number as number,
  )
  const updatedAt = new Date(lensRow.created_at as string)

  return new Response(masterLensMd, {
    status: 200,
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      // Quote-and-encode the filename: ASCII-only fallback in `filename=`,
      // UTF-8 in `filename*=` per RFC 5987. Our slug helper already produces
      // ASCII so the two values are identical here, but keeping the dual
      // form means future non-ASCII publication names don't break the
      // browser download.
      'Content-Disposition': `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(
        filename
      )}`,
      'X-Lens-Version': String(lensRow.version_number),
      'X-Lens-Updated': updatedAt.toISOString(),
      'Cache-Control': 'private, no-cache',
    },
  })
}

