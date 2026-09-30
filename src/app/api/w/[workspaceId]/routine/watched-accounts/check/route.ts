/**
 * POST /api/w/[workspaceId]/routine/watched-accounts/check — ENG-597 (ENG-594 U3).
 *
 * Can we read this Instagram account? Asked when a client clicks Add in the setup wizard, so that
 * pressing Next means every account on the list was readable at the time it was added.
 *
 * ── Authorization ──
 * `resolveWorkspaceActor` — creator OR staff, the one workspace predicate, same as the routine
 * route beside it. NOT `createStaffWorkspaceSession`: this is a client-facing surface.
 *
 * `requireOnboarded` is deliberately NOT set. The O6 gate exists so an unattended cron cannot be
 * pointed at a workspace that has not gone live; this route drives nothing and schedules nothing.
 * Worse, setup is exactly where a not-yet-live workspace lives — gating here would make the check
 * unavailable to every client who most needs it, on the one screen it was built for.
 *
 * ── Why this spends money, and what bounds it ──
 * Each uncached check is one Apify run (~$0.002 measured, 2026-09-10, capped at $0.05 by
 * `ACCOUNT_CHECK_MAX_CHARGE_USD`). Three things stand between a click and an invoice:
 *
 * 1. The per-user rate limit below — a hard ceiling on runs per minute per human.
 * 2. `watched_account_checks` — a repeat question about the same handle inside ten minutes is
 *    answered from the stored row and bills nothing.
 * 3. The actor's own `maxTotalChargeUsd`, which is the only cap that binds on a PAY_PER_EVENT
 *    actor (`maxItems` is a silent no-op there).
 *
 * The spend is recorded to `workspace_cost_ledger` through the same `CostSink` the morning run uses,
 * so a check is visible in the same place as every other Apify dollar.
 *
 * 200 → the outcome, whatever it is. A handle we cannot read is an ANSWER, not an error, and
 *       returning it as a 4xx would make the wizard treat a private account as a broken request.
 * 400 → malformed body, or something that is not a handle (a post URL, notably)
 * 401 → not authenticated
 * 403 → not the workspace's creator and not staff
 * 429 → over the per-user cap
 * 500 → the check itself could not be attempted
 */
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { checkRateLimit } from '@/lib/api/rate-limit'
import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { checkWatchedAccount } from '@/lib/editorial/watched-account-check-service'
import { watchedAccountInputRefusal } from '@/lib/editorial/watched-account-check-copy'
import { WATCHED_ACCOUNT_PLATFORMS } from '@/lib/editorial/types'
import { parseWatchedAccountRef } from '@/lib/editorial/watched-account-ref'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/**
 * The cap is per HUMAN, not per workspace: the spend follows the person clicking, and a staff member
 * moving between client workspaces should not get a fresh allowance by switching tabs.
 *
 * Twelve a minute is comfortably above any real use — the list itself is capped at ten accounts —
 * and it bounds a stuck retry loop to about $0.024 a minute rather than to the vendor's patience.
 */
const CHECK_MAX_PER_WINDOW = 12
const CHECK_WINDOW_MS = 60_000

const bodySchema = z
  .object({
    handle: z.string().trim().min(1).max(200),
    /** ENG-598 — defaulted, so a client that predates U4 keeps asking about Instagram. */
    platform: z.enum(WATCHED_ACCOUNT_PLATFORMS).default('instagram'),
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
  const externalDenial = await forbidIfExternal(actor.client, user.id)
  if (externalDenial) return externalDenial

  const limit = checkRateLimit(`watched-account-check:${user.id}`, CHECK_MAX_PER_WINDOW, CHECK_WINDOW_MS)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'That is a lot of checks at once — try again in a moment.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
    )
  }

  let body: z.infer<typeof bodySchema>
  try {
    body = bodySchema.parse(await req.json())
  } catch {
    return NextResponse.json({ error: 'Send a handle to check.' }, { status: 400 })
  }

  // Refuses a POST url by name rather than crawling it as a handle: `/p/DAbc123/` would otherwise
  // normalise to the profile `@p`, a real account belonging to somebody else, and we would check a
  // stranger's account and report it as theirs.
  //
  // The parser's own `message` is NOT returned. It is written for the model behind
  // `read_social_account` and names sibling tools — a client shown "use read_image_url" has been
  // handed our machinery instead of an answer. `reason` is the shared decision; the wording is this
  // audience's own.
  const ref = parseWatchedAccountRef(body.handle, body.platform)
  if (!ref.ok) {
    // The platform goes with the reason. Without it the sentence names Instagram whatever the
    // client picked — found on prod with the picker set to TikTok.
    return NextResponse.json(
      { error: watchedAccountInputRefusal(ref.reason, body.platform) },
      { status: 400 },
    )
  }

  try {
    const result = await checkWatchedAccount({
      service: actor.client,
      workspaceId: actor.workspaceId,
      actorUserId: actor.actorUserId,
      handle: ref.handle,
      platform: body.platform,
    })
    return NextResponse.json(result)
  } catch (error) {
    console.error('[watched-accounts/check] failed', {
      workspaceId,
      error: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json({ error: 'The check could not run. Try again in a moment.' }, { status: 500 })
  }
}
