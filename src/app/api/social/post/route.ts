import { NextRequest, NextResponse } from 'next/server'
import { after } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import type { SocialPlatform } from '@/lib/social/post-helpers'
import { workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { preparePublish, submitPublish } from '@/lib/social/publish-headless'
import { durableDisplayLinks } from '@/lib/storage/durable-display-links'

export const maxDuration = 120

// Typed twin of VALID_SOCIAL_PLATFORMS (src/lib/social/posting-registry.ts).
// Kept local because this route needs the Set to narrow `platform` to
// SocialPlatform; the shared constant is a ReadonlySet<string> and cannot.
// Same six members — update both together.
const VALID_PLATFORMS = new Set<SocialPlatform>(['youtube', 'tiktok', 'facebook', 'instagram', 'linkedin', 'x'])

/**
 * POST /api/social/post
 *
 * Unified social posting route. Delegates to Post for Me's API.
 * Uses fire-and-forget pattern: returns 200 immediately, posts in background via after().
 * Status updates come via webhook (Unit 4) or cleanupStalePosts as safety net.
 *
 * ─── ENG-536: this route authenticates, and nothing else ───
 *
 * Every gate, the connection lookup, the compliance chokepoint, the atomic `uploading` claim and
 * the Post for Me submission now live in `src/lib/social/publish-headless.ts`, because the daily
 * editorial routine (ENG-529) has to run all of them from a cron with no browser session. Two
 * copies of a gate stack are two gate stacks, and the ones that matter here — the workspace
 * predicate, the approval gate, the source-provenance gate, the compliance chokepoint — are exactly
 * the ones a divergence would be worst in.
 *
 * So the split is: this file resolves WHO is asking (`getUser`), and `preparePublish` decides
 * whether that person may publish this piece to that account. The refusals come back with the HTTP
 * status and body this route has always returned, so the contract is unchanged; a failed workspace
 * resolve is forwarded whole and rendered by `workspaceActorErrorResponse`, so even that response
 * is the identical object rather than a copy of it.
 *
 * The `after(...)` split stays here: the browser gets its 200 as soon as the row is claimed, and
 * the provider call finishes in the background. The cron calls the same two phases back to back.
 */
export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    {
      const capabilityDenial = await forbidIfExternal(await createServiceClient(), user.id)
      if (capabilityDenial) return capabilityDenial
    }

    const body = await req.json()
    const { contentOutputId, platform, postType, payload, workspaceId, includeSources, postNow } = body as {
      contentOutputId: string
      platform: SocialPlatform
      postType?: string
      payload?: Record<string, unknown>
      workspaceId?: string
      includeSources?: boolean
      /** ENG-1666 — the operator confirmed posting a piece Today still has booked for later. */
      postNow?: boolean
    }

    if (!contentOutputId || !platform || !VALID_PLATFORMS.has(platform)) {
      return NextResponse.json({ error: 'contentOutputId and valid platform are required' }, { status: 400 })
    }

    const serviceClient = await createServiceClient()

    // The signed-in operator is BOTH the actor whose authority is checked and the publisher the post
    // is booked to. Those two roles separate only for the daily routine, where the person who
    // confirmed the plan and the account the routine acts as need not be the same human.
    const prepared = await preparePublish(serviceClient, {
      contentOutputId,
      // IDOR protection: a supplied `workspaceId` binds the output to that exact client — it can
      // only NARROW the lookup, never widen it. Every gate keys on the SERVER value regardless.
      workspaceId: workspaceId ?? null,
      platform,
      actorUserId: user.id,
      publisherUserId: user.id,
      postType,
      // ENG-588 — a signed picture link copied into the composer is posted as its stored pointer.
      payload: payload ? durableDisplayLinks(payload) : null,
      includeSources,
      postNow: postNow === true,
      reason: { kind: 'operator' },
    })

    if (!prepared.ok) {
      // A failed workspace resolve is rendered by its own mapper, so this route stays
      // indistinguishable from one that called `resolveWorkspaceActor` itself.
      if (prepared.actorFailure) return workspaceActorErrorResponse(prepared.actorFailure)
      const http = prepared.http ?? { status: 500, body: { error: 'Failed to submit post' } }
      return NextResponse.json(http.body, { status: http.status })
    }

    // Fire-and-forget: submit to Post for Me in background.
    after(async () => {
      await submitPublish(prepared)
    })

    return NextResponse.json({
      success: true,
      status: 'uploading',
      sourcesOmitted: prepared.sourcesOmitted,
    })
  } catch (error) {
    console.error('[social-post] Request error:', error)
    return NextResponse.json({ error: 'Failed to submit post' }, { status: 500 })
  }
}
