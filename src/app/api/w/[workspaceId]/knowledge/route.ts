/**
 * ENG-1524 — a client's knowledge shelf: GET lists it, POST adds a pasted note, idea or post.
 * Files go through `knowledge/upload` + `knowledge/finalize`; Instagram posts through
 * `knowledge/instagram`. Owner and staff only (`authorizeShelf`).
 */

import { NextRequest, NextResponse } from 'next/server'

import { checkRateLimit } from '@/lib/api/rate-limit'
import { authorizeShelf, shelfErrorResponse } from '@/lib/knowledge/shelf-access'
import { addShelfItem, assertShelfRoom, listShelf, pastedItem } from '@/lib/knowledge/shelf-store'
import { shelfChanged } from '@/lib/knowledge/schedule-brief-rebuild'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
// ENG-1526 — a change schedules the brief's rebuild after the response (`shelfChanged`).
export const maxDuration = 300

/** Pasted items per user per hour. */
const MAX_ADDS_PER_HOUR = 120
const HOUR_MS = 60 * 60 * 1000

type Params = { params: Promise<{ workspaceId: string }> }

export async function GET(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const access = await authorizeShelf(workspaceId)
  if (!access.ok) return access.response
  try {
    return NextResponse.json({ items: await listShelf(access.client, access.workspaceId) })
  } catch (e) {
    return shelfErrorResponse(e)
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const access = await authorizeShelf(workspaceId)
  if (!access.ok) return access.response

  const limit = checkRateLimit(`knowledge-add:${access.actorUserId}`, MAX_ADDS_PER_HOUR, HOUR_MS)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Too many additions — try again in ${Math.ceil(limit.retryAfterSec / 60)} minutes.` },
      { status: 429, headers: { 'retry-after': String(limit.retryAfterSec) } },
    )
  }
  try {
    const item = pastedItem((await req.json().catch(() => null)) as Record<string, unknown> | null)
    await assertShelfRoom(access.client, access.workspaceId)
    const added = await addShelfItem(access.client, access.workspaceId, access.actorUserId, item)
    await shelfChanged(access.client, { workspaceId: access.workspaceId, actorUserId: access.actorUserId, clientName: access.workspace.name })
    return NextResponse.json({ item: added })
  } catch (e) {
    return shelfErrorResponse(e)
  }
}
