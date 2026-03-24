import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { verifyCutoverReadiness } from '@/lib/workspace/cutover-verification'

/**
 * GET /api/workspaces/cutover-status
 *
 * Returns a report on whether it's safe to SET NOT NULL on client_workspace_id
 * columns. This is the gate for removing old /dashboard routes.
 */
export async function GET() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const serviceClient = await createServiceClient()
  const report = await verifyCutoverReadiness(serviceClient)

  return NextResponse.json(report)
}
