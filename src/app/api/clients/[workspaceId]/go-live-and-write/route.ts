import { NextResponse } from 'next/server'

import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'
import { composeFirstArticleInstruction } from '@/lib/clients/first-article-instruction'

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
     * Go-live goes through the receipt route, not through `markMasterDefinitive` directly.
     *
     * That route is the single writer of `onboarded_at` (ENG-421), and it also records the rules
     * review and the writing limits as checked. Reaching around it to stamp the column would take
     * a workspace live while leaving those records unwritten — the state the receipt exists to
     * prevent, reached by the one caller most likely to be trusted.
     */
    const origin = new URL(req.url).origin
    const applied = await fetch(`${origin}/api/clients/${workspaceId}/onboarding/receipt`, {
      method: 'POST',
      headers: { cookie: req.headers.get('cookie') ?? '' },
    })
    const appliedBody = (await applied.json().catch(() => ({}))) as {
      ok?: boolean
      error?: string
    }

    if (!applied.ok) {
      return NextResponse.json(
        {
          error:
            appliedBody.error === 'nothing_to_apply'
              ? 'Their voice guide is not ready yet.'
              : (appliedBody.error ?? 'Could not open the workspace.'),
        },
        { status: applied.status === 400 ? 409 : 500 },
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
