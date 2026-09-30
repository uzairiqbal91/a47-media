/**
 * PATCH / DELETE /api/w/[workspaceId]/feeds/[feedId] — ENG-551 (ENG-529 U2a).
 *
 * Turn one of a workspace's feeds on or off, or remove it.
 *
 * Both are side-effecting, so both re-verify the human actor and both carry `requireOnboarded` —
 * authorising once elsewhere and trusting it here is how a revoked staff flag keeps working for the
 * rest of a session.
 *
 * The workspace id is not decoration: every store call filters on `client_workspace_id` AS WELL AS
 * the row id, so an actor authorised for workspace A cannot flip or delete a row belonging to
 * workspace B by guessing its uuid. A 404 is returned for "no such feed in THIS workspace", which is
 * the same answer either way and leaks nothing about other workspaces' rows.
 *
 * Disabling is not deleting. A disabled feed keeps its fetch history and its place in the list; the
 * cron simply stops counting it among the workspace's sources. Removing drops the subscription only
 * — articles already ingested under that slug are global rows that may be another workspace's
 * candidates, and are the evidence behind anything already planned from them.
 *
 * 200 → the updated feed (PATCH) or `{ removed: true }` (DELETE)
 * 400 → malformed body
 * 401 → not authenticated
 * 403 → not the workspace's creator and not staff, or the workspace is not live yet
 * 404 → no such feed in this workspace
 * 500 → the store failed
 */

import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { removeWorkspaceFeed, setWorkspaceFeedEnabled } from '@/lib/feed/workspace-feeds'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Params = { params: Promise<{ workspaceId: string; feedId: string }> }

const patchSchema = z.object({ enabled: z.boolean() })

export async function PATCH(req: NextRequest, { params }: Params) {
  const { workspaceId, feedId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, {
    requireOnboarded: true,
  })
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  // External Mission Control users are blocked. Regular creators and staff can.
  {
    const capabilityDenial = await forbidIfExternal(await createServiceClient(), user.id)
    if (capabilityDenial) return capabilityDenial
  }

  const parsed = patchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Say whether the feed should be on or off.' },
      { status: 400 },
    )
  }

  try {
    const feed = await setWorkspaceFeedEnabled(actor.client, {
      workspaceId,
      feedId,
      enabled: parsed.data.enabled,
    })
    if (!feed) {
      return NextResponse.json({ error: 'That feed is not on this list.' }, { status: 404 })
    }
    return NextResponse.json({ feed })
  } catch (err) {
    console.error('[feeds] enable/disable failed', err)
    return NextResponse.json({ error: 'Could not change that feed.' }, { status: 500 })
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const { workspaceId, feedId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, {
    requireOnboarded: true,
  })
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  // External Mission Control users are blocked. Regular creators and staff can.
  {
    const capabilityDenial = await forbidIfExternal(await createServiceClient(), user.id)
    if (capabilityDenial) return capabilityDenial
  }

  try {
    const removed = await removeWorkspaceFeed(actor.client, { workspaceId, feedId })
    if (!removed) {
      return NextResponse.json({ error: 'That feed is not on this list.' }, { status: 404 })
    }
    return NextResponse.json({ removed: true })
  } catch (err) {
    console.error('[feeds] remove failed', err)
    return NextResponse.json({ error: 'Could not remove that feed.' }, { status: 500 })
  }
}
