import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { listClientWorkspaces } from '@/lib/clients/client-crud'

/**
 * GET /api/clients
 *
 * Staff-only listing of every non-archived client workspace, with denormalised
 * AM + last-editor display names and a `lens_status` derived from the linked
 * lens's master-version state.
 *
 * Auth: caller must be authenticated AND staff (`is_staff(uid) = true`).
 * Unlike the per-workspace routes, there is no workspace to scope into, so
 * staff verification runs directly via the `is_staff` RPC on a service client.
 *
 * 200 → `{ clients: ClientListItem[] }` (sorted overdue-first, then by
 *        `next_refresh_due` ascending, nulls last)
 * 401 → not authenticated
 * 403 → not staff
 */
export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const service = await createServiceClient()
  const { data: isStaff } = await service.rpc('is_staff', { uid: user.id })
  if (isStaff !== true) {
    return NextResponse.json(
      { error: 'Staff access required' },
      { status: 403 }
    )
  }

  const clients = await listClientWorkspaces(service)
  return NextResponse.json({ clients })
}
