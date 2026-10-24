/**
 * ENG-1524 — "Pull recent Instagram posts": read the client's connected Instagram's last posts and add
 * the ones the shelf does not have, so the agents can learn how the brand already writes. One paid
 * read (≤ $0.15, recorded against the workspace). An unknown outcome is said to be unknown, never
 * retried here — pulling again only adds what is missing.
 */

import { NextRequest, NextResponse } from 'next/server'

import { checkRateLimit } from '@/lib/api/rate-limit'
import { authorizeShelf, shelfErrorResponse } from '@/lib/knowledge/shelf-access'
import { pullInstagramPosts } from '@/lib/knowledge/shelf-store'
import { shelfChanged } from '@/lib/knowledge/schedule-brief-rebuild'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
// The read waits up to 78 s for Apify (`ACCOUNT_POSTS_WAIT_MS`); then the brief's rebuild (`shelfChanged`).
export const maxDuration = 300

/** Pulls per user per hour: each one is a paid read. */
const MAX_PULLS_PER_HOUR = 6
const HOUR_MS = 60 * 60 * 1000

export async function POST(_req: NextRequest, { params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params
  const access = await authorizeShelf(workspaceId)
  if (!access.ok) return access.response

  const limit = checkRateLimit(`knowledge-instagram:${access.actorUserId}`, MAX_PULLS_PER_HOUR, HOUR_MS)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Too many pulls — try again in ${Math.ceil(limit.retryAfterSec / 60)} minutes.` },
      { status: 429, headers: { 'retry-after': String(limit.retryAfterSec) } },
    )
  }

  try {
    const result = await pullInstagramPosts(access.client, access.workspaceId, access.actorUserId)
    switch (result.status) {
      case 'added':
        if (result.added.length > 0) await shelfChanged(access.client, { workspaceId: access.workspaceId, actorUserId: access.actorUserId, clientName: access.workspace.name })
        return NextResponse.json({ items: result.added, alreadyOnShelf: result.alreadyOnShelf, handle: result.handle })
      case 'no_instagram':
        return NextResponse.json(
          { error: 'This client has no Instagram connected. Connect it under Connections, or paste posts instead.', code: 'no_instagram' },
          { status: 409 },
        )
      case 'nothing_found':
        return NextResponse.json({
          items: [],
          alreadyOnShelf: 0,
          handle: result.handle,
          // Also what an account Instagram no longer has comes back as (ENG-1524 test: a renamed handle).
          message: `We could not find any posts by @${result.handle} from the last six months. If the account was renamed, reconnect it under Connections, or paste posts instead.`,
        })
      case 'indeterminate':
        return NextResponse.json(
          { error: `Reading @${result.handle} took too long to tell whether it worked. Wait a minute, then pull again — only posts not on the shelf will be added.`, code: 'indeterminate' },
          { status: 504 },
        )
      case 'unavailable':
        return NextResponse.json(
          { error: `@${result.handle}'s posts could not be read just now. Try again later, or paste posts instead.`, code: 'unavailable' },
          { status: 502 },
        )
    }
  } catch (e) {
    return shelfErrorResponse(e)
  }
}
