/**
 * ENG-1524 — one shelf item: PATCH turns it on or off (an item that is off stays on the shelf and no
 * agent reads it), DELETE removes it and its file for good. Owner and staff only.
 */

import { NextRequest, NextResponse } from 'next/server'

import { authorizeShelf, shelfErrorResponse } from '@/lib/knowledge/shelf-access'
import { deleteShelfItem, setShelfItemEnabled } from '@/lib/knowledge/shelf-store'
import { shelfChanged } from '@/lib/knowledge/schedule-brief-rebuild'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
// ENG-1526 — a change schedules the brief's rebuild after the response (`shelfChanged`).
export const maxDuration = 300

type Params = { params: Promise<{ workspaceId: string; itemId: string }> }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function PATCH(req: NextRequest, { params }: Params) {
  const { workspaceId, itemId } = await params
  const access = await authorizeShelf(workspaceId)
  if (!access.ok) return access.response
  if (!UUID.test(itemId)) return NextResponse.json({ error: 'That item is not on this shelf.' }, { status: 404 })

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (typeof body?.isEnabled !== 'boolean') {
    return NextResponse.json({ error: 'Say whether the item should be on or off.' }, { status: 400 })
  }
  try {
    const item = await setShelfItemEnabled(access.client, access.workspaceId, itemId, body.isEnabled)
    await shelfChanged(access.client, { workspaceId: access.workspaceId, actorUserId: access.actorUserId, clientName: access.workspace.name })
    return NextResponse.json({ item })
  } catch (e) {
    return shelfErrorResponse(e)
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const { workspaceId, itemId } = await params
  const access = await authorizeShelf(workspaceId)
  if (!access.ok) return access.response
  if (!UUID.test(itemId)) return NextResponse.json({ error: 'That item is not on this shelf.' }, { status: 404 })
  try {
    await deleteShelfItem(access.client, access.workspaceId, itemId)
    await shelfChanged(access.client, { workspaceId: access.workspaceId, actorUserId: access.actorUserId, clientName: access.workspace.name })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return shelfErrorResponse(e)
  }
}
