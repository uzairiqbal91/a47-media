/**
 * ENG-1524 — a client's knowledge shelf: GET lists it, POST adds a pasted note, idea or post.
 * Files go through `knowledge/upload` + `knowledge/finalize`; Instagram posts through
 * `knowledge/instagram`. Owner and staff only (`authorizeShelf`).
 */

import { NextRequest, NextResponse } from 'next/server'

import { checkRateLimit } from '@/lib/api/rate-limit'
import { authorizeShelf, shelfErrorResponse } from '@/lib/knowledge/shelf-access'
import { addShelfItem, assertShelfRoom, listShelf, pastedItem } from '@/lib/knowledge/shelf-store'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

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
    return NextResponse.json({ item: await addShelfItem(access.client, access.workspaceId, access.actorUserId, item) })
  } catch (e) {
    return shelfErrorResponse(e)
  }
}
