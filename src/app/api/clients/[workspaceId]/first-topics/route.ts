import { NextResponse } from 'next/server'

import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { suggestFirstTopics } from '@/lib/clients/first-topics'

/**
 * POST /api/clients/[workspaceId]/first-topics — ENG-477 U6 (KTD3).
 *
 * What this client's first article could be about: two or three specific story angles taken from
 * their `topics_covered` interview answer, each already checked against the search path so the
 * operator is only ever offered stories that can actually be written.
 *
 * ─── Why it may run BEFORE go-live ───
 *
 * Approved by Andre 2026-09-01. It is a stateless question — it reads the interview, asks a model,
 * runs a search, and **writes nothing**. It does not go through `resolveWorkspaceActor`, so the O6
 * gate ("a workspace that has not gone live must not be DRIVEN") is not in play: nothing is being
 * driven. The precedent is `interview/extract-from-transcript`, which already runs pre-live in this
 * same flow. If this route ever acquires a write, that argument dies with it.
 *
 * Running here rather than after the apply click is what removes a screen: the picker sits on the
 * verdict chapter, the search happens while the operator reads the summary (R24), and the article
 * starts the instant the workspace goes live.
 *
 * ─── It does not 500, and that is deliberate ───
 *
 * The transcript route this is modelled on returns 500 on a shape failure, correctly: an AM asked
 * for that extraction and is waiting for it. This one renders on a screen a CLIENT is watching at
 * the end of onboarding, so every failure comes back 200 with a status the UI can render, and the
 * fallback is always the plain "type a topic" box. A red error card at that moment is a worse
 * outcome than a text field.
 *
 * `maxDuration` covers one model call plus up to five parallel searches.
 *
 * Auth: staff, via `createStaffWorkspaceSession` — same gate as the rest of onboarding.
 *
 * 200 → `{ status: 'ok', topics, verified }` | `{ status: 'no_topics_covered' | 'beat_is_quiet' | 'unavailable' }`
 * 401 → not authenticated
 * 403 → not staff, or workspace missing / archived
 */

export const maxDuration = 120

type Params = { params: Promise<{ workspaceId: string }> }

export async function POST(_req: Request, { params }: Params) {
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

  // Never throws by contract; the catch is the belt to that module's braces. A thrown error here
  // would reach the client as a 500 on the last screen of onboarding — the one outcome this whole
  // route is shaped to avoid.
  const result = await suggestFirstTopics(session.client, workspaceId).catch(
    () => ({ status: 'unavailable' as const }),
  )

  // The client's own words are in `topics`. Do not log the result.
  return NextResponse.json(result)
}
