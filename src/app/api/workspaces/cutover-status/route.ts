import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { verifyCutoverReadiness } from '@/lib/workspace/cutover-verification'

/**
 * GET /api/workspaces/cutover-status
 *
 * Returns a report on whether it's safe to SET NOT NULL on client_workspace_id
 * columns. This is the gate for removing old /dashboard routes.
 *
 * Staff-only — the report exposes platform-wide row counts across publishers
 * and client_workspaces (sec-new-02). The auth gate uses the is_staff() SQL
 * helper directly because cutover status isn't workspace-scoped.
 */
export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const serviceClient = await createServiceClient()

  // Staff check. Parameter name matches the is_staff(uid uuid) signature.
  // RPC errors surface as 500 so on-call sees infra failure distinct from
  // permission denial — same shape staffSessionErrorResponse uses for the
  // workspace-scoped routes.
  const { data: staffCheck, error: rpcErr } = await serviceClient.rpc('is_staff', {
    uid: user.id,
  })
  if (rpcErr) {
    // ENG-2488 — the RPC's own message goes to the log, not the reply.
    console.error('[cutover-status] is_staff failed:', rpcErr.message ?? 'is_staff RPC failed')
    return NextResponse.json(
      { error: 'staff_check_failed', detail: 'The staff check could not run. Please try again.' },
      { status: 500 },
    )
  }
  if (staffCheck !== true) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const report = await verifyCutoverReadiness(serviceClient)
  return NextResponse.json(report)
}
