/**
 * GET / POST /api/w/[workspaceId]/feeds — ENG-551 (ENG-529 U2a).
 *
 * The workspace's own news feeds: what it reads, and adding one.
 *
 * ── Authorization ──
 *
 * `resolveWorkspaceActor` — creator OR staff, the single workspace predicate. The GET is a READ
 * surface and is deliberately NOT gated on onboarding: the setup interview that configures these
 * feeds has to be able to show the current list, and folding the go-live gate into a read would make
 * the list unreachable at exactly the moment it is being built. The POST is side-effecting — it
 * makes an outbound fetch and writes a row — so it carries `requireOnboarded`, per the standing rule
 * that a workspace which has not gone live must not be DRIVEN.
 *
 * ── Why POST is rate limited ──
 *
 * POST performs a server-side fetch of an address the caller chose. That is metered even though it
 * costs no credits: without a cap, a loop of POSTs is an outbound request amplifier pointed wherever
 * the caller likes. `safeFetch` stops it reaching anywhere private; the rate limit stops it being
 * used in volume at all.
 *
 * 200 → the feed list (GET), 201 → the added feed (POST)
 * 400 → malformed body
 * 401 → not authenticated
 * 403 → not the workspace's creator and not staff (or, on POST, not live yet)
 * 422 → the address is not a usable feed, in a sentence the client can act on
 * 429 → over the per-user cap
 * 500 → the store failed
 */

import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { checkRateLimit } from '@/lib/api/rate-limit'
import { FEED_TIERS } from '@/lib/feed/sources'
import { addWorkspaceFeed, listWorkspaceFeeds } from '@/lib/feed/workspace-feeds'
import { ROUTINE_FEED_SUGGESTIONS } from '@/lib/feed/routine-feed-suggestions'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
// One outbound probe, capped at a 10 s timeout, plus the insert.
export const maxDuration = 30

type Params = { params: Promise<{ workspaceId: string }> }

/** Six adds a minute per person: far above any real use, far below a loop. */
const ADD_FEED_MAX_PER_WINDOW = 6
const ADD_FEED_WINDOW_MS = 60_000

const addFeedSchema = z.object({
  name: z.string().trim().min(1).max(120),
  feedUrl: z.string().trim().min(1).max(2000),
  homepageUrl: z.string().trim().max(2000).nullish(),
  tier: z.enum(FEED_TIERS).default('tier1'),
})

export async function GET(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  try {
    const feeds = await listWorkspaceFeeds(actor.client, workspaceId)
    // The suggestion list ships with the page so the setup interview does not need a second call to
    // render "here is what we recommend for a UAE client".
    return NextResponse.json({ feeds, suggestions: ROUTINE_FEED_SUGGESTIONS })
  } catch (err) {
    console.error('[feeds] list failed', err)
    return NextResponse.json({ error: 'Could not load the feed list.' }, { status: 500 })
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, {
    requireOnboarded: true,
  })
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  const parsed = addFeedSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Give the feed a name and a web address.' },
      { status: 400 },
    )
  }

  const limit = checkRateLimit(
    `workspace-feeds-add:${user.id}`,
    ADD_FEED_MAX_PER_WINDOW,
    ADD_FEED_WINDOW_MS,
  )
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Too many feeds at once — try again in a moment.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
    )
  }

  const result = await addWorkspaceFeed(actor.client, {
    workspaceId,
    name: parsed.data.name,
    feedUrl: parsed.data.feedUrl,
    homepageUrl: parsed.data.homepageUrl ?? null,
    tier: parsed.data.tier,
    createdBy: actor.actorUserId,
  })

  if (!result.ok) {
    // Every refusal except an infrastructure one is 422 with the plain sentence attached: the caller
    // is a client deciding whether to paste a different link, and a bare status code tells them
    // nothing about which.
    const status = result.code === 'store_failed' ? 500 : 422
    return NextResponse.json({ error: result.reason, code: result.code }, { status })
  }

  return NextResponse.json({ feed: result.feed }, { status: 201 })
}
