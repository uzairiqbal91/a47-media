/**
 * ENG-1526 (part B) — accept or dismiss one suggested Voice/Rules update. Staff only. Accepting
 * applies it through the Voice or Rules saver (`knowledge-suggestions.ts`); on a live client a Voice
 * change is a held draft that still waits for the Voice review.
 */
import { NextRequest, NextResponse } from 'next/server'

import { authorizeShelf, shelfErrorResponse } from '@/lib/knowledge/shelf-access'
import { decideSuggestion } from '@/lib/knowledge/knowledge-suggestions'
import { resolvePublisherDisplayName } from '@/lib/clients/publisher-display-name'
import { isStaffActor } from '@/lib/workspace/resolve-workspace-actor'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Params = { params: Promise<{ workspaceId: string; suggestionId: string }> }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(req: NextRequest, { params }: Params) {
  const { workspaceId, suggestionId } = await params
  const access = await authorizeShelf(workspaceId)
  if (!access.ok) return access.response
  if (!UUID.test(suggestionId)) return NextResponse.json({ error: 'That suggestion is gone.' }, { status: 404 })
  if (!(await isStaffActor(access.client, access.actorUserId))) {
    return NextResponse.json({ error: 'Your account manager decides changes to Voice and Rules.' }, { status: 403 })
  }
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  try {
    const suggestion = await decideSuggestion(access.client, {
      workspaceId: access.workspaceId,
      suggestionId,
      decision: body?.decision,
      edited: body?.edited,
      actorUserId: access.actorUserId,
      actorName: await resolvePublisherDisplayName(access.client, access.actorUserId),
      // Read from the session's workspace row before any write, as the Voice save route does.
      live: isWorkspaceUnlocked((access.workspace as { onboarding_status?: string | null }).onboarding_status ?? null),
      clientName: access.workspace.name,
    })
    return NextResponse.json({ suggestion })
  } catch (e) {
    return shelfErrorResponse(e)
  }
}
