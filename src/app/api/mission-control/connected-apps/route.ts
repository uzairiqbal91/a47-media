import { NextResponse } from 'next/server'
import { listConnectedApps } from '@/lib/mcp/oauth/store'
import { registeredAppLabel } from '@/lib/mcp/oauth/redirect'
import { findAccountIdByEmail, normalizeLookupEmail, requireStaffActor } from '@/lib/mission-control/staff-connected-apps'

export const dynamic = 'force-dynamic'

/**
 * ENG-2103 — staff only: the MCP apps connected to the person with this email, named by return
 * address exactly like their own Settings › API & MCP › Connected apps list.
 *
 *   GET /api/mission-control/connected-apps?email=person@example.com → { person: { id, email }, apps }
 */
export async function GET(request: Request) {
  const actor = await requireStaffActor('mission-control/connected-apps')
  if (!actor.ok) return actor.response

  const email = normalizeLookupEmail(new URL(request.url).searchParams.get('email'))
  if (!email) return NextResponse.json({ error: 'Enter a full email address.' }, { status: 400 })

  try {
    const personId = await findAccountIdByEmail(email)
    if (!personId) return NextResponse.json({ error: 'No account uses that email.' }, { status: 404 })
    const apps = await listConnectedApps(personId, registeredAppLabel)
    return NextResponse.json({ person: { id: personId, email }, apps })
  } catch (error) {
    console.error('[mission-control/connected-apps] list failed', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Could not load connected apps. Try again.' }, { status: 500 })
  }
}
