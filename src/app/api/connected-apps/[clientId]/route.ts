import { NextResponse } from 'next/server'
import { revokeAppForPublisher } from '@/lib/mcp/oauth/store'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Params = { params: Promise<{ clientId: string }> }

/**
 * ENG-1986: disconnect one app from the signed-in person's account. Only their own tokens are
 * revoked, never another person's on the same app. The app's next refresh fails; an access token it
 * already holds runs out within the hour. 404 when this person has nothing live for that app.
 */
export async function DELETE(_request: Request, { params }: Params) {
  const { clientId } = await params
  if (!UUID_RE.test(clientId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    const revoked = await revokeAppForPublisher(user.id, clientId)
    if (revoked === 0) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json({ disconnected: true, revoked })
  } catch (error) {
    console.error('[connected-apps] disconnect failed', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Could not disconnect. Try again.' }, { status: 500 })
  }
}
