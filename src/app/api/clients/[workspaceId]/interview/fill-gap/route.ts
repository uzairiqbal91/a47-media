import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { getCurrentInterview, updateInterview } from '@/lib/clients/interview-persistence'
import { enqueueOnboardingChain } from '@/lib/clients/enqueue-onboarding-chain'
import {
  INTERVIEW_SECTION_KEYS,
  missingInterviewSections,
} from '@/lib/clients/interview-sections'

/**
 * POST /api/clients/[workspaceId]/interview/fill-gap — ENG-485.
 *
 * Supplies the interview sections the transcript never covered, one section at a time, and starts
 * the voice-guide chain once the last one lands.
 *
 * ─── Why this is not `confirm-extraction` with fewer keys ───
 *
 * `confirm-extraction` takes `captured_answers` and REPLACES the jsonb object, which is right for
 * its caller: it owns the whole extraction. Sending it one section would delete the other five,
 * because a jsonb column write is not a patch. This route names the keys it owns and leaves every
 * other key alone, and it does the merge on the SERVER — the browser's copy of the other five is
 * whatever was rendered when the page loaded, and writing that back would revert anything saved
 * since. Absence has to mean unchanged, and only the server can promise that.
 *
 * ─── The chain starts ONLY when nothing is missing ───
 *
 * The Q&A step refuses an interview with any empty section and parks the run as `needs_input`. So
 * enqueueing after filling one of two gaps would spend a chain run to reproduce the same park —
 * work that cannot succeed, costing the operator a wait that ends where it started. The response
 * carries what is still missing so the screen can ask for the next one instead.
 *
 * ─── Provenance ───
 *
 * Every section written here is flagged as the operator's, not the model's. The options were
 * model-written, so this is not the whole truth — but the operator was on the call and chose or
 * typed the answer, and the flag has only two values. `confirm-extraction` already settled which
 * way to round: mislabelling a person's words as a model's is what makes the flag worth nothing.
 *
 * Auth: staff — onboarding is a staff-run surface end to end.
 *
 * 200 → `{ interview, missing_sections, chain_started }`
 * 400 → invalid body, an unknown section key, or an interview id that is not this workspace's
 * 401 → not authenticated
 * 403 → not staff, or workspace missing / archived
 * 404 → no interview in progress
 *
 * PRIVACY: the answers are a person's account of a client call. Nothing here logs them.
 */

export const maxDuration = 60

type Params = { params: Promise<{ workspaceId: string }> }

/** Matches the transcript path's per-section ceiling — a section answer is a paragraph, not a file. */
const MAX_SECTION_ANSWER_CHARS = 8_000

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
    answers?: unknown
  }

  if (typeof body.interview_id !== 'string' || body.interview_id.length === 0) {
    return NextResponse.json({ error: 'interview_id (uuid) is required' }, { status: 400 })
  }

  const answers = readSectionAnswers(body.answers)
  if (!answers.ok) {
    return NextResponse.json({ error: answers.error }, { status: 400 })
  }

  const interview = await getCurrentInterview(session.client, workspaceId)
  if (!interview) {
    return NextResponse.json({ error: 'No interview found' }, { status: 404 })
  }
  if (interview.id !== body.interview_id) {
    // Filling a gap on an interview that is no longer the current one would write a client's
    // answers onto the wrong conversation. Same guard, same reason, as `confirm-extraction`.
    return NextResponse.json(
      { error: 'Interview row not found for this workspace' },
      { status: 400 },
    )
  }

  const flags: Record<string, boolean> = {}
  for (const key of Object.keys(answers.value)) flags[key] = false

  const updated = await updateInterview(session.client, {
    interviewId: interview.id,
    merge_captured_answers: answers.value,
    field_origin_flags: flags,
  })

  const stillMissing = missingInterviewSections(
    (updated.captured_answers ?? {}) as Record<string, unknown>,
  )

  let chainStarted = false
  if (stillMissing.length === 0) {
    // Never throws — see `enqueueOnboardingChain`. The answers are already saved either way, and a
    // chain that could not be enqueued leaves the screen able to try again.
    const enqueued = await enqueueOnboardingChain({
      workspaceId,
      actorUserId: user.id,
      stage: 'master_lens',
    })
    chainStarted = enqueued.started
  }

  return NextResponse.json({
    interview: updated,
    missing_sections: stillMissing,
    chain_started: chainStarted,
  })
}

function readSectionAnswers(
  raw: unknown,
): { ok: true; value: Record<string, string> } | { ok: false; error: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, error: 'answers must be an object keyed by section' }
  }

  const entries = Object.entries(raw as Record<string, unknown>)
  if (entries.length === 0) {
    return { ok: false, error: 'answers must name at least one section' }
  }

  const value: Record<string, string> = {}
  for (const [key, entry] of entries) {
    if (!(INTERVIEW_SECTION_KEYS as readonly string[]).includes(key)) {
      // A key outside the six would be written into `captured_answers` and read by nothing —
      // a silently discarded answer the operator watched save successfully.
      return { ok: false, error: `answers.${key} is not an interview section` }
    }
    if (typeof entry !== 'string') {
      return { ok: false, error: `answers.${key} must be a string` }
    }
    const trimmed = entry.trim()
    if (trimmed.length === 0) {
      // An empty answer leaves the section exactly as missing as it was, while telling the
      // operator it was filled. Refuse rather than record a gap as closed.
      return { ok: false, error: `answers.${key} must not be empty` }
    }
    if (trimmed.length > MAX_SECTION_ANSWER_CHARS) {
      return { ok: false, error: `answers.${key} is too long` }
    }
    value[key] = trimmed
  }

  return { ok: true, value }
}
