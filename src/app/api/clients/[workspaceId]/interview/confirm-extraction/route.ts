import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { getCurrentInterview, updateInterview } from '@/lib/clients/interview-persistence'
import { enqueueOnboardingChain } from '@/lib/clients/enqueue-onboarding-chain'
import { INTERVIEW_SECTION_KEYS } from '@/lib/clients/interview-sections'

/**
 * POST /api/clients/[workspaceId]/interview/confirm-extraction
 *
 * ENG-421 U2 (R11) — the one click between a confirmed interview and a draft Master Lens.
 *
 * The operator reads what the extraction pulled out of the transcript and confirms it. That
 * confirmation writes the answers AND starts the rest of the chain — Q&A voice, then Master Lens —
 * server-side, so the work survives the tab closing. Before this, confirming wrote the answers and
 * then the operator had to find and press "Generate House Lens", and the generation that followed
 * lived in a React component with an AbortController wired to unmount.
 *
 * `captured_answers` is OPTIONAL, and the difference matters:
 *   - present → the transcript path. The answers are the extraction's, so every section it filled
 *     is recorded as AI-sourced, and the chain starts.
 *   - absent  → the answers are already saved (the operator typed or edited them section by
 *     section). The route writes NOTHING and only starts the chain. It must not echo back a
 *     caller-held copy of the answers: a client that read them before its own save landed would
 *     overwrite the newer values with the older ones.
 *
 * Why a route of its own rather than a flag on the interview PATCH: PATCH is the autosave seam.
 * Every keystroke-debounced save goes through it, and a chain trigger hanging off a field the
 * client sets would fire on edits that are not a confirmation at all.
 *
 * `unedited_sections` names the sections the operator left exactly as the extraction wrote them.
 * Those are recorded as AI-authored; everything else is recorded as the operator's, because the
 * confirm screen invites them to correct it and this route bypasses the PATCH server-diff that
 * normally notices an override. Omitting the field records every section as human-authored, which
 * is the safe direction: claiming a person's words came from a model is the failure that makes the
 * provenance flag worth nothing.
 *
 * This route does NOT judge completeness. An extraction that filled five of six sections still
 * confirms and still enqueues; the Q&A step is the single place that decides an interview is
 * incomplete, and it parks the board row as `needs_input` naming the sections (R8, AE9). Deciding
 * it here too would put the same rule in two places, free to disagree.
 *
 * Auth: staff via `createStaffWorkspaceSession`.
 *
 * 200 → `{ interview, chain_started }`
 * 400 → invalid body, or the interview id does not belong to this workspace
 * 401 → not authenticated
 * 403 → not staff, or workspace missing / archived
 * 404 → no interview in progress
 */

export const maxDuration = 60

type Params = { params: Promise<{ workspaceId: string }> }

export async function POST(req: NextRequest, { params }: Params) {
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

  const body = (await req.json().catch(() => ({}))) as {
    interview_id?: unknown
    captured_answers?: unknown
    additional_notes?: unknown
    /** Sections the caller left EXACTLY as the extraction produced them. See the flag note below. */
    unedited_sections?: unknown
  }

  if (typeof body.interview_id !== 'string' || body.interview_id.length === 0) {
    return NextResponse.json({ error: 'interview_id (uuid) is required' }, { status: 400 })
  }

  const answers =
    body.captured_answers === undefined
      ? ({ ok: true, value: undefined } as const)
      : readAnswers(body.captured_answers)
  if (!answers.ok) {
    return NextResponse.json({ error: answers.error }, { status: 400 })
  }

  let additionalNotes: string | undefined
  if (body.additional_notes !== undefined) {
    if (typeof body.additional_notes !== 'string') {
      return NextResponse.json({ error: 'additional_notes must be a string' }, { status: 400 })
    }
    additionalNotes = body.additional_notes
  }

  const extractedKeys = new Set(
    Array.isArray(body.unedited_sections)
      ? body.unedited_sections.filter((k): k is string => typeof k === 'string')
      : [],
  )

  const interview = await getCurrentInterview(session.client, workspaceId)
  if (!interview) {
    return NextResponse.json({ error: 'No interview found' }, { status: 404 })
  }
  if (interview.id !== body.interview_id) {
    // The operator is confirming an extraction from an interview that is no longer the current
    // one. Writing it would put transcript answers onto the wrong conversation.
    return NextResponse.json(
      { error: 'Interview row not found for this workspace' },
      { status: 400 }
    )
  }

  let updated = interview
  if (answers.value !== undefined) {
    // ─── Which sections are AI-AUTHORED, and which the operator wrote ───
    //
    // The confirm screen renders every section in an editable box and asks the operator to
    // "correct anything that does not sound right". So "everything here came out of the transcript"
    // was false the moment anyone took that instruction: a hand-typed answer was being stored with
    // the AI-authored flag, and this route bypasses the PATCH server-diff that normally clears it.
    //
    // The caller states which sections it did NOT touch; anything it edited, or anything it does
    // not vouch for, is recorded as human-authored. Fail-closed in the direction that matters —
    // mislabelling a person's words as the model's is what makes provenance worthless.
    const flags: Record<string, boolean> = {}
    for (const key of Object.keys(answers.value)) {
      if (!(INTERVIEW_SECTION_KEYS as readonly string[]).includes(key)) continue
      flags[key] = extractedKeys.has(key)
    }

    updated = await updateInterview(session.client, {
      interviewId: interview.id,
      captured_answers: answers.value,
      additional_notes: additionalNotes,
      field_origin_flags: flags,
    })
  }

  // Never throws. The answers are already saved; a chain that could not be enqueued leaves the
  // board showing the Master Lens row as not started, which the operator can start by hand.
  const { started } = await enqueueOnboardingChain({
    workspaceId,
    actorUserId: user.id,
    stage: 'master_lens',
  })

  return NextResponse.json({ interview: updated, chain_started: started })
}

function readAnswers(
  raw: unknown,
): { ok: true; value: Record<string, string> } | { ok: false; error: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, error: 'captured_answers must be an object' }
  }
  const value: Record<string, string> = {}
  for (const [key, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof entry !== 'string') {
      return { ok: false, error: `captured_answers.${key} must be a string` }
    }
    value[key] = entry
  }
  return { ok: true, value }
}
