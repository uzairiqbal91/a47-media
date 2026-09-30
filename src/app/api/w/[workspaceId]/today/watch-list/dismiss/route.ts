/**
 * ENG-606 (ENG-594 U10) — POST /api/w/[workspaceId]/today/watch-list/dismiss.
 *
 * "Not this one." Records a dismissal against the workspace so the story leaves today's card and
 * does not come back at tomorrow's run.
 *
 * ── What this route deliberately does NOT do ──
 *
 * It does not touch the watch list. Andre's call: dismissing a story stops that story, never the
 * account. Nobody taps a button that might silently unfollow a publication, so this route has no
 * path that could — it writes one row to `watched_story_dismissals` and nothing else.
 *
 * It does not edit the plan. `daily_plans.context.unreported_social` is the record of what the
 * morning saw, and a later human decision does not belong inside it. The card subtracts on read.
 *
 * ── The url is validated here as well as at the source ──
 *
 * `applySocialOrigin` already refuses anything that is not http(s), and the table has a CHECK. This
 * is the third lock, on the only side a client can reach: the body is a request, not a plan, and a
 * caller could post any string. Cheap, and it keeps the rule stated where the untrusted value
 * arrives rather than only where it lands.
 */
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { checkRateLimit } from '@/lib/api/rate-limit'
import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { dismissStory } from '@/lib/editorial/watched-story-dismissals'

/**
 * Tapping dismiss costs a row, not a vendor call, so the cap is about a stuck client rather than
 * spend. Per HUMAN, matching the watched-account check: the decision follows the person, and a
 * staff member moving between workspaces should not get a fresh allowance by switching tabs.
 */
const DISMISS_MAX_PER_WINDOW = 60
const DISMISS_WINDOW_MS = 60_000

const bodySchema = z
  .object({
    postUrl: z.string().trim().url().max(2000),
    title: z.string().trim().min(1).max(500),
  })
  .strict()

type Params = { params: Promise<{ workspaceId: string }> }

export async function POST(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  {
    const capabilityDenial = await forbidIfExternal(actor.client, user.id)
    if (capabilityDenial) return capabilityDenial
  }

  const limit = checkRateLimit(`watch-list-dismiss:${user.id}`, DISMISS_MAX_PER_WINDOW, DISMISS_WINDOW_MS)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'That is a lot of dismissals at once — try again in a moment.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
    )
  }

  let body: z.infer<typeof bodySchema>
  try {
    body = bodySchema.parse(await req.json())
  } catch {
    return NextResponse.json({ error: 'Send the story to dismiss.' }, { status: 400 })
  }

  // `z.url()` accepts any scheme, including `javascript:`. The table's CHECK would refuse it, but a
  // 500 from a constraint is not an answer — say what is wrong here.
  if (!/^https?:\/\//i.test(body.postUrl)) {
    return NextResponse.json({ error: 'That is not a link I can record.' }, { status: 400 })
  }

  try {
    /**
     * ⚠ `actor.client`, NOT the request's own `supabase`.
     *
     * Found on production the first time this button was clicked: HTTP 500. The user-scoped client
     * carries the caller's `authenticated` role, and `watched_story_dismissals` REVOKEs ALL from
     * `anon` and `authenticated` — the house pattern for editorial tables. So that client has no
     * grant on the table at all and the insert fails before RLS is even consulted.
     *
     * The service client is correct here for the reason it is correct everywhere else in this
     * directory: the human actor has ALREADY been reauthorised by `resolveWorkspaceActor` above,
     * and `dismissed_by` is stamped from that verified identity rather than from the request.
     *
     * ⚠ No unit test can catch this. A mocked Supabase client answers whichever client it is
     * handed, so the grant only exists in a real database — which is why the browser test on prod
     * is the gate for a new table's first write.
     */
    await dismissStory(actor.client, {
      workspaceId: actor.workspaceId,
      postUrl: body.postUrl,
      title: body.title,
      actorUserId: actor.actorUserId,
    })
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('[watch-list/dismiss] failed', {
      workspaceId,
      error: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json({ error: 'I could not put that aside just now.' }, { status: 500 })
  }
}
