/**
 * GET / POST /api/w/[workspaceId]/feeds — ENG-551 (ENG-529 U2a).
 *
 * The workspace's own news feeds: what it reads, and adding one.
 *
 * ── Authorization ──
 *
 * `resolveWorkspaceActor` — creator OR staff, the single workspace predicate.
 *
 * The GET is a READ and is therefore not gated on go-live, because reads never are: the O6 gate's
 * own contract (`resolve-workspace-actor.ts`) is "a workspace that has not gone live must not be
 * DRIVEN — no agent turn, no generation, no publish, no automation … Read surfaces are NOT gated."
 * Listing what a workspace subscribes to drives nothing. This is NOT a claim that the routine's
 * setup interview runs before go-live — it does not; like every automation surface it runs after,
 * so gating the read would break nothing. The reason is the invariant, not the sequencing.
 *
 * The POST is side-effecting — it makes an outbound fetch and writes a row — so it carries
 * `requireOnboarded`, as do PATCH and DELETE on the sibling route.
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

import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { checkRateLimit } from '@/lib/api/rate-limit'
import { FEED_TIERS } from '@/lib/feed/sources'
import { addWorkspaceFeed, listWorkspaceFeeds, recordFeedAddRefusal } from '@/lib/feed/workspace-feeds'
import { ROUTINE_FEED_SUGGESTIONS } from '@/lib/feed/routine-feed-suggestions'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
// One outbound probe, capped at a 10 s timeout, plus the insert.
// ENG-559 — TWO probes, not one. `probeFeedUrl` follows a page's advertised feed with a fresh
// `AbortSignal.timeout(PROBE_TIMEOUT_MS)`, and may try a second candidate, so a slow page followed
// by two slow feeds is 30 s of network plus up to three 2 MB body reads.
//
// The header's amplifier note also needs reading with this in mind: the second fetch's target is
// chosen by the FETCHED PAGE, not by the request body, so one rate-limited POST now yields up to
// three outbound requests. `safeFetch`'s private-address check applies to every one of them, and
// MAX_DISCOVERY_CANDIDATES bounds the fan-out.
export const maxDuration = 60

type Params = { params: Promise<{ workspaceId: string }> }

/** Six adds a minute per person: far above any real use, far below a loop. */
const ADD_FEED_MAX_PER_WINDOW = 6
const ADD_FEED_WINDOW_MS = 60_000

const addFeedSchema = z.object({
  name: z.string().trim().min(1).max(120),
  feedUrl: z.string().trim().min(1).max(2000),
  homepageUrl: z.string().trim().max(2000).nullish(),
  tier: z.enum(FEED_TIERS).default('tier1'),
  /**
   * The tag this feed's articles are stored with — a POOL BOUNDARY, not a label. Left off, it is
   * `'UAE'`, which is right for a UAE outlet and wrong for a wire: feed-build selects candidates
   * with a bare `.eq('jurisdiction', 'UAE')` for every UAE workspace, regulated ones included. Send
   * `'GLOBAL'` for BBC/Al Jazeera-style feeds. Not a closed enum, because `feedJurisdictionTag`
   * already passes unknown regulator codes through and a stricter vocabulary here would reject a
   * tag the rest of the pipeline accepts.
   */
  jurisdiction: z.string().trim().min(1).max(32).optional(),
})

export async function GET(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // Read-only GET: an external Mission Control viewer may look (ENG-914). The mutations below do not opt in.
  const actor = await resolveWorkspaceActor(workspaceId, user.id, undefined, { allowViewer: true })
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  try {
    // `actor.client` is the service client — `workspace_feed_sources` is REVOKEd from
    // `authenticated`, so the browser session client would raise 42501 rather than return [].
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

  // External Mission Control users are blocked. Regular creators and staff can.
  {
    const capabilityDenial = await forbidIfExternal(await createServiceClient(), user.id)
    if (capabilityDenial) return capabilityDenial
  }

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
    jurisdiction: parsed.data.jurisdiction,
    createdBy: actor.actorUserId,
  })

  if (!result.ok) {
    // Every refusal except an infrastructure one is 422 with the plain sentence attached: the caller
    // is a client deciding whether to paste a different link, and a bare status code tells them
    // nothing about which.
    const status = result.code === 'store_failed' ? 500 : 422
    // ENG-646 — counted (host + code, never the address) so "how often does a pasted site still
    // fail" has an answer when the front-page reader's turn comes. Never fails the response.
    await recordFeedAddRefusal(actor.client, { workspaceId, feedUrl: parsed.data.feedUrl, code: result.code })
    return NextResponse.json({ error: result.reason, code: result.code }, { status })
  }

  // ENG-559 review — the hop must be VISIBLE. `discoveredFrom` was returned by
  // `addWorkspaceFeed` and dropped here, so a client who pasted a homepage got a feed stored under
  // their own chosen name with nothing anywhere saying a substitution happened. That was the whole
  // stated safety property of following an advertised link.
  return NextResponse.json(
    { feed: result.feed, discoveredFrom: result.discoveredFrom, discoveredTitle: result.discoveredTitle },
    { status: 201 },
  )
}
