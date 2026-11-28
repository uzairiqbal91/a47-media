import { NextResponse } from 'next/server'
import { revokeAppForPublisher } from '@/lib/mcp/oauth/store'
import { requireStaffActor, UUID_RE } from '@/lib/mission-control/staff-connected-apps'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ publisherId: string; clientId: string }> }

/**
 * ENG-2103 — staff only: disconnect one MCP app from another person's account, with the same
 * `revokeAppForPublisher` the person's own Disconnect uses. The app's next refresh fails; an access
 * token it already holds runs out within the hour. 404 when that person has nothing live for the app.
 */
export async function DELETE(_request: Request, { params }: Params) {
  const actor = await requireStaffActor('mission-control/connected-apps')
  if (!actor.ok) return actor.response

  const { publisherId, clientId } = await params
  if (!UUID_RE.test(publisherId) || !UUID_RE.test(clientId)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  try {
    const revoked = await revokeAppForPublisher(publisherId, clientId)
    console.info('[mission-control/connected-apps] staff disconnect', { staffId: actor.userId, publisherId, clientId, revoked })
    if (revoked === 0) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ disconnected: true, revoked })
  } catch (error) {
    console.error('[mission-control/connected-apps] disconnect failed', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Could not disconnect. Try again.' }, { status: 500 })
  }
}
