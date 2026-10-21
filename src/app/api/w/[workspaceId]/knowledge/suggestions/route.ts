/**
 * ENG-1526 (part B) — suggested Voice and Rules updates from the knowledge shelf. GET lists them
 * (owner and staff). POST runs a check: one paid model call (~5–20¢), staff only, because what it
 * proposes changes the documents the writer is held to.
 */
import { NextRequest, NextResponse } from 'next/server'

import { checkRateLimit } from '@/lib/api/rate-limit'
import { authorizeShelf, shelfErrorResponse } from '@/lib/knowledge/shelf-access'
import { generateSuggestions, listSuggestions } from '@/lib/knowledge/knowledge-suggestions'
import { isStaffActor } from '@/lib/workspace/resolve-workspace-actor'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
// The check runs inside the request: up to 150 s for the model, plus reading and saving.
export const maxDuration = 300

const MAX_CHECKS_PER_HOUR = 6
const HOUR_MS = 60 * 60 * 1000

type Params = { params: Promise<{ workspaceId: string }> }

export async function GET(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const access = await authorizeShelf(workspaceId)
  if (!access.ok) return access.response
  try {
    return NextResponse.json({ suggestions: await listSuggestions(access.client, access.workspaceId) })
  } catch (e) {
    return shelfErrorResponse(e)
  }
}

export async function POST(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const access = await authorizeShelf(workspaceId)
  if (!access.ok) return access.response
  if (!(await isStaffActor(access.client, access.actorUserId))) {
    return NextResponse.json({ error: 'Your account manager checks Voice and Rules against the shelf.' }, { status: 403 })
  }
  const limit = checkRateLimit(`knowledge-suggestions:${access.actorUserId}`, MAX_CHECKS_PER_HOUR, HOUR_MS)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Too many checks — try again in ${Math.ceil(limit.retryAfterSec / 60)} minutes.` },
      { status: 429, headers: { 'retry-after': String(limit.retryAfterSec) } },
    )
  }
  try {
    const result = await generateSuggestions(access.client, { workspaceId: access.workspaceId, actorUserId: access.actorUserId, clientName: access.workspace.name })
    return NextResponse.json({ ...result, suggestions: await listSuggestions(access.client, access.workspaceId) })
  } catch (e) {
    return shelfErrorResponse(e)
  }
}
