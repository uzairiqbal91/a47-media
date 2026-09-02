import { NextResponse } from 'next/server'

import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { getCurrentLensVersion, getMasterLensMarkdown } from '@/lib/clients/lens-persistence'
import { checkGuidelineAgainstLens } from '@/lib/clients/guideline-lens-coherence'

/**
 * POST /api/clients/[workspaceId]/guideline-coherence — ENG-477.
 *
 * Does this editorial guideline contradict the client's voice guide? Called by the guideline screen
 * BEFORE it saves, because Andre chose a blocking check: *"Before they can save it, whatever is
 * being inputted over here in the editorial guideline would be checked against the master house
 * lens itself for any form of contradiction."*
 *
 * The guideline text comes from the REQUEST rather than the database on purpose — the operator has
 * it open and unsaved, and checking the stored version would check the wrong document.
 *
 * The voice guide comes from the SERVER. It is the thing being checked against, and accepting it
 * from the client would let a caller pass a lens that agrees with anything.
 *
 * ─── It answers 200 even when it refuses ───
 *
 * A contradiction is a verdict, not a transport error, and the screen renders it as a review box.
 * The only failure statuses here are auth ones.
 *
 * `maxDuration` covers one model call over two documents.
 *
 * Auth: staff, same gate as the rest of onboarding.
 *
 * 200 → `{ status: 'clean' | 'unavailable' }` | `{ status: 'contradicts', contradictions }`
 * 400 → no guideline text supplied
 * 401 → not authenticated
 * 403 → not staff, or workspace missing / archived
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

  const body = (await req.json().catch(() => ({}))) as { guideline_text?: unknown }
  const guidelineText = typeof body.guideline_text === 'string' ? body.guideline_text : ''
  if (!guidelineText.trim()) {
    return NextResponse.json({ error: 'guideline_text is required' }, { status: 400 })
  }

  const masterLens = await getCurrentLensVersion(session.client, {
    workspaceId,
    lensType: 'master',
  }).catch(() => null)

  const voiceGuideMarkdown = masterLens
    ? (getMasterLensMarkdown({ lens_type: 'master', json_payload: masterLens.jsonPayload }) ?? '')
    : ''

  // Never throws by contract; the catch is the belt to that module's braces. A thrown error here
  // would surface as a 500 on a save the operator is mid-way through, and this check exists to
  // inform that save rather than to be able to break it.
  const verdict = await checkGuidelineAgainstLens({
    voiceGuideMarkdown,
    guidelineText,
  }).catch(() => ({ status: 'unavailable' as const }))

  // The documents are the client's own words. Do not log the verdict.
  return NextResponse.json(verdict)
}
