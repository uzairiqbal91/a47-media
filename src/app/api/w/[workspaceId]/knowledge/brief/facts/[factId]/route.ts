/**
 * ENG-1526 — decide one fact the brief found: `{ decision: 'confirm' }` adds it to the client's
 * Confirmed facts, stamped with who vouched (staff only, as in the Rules editor); `{ decision:
 * 'dismiss' }` marks it not a fact, and it stays dismissed when the brief is rebuilt.
 */
import { NextRequest, NextResponse } from 'next/server'

import { authorizeShelf, shelfErrorResponse } from '@/lib/knowledge/shelf-access'
import { decideBriefFact } from '@/lib/knowledge/knowledge-brief'
import { resolvePublisherDisplayName } from '@/lib/clients/publisher-display-name'
import { isStaffActor } from '@/lib/workspace/resolve-workspace-actor'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Params = { params: Promise<{ workspaceId: string; factId: string }> }

export async function POST(req: NextRequest, { params }: Params) {
  const { workspaceId, factId } = await params
  const access = await authorizeShelf(workspaceId)
  if (!access.ok) return access.response
  if (!/^f[0-9a-z]{1,13}$/.test(factId)) return NextResponse.json({ error: 'That fact is no longer in the brief.' }, { status: 404 })
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  try {
    const [isStaff, displayName] = await Promise.all([
      isStaffActor(access.client, access.actorUserId),
      resolvePublisherDisplayName(access.client, access.actorUserId),
    ])
    const fact = await decideBriefFact(access.client, {
      workspaceId: access.workspaceId,
      factId,
      decision: body?.decision,
      actor: { userId: access.actorUserId, displayName, isStaff },
    })
    return NextResponse.json({ fact })
  } catch (e) {
    return shelfErrorResponse(e)
  }
}
