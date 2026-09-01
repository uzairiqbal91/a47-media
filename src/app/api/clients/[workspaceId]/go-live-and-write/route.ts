import { NextResponse } from 'next/server'

import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'
import { composeFirstArticleInstruction } from '@/lib/clients/first-article-instruction'
import { applyOnboardingReceipt } from '@/lib/clients/apply-onboarding-receipt'

/**
 * POST /api/clients/[workspaceId]/go-live-and-write — ENG-477, the last click of onboarding.
 *
 * ─── Why go-live and the article are ONE action ───
 *
 * Andre's flow ends: pick a story, generate it, then Go Live. But nothing can be generated for a
 * workspace that has not gone live — `resolveWorkspaceActor`'s O6 gate forbids it and fails closed,
 * deliberately, and widening it was considered and rejected earlier in this ticket.
 *
 * So the two became one click, on his choice: "Go live and write it". The workspace opens and the
 * article is written in the same action, the operator ends on the article exactly as he wanted, and
 * the gate is untouched. The alternative he was offered — going live quietly on Generate and
 * labelling a later button "Go Live" — is a button that says one thing and does another.
 *
 * ─── This route only takes them live ───
 *
 * It stamps go-live and hands back the instruction to send. It does NOT run the turn, because the
 * turn must be the ATTENDED chat path: `runWorkspaceAgentTurn` sets `requireOnboarded`, strips
 * `reframe_as_opinion` — the exact tool for a topic with no verifiable sources — and prepends a
 * directive that says "Do not ask clarifying questions". All correct for a 3am cron and wrong for a
 * screen with a person in front of it; `HEADLESS_DIRECTIVE`'s own docblock records the nine-hour
 * outage that mismatch caused.
 *
 * The caller therefore sends the returned instruction down the ordinary chat transport, so the
 * first article is written by exactly the same path as every article after it.
 *
 * ─── Going live is idempotent here ───
 *
 * An already-live workspace returns `ok` with the instruction rather than an error. A second click,
 * a double-submit or a retry after a network wobble must not fail the last screen of onboarding
 * over a state that is already correct.
 *
 * Auth: staff, same gate as the rest of onboarding.
 *
 * 200 → `{ ok: true, instruction }`
 * 400 → no topic
 * 401 → not authenticated
 * 403 → not staff, or workspace missing / archived
 * 409 → there is nothing to apply — the voice guide is not ready
 */

export const maxDuration = 120

type Params = { params: Promise<{ workspaceId: string }> }

export async function POST(req: Request, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const session = await createStaffWorkspaceSession(workspaceId, user.id)
  if (!session.ok) {
    return staffSessionErrorResponse(session)
  }

  const body = (await req.json().catch(() => ({}))) as { topic?: unknown }
  const topic = typeof body.topic === 'string' ? body.topic.trim() : ''
  if (!topic) {
    return NextResponse.json({ error: 'topic is required' }, { status: 400 })
  }

  const live = isWorkspaceUnlocked(
    (session.workspace as { onboarding_status?: string | null }).onboarding_status ?? null,
  )

  if (!live) {
    /**
     * ENG-477 — go live by CALLING the receipt's composition, and read what it answers.
     *
     * This used to be an internal `fetch` to `/api/clients/[id]/onboarding/receipt`, forwarding the
     * cookie, with the result checked as `if (!applied.ok)`. Both halves were wrong, and the
     * end-to-end run on 2026-09-02 hit both at once: `go-live-and-write` returned HTTP 200,
     * Torchlight 9 stayed locked, and the hand-off to the workspace bounced straight back to
     * onboarding with `?locked=master_lens`.
     *
     *   1. **The envelope is not the answer.** The receipt always answers 200 — whether the client
     *      went live is the `live` FIELD in its body. `applied.ok` is "did the request succeed",
     *      which was true of a receipt that promoted nothing.
     *   2. **An internal fetch is not a reliable call.** It targets the deployment's own origin, so
     *      on a protected preview it can be answered by the protection layer rather than by the
     *      route — and that answer is indistinguishable from success to a caller reading a status
     *      code.
     *
     * `applyOnboardingReceipt` is the same three writes the route performs, so ENG-421's "single
     * writer of `onboarded_at`" still holds: one implementation, two entry points. Reaching around
     * it to stamp the column directly would take a workspace live while leaving the constraints
     * attestation and the rules-review record unwritten, which is the state the receipt exists to
     * prevent.
     */
    const applied = await applyOnboardingReceipt(session.client, {
      workspaceId,
      userId: user.id,
    })

    if (applied.status === 'nothing_to_apply') {
      return NextResponse.json({ error: 'Their voice guide is not ready yet.' }, { status: 409 })
    }

    // The FIELD, not the call. `live` is false whenever the promotion did not land — a lens nobody
    // named an account manager for (`no_am`), or one superseded between render and click (`stale`).
    if (!applied.live) {
      return NextResponse.json(
        {
          error:
            applied.parts.promote.detail
            ?? 'Their workspace could not be opened. Try again in a moment.',
        },
        { status: 409 },
      )
    }
  }

  return NextResponse.json({
    ok: true,
    // Composed here so the client cannot choose what the agent is asked. The topic is the only part
    // a caller supplies, and it is wrapped into a fixed brief that forbids inventing sources,
    // forbids substituting a different story, and asks for text only (KD6 — no image, no charge).
    instruction: composeFirstArticleInstruction({
      topic,
      workspaceName: (session.workspace as { name: string }).name,
    }),
  })
}
