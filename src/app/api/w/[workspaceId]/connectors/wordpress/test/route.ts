import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { testWordPressConnection } from '@/lib/social/wordpress/wordpress-client'
import { guestCheckResponse } from '@/lib/workspace/access-refusals'
import { checkGuestConnector } from '@/lib/workspace/guest-own-account'

// The connection test can fall through REST (30s) → XML-RPC (30s) serially, so give
// it headroom over the ~60s worst case.
export const maxDuration = 60

// POST — verify WordPress credentials without persisting them.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const actor = await resolveWorkspaceActor(workspaceId, user.id)
    if (!actor.ok) return workspaceActorErrorResponse(actor)
    const guestDenial = guestCheckResponse(await checkGuestConnector(actor))
    if (guestDenial) return guestDenial

    const body = await request.json().catch(() => ({}))
    const siteId = String(body.siteUrl ?? '').trim()
    const username = String(body.username ?? '').trim()
    const appPassword = String(body.appPassword ?? '').trim()

    if (!siteId || !username || !appPassword) {
      return NextResponse.json(
        { success: false, message: 'Site URL, username, and application password are all required.' },
        { status: 400 },
      )
    }

    const result = await testWordPressConnection({ siteId, username, appPassword })
    return NextResponse.json(result, { status: result.success ? 200 : 400 })
  } catch (error) {
    console.error('[wordpress connector test]', error)
    return NextResponse.json({ success: false, message: 'Failed to test WordPress connection' }, { status: 500 })
  }
}
