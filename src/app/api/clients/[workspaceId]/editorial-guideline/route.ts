// ============================================================================
// EDITORIAL GUIDELINE EXPORT ENDPOINT — STABLE CONTRACT FOR DOWNSTREAM NEWSROOM
// ============================================================================
//
// This is the contract surface the future Agent Newsroom plan will consume.
// Read this header before changing anything in the response shape.
//
// AUTH MODEL (v1):
//   Staff-only. Every caller goes through createStaffWorkspaceClient, which
//   verifies publishers.is_staff = true. Service-to-service auth (machine
//   tokens, internal-only host check, etc.) is deferred to the downstream
//   newsroom plan. When it lands, this route's gate will be widened — the
//   data shape below should stay stable.
//
// RESPONSE SHAPE (locked at schema_version: 1):
//   {
//     structured_json: EditorialGuidelinePayload,  // see src/lib/clients/editorial-guideline-types.ts
//     rendered_markdown: string,                    // matches docs/editorial_guidelines_samples.md format
//     approved_at: string,                          // ISO timestamp
//     approved_by_name: string | null,              // snapshot at approval time
//     version_number: number,                       // monotonic counter on the parent guideline
//     schema_version: 1
//   }
//
// FALLBACK SEMANTICS (R20):
//   Prefers the row where (is_current = true AND is_approved = true). If
//   the current draft is post-Approved (e.g. AM regenerated after approval
//   but hasn't re-approved), returns the most recent is_approved=true row
//   instead. The prior Approved version stays the export response until
//   the new draft is Approved. 404 only when NO Approved row exists.
//
// VERSIONING POLICY:
//   schema_version: 1 is the contract floor. Additive changes (new optional
//   fields on EditorialGuidelinePayload, new sections in the spec) keep
//   schema_version at 1 — consumers must tolerate unknown sections/fields
//   per the brainstorm's "forward-compat: extras tolerated" rule. Breaking
//   changes (renamed fields, dropped sections, type changes on existing
//   fields) bump schema_version. When the bump lands, this route should
//   support content negotiation via an `Accept-Schema-Version` header or
//   path-prefix (`/v2/editorial-guideline`) — design decision deferred to
//   the downstream newsroom plan when there's a live consumer to break.
//
// STATUS CODES:
//   200 → success (structured + markdown payload)
//   401 → unauthenticated
//   403 → not staff, or workspace missing / archived
//   404 → { error: 'no_approved_version' } — no version has been Approved
// ============================================================================
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceClient } from '@/lib/workspace/staff-workspace-client'
import { getCurrentApprovedVersion } from '@/lib/clients/editorial-guideline-persistence'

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

  const session = await createStaffWorkspaceClient(workspaceId, user.id)
  if (!session) {
    return NextResponse.json(
      { error: 'Workspace not found or staff access denied' },
      { status: 403 },
    )
  }

  const row = await getCurrentApprovedVersion(session.client, { workspaceId })
  if (!row) {
    return NextResponse.json({ error: 'no_approved_version' }, { status: 404 })
  }

  return NextResponse.json({
    structured_json: row.json_payload,
    rendered_markdown: row.rendered_markdown,
    approved_at: row.approved_at,
    approved_by_name: row.approved_by_name,
    version_number: row.version_number,
    schema_version: 1,
  })
}
