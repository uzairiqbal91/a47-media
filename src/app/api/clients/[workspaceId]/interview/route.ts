import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceClient } from '@/lib/workspace/staff-workspace-client'
import {
  getCurrentInterview,
  updateInterview,
} from '@/lib/clients/interview-persistence'

/**
 * GET  /api/clients/[workspaceId]/interview — current in-progress interview
 * PATCH /api/clients/[workspaceId]/interview — partial update with field_origin_flags server-diff
 *
 * Auth: staff via `createStaffWorkspaceClient` for both verbs. There is no
 * optimistic-lock version on `client_interviews` — single-AM-at-a-time per
 * workspace makes a race window basically impossible in practice.
 *
 * PATCH body:
 *   {
 *     captured_answers?: Record<string, string>,
 *     additional_notes?: string,
 *     field_origin_flags?: Record<string, boolean>,
 *     interview_question_set?: Record<string, unknown>,
 *     interview_date?: string | null,
 *     transcript?: string,
 *   }
 *
 * Server-diff on field_origin_flags: when the caller sends `captured_answers`,
 * we compare each key against the row's prior value. Any key whose answer
 * CHANGED gets `field_origin_flags[key] = false` written back (because the
 * AM just overrode the AI's extracted value — it's no longer AI-sourced).
 * The caller can also explicitly send field_origin_flags (e.g. to mark
 * extraction-populated fields as `true`); the server-diff overrides win
 * only for keys whose answer actually changed.
 */

type Params = { params: Promise<{ workspaceId: string }> }

// Section keys we run the server-diff against. Doesn't include
// additional_notes — that's not a "section" with a provenance flag.
const SECTION_KEYS = [
  'brand_voice',
  'target_audience',
  'topics_covered',
  'tone_style',
  'editorial_perspective',
  'content_goals',
] as const

export async function GET(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const session = await createStaffWorkspaceClient(workspaceId, user.id)
  if (!session) {
    return NextResponse.json(
      { error: 'Workspace not found or staff access denied' },
      { status: 403 }
    )
  }

  const interview = await getCurrentInterview(session.client, workspaceId)
  if (!interview) {
    return NextResponse.json({ error: 'No interview found' }, { status: 404 })
  }

  return NextResponse.json({ interview })
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const session = await createStaffWorkspaceClient(workspaceId, user.id)
  if (!session) {
    return NextResponse.json(
      { error: 'Workspace not found or staff access denied' },
      { status: 403 }
    )
  }

  const body = (await req.json().catch(() => ({}))) as {
    captured_answers?: unknown
    additional_notes?: unknown
    field_origin_flags?: unknown
    interview_question_set?: unknown
    interview_date?: unknown
    transcript?: unknown
  }

  // ─── Minimal shape validation per field ───
  const capturedAnswers =
    body.captured_answers !== undefined
      ? validateCapturedAnswers(body.captured_answers)
      : { ok: true as const, value: undefined }
  if (!capturedAnswers.ok) {
    return NextResponse.json({ error: capturedAnswers.error }, { status: 400 })
  }

  let additionalNotes: string | undefined
  if (body.additional_notes !== undefined) {
    if (typeof body.additional_notes !== 'string') {
      return NextResponse.json(
        { error: 'additional_notes must be a string' },
        { status: 400 }
      )
    }
    additionalNotes = body.additional_notes
  }

  let callerFlags: Record<string, boolean> | undefined
  if (body.field_origin_flags !== undefined) {
    if (
      typeof body.field_origin_flags !== 'object' ||
      body.field_origin_flags === null ||
      Array.isArray(body.field_origin_flags)
    ) {
      return NextResponse.json(
        { error: 'field_origin_flags must be an object' },
        { status: 400 }
      )
    }
    const raw = body.field_origin_flags as Record<string, unknown>
    const normalized: Record<string, boolean> = {}
    for (const [k, v] of Object.entries(raw)) {
      if (typeof v !== 'boolean') {
        return NextResponse.json(
          { error: `field_origin_flags.${k} must be a boolean` },
          { status: 400 }
        )
      }
      normalized[k] = v
    }
    callerFlags = normalized
  }

  let interviewQuestionSet: Record<string, unknown> | undefined
  if (body.interview_question_set !== undefined) {
    if (
      typeof body.interview_question_set !== 'object' ||
      body.interview_question_set === null ||
      Array.isArray(body.interview_question_set)
    ) {
      return NextResponse.json(
        { error: 'interview_question_set must be an object' },
        { status: 400 }
      )
    }
    interviewQuestionSet = body.interview_question_set as Record<
      string,
      unknown
    >
  }

  let transcriptDraft: string | undefined
  if (body.transcript !== undefined) {
    if (typeof body.transcript !== 'string') {
      return NextResponse.json(
        { error: 'transcript must be a string' },
        { status: 400 }
      )
    }
    transcriptDraft = body.transcript
  }

  let interviewDate: string | null | undefined
  if (body.interview_date !== undefined) {
    if (body.interview_date === null) {
      interviewDate = null
    } else if (typeof body.interview_date === 'string') {
      const parsed = new Date(body.interview_date)
      if (Number.isNaN(parsed.getTime())) {
        return NextResponse.json(
          { error: 'interview_date must be an ISO timestamp or null' },
          { status: 400 }
        )
      }
      interviewDate = parsed.toISOString()
    } else {
      return NextResponse.json(
        { error: 'interview_date must be an ISO timestamp or null' },
        { status: 400 }
      )
    }
  }

  // ─── Load the current interview (needed for server-diff + the id) ───
  const interview = await getCurrentInterview(session.client, workspaceId)
  if (!interview) {
    return NextResponse.json({ error: 'No interview found' }, { status: 404 })
  }

  // ─── Server-diff field_origin_flags against the prior row ───
  // When the AM overwrites an AI-extracted answer, its flag should flip to
  // false (no longer AI-sourced). We compute the diff here so the caller
  // doesn't have to track prior values.
  let mergedFlags: Record<string, boolean> | undefined = callerFlags
  if (capturedAnswers.value) {
    const prior = (interview.captured_answers ?? {}) as Record<string, unknown>
    const diffOverrides: Record<string, boolean> = {}
    for (const key of SECTION_KEYS) {
      const newVal = capturedAnswers.value[key]
      if (newVal === undefined) continue
      const oldVal = prior[key]
      if (typeof oldVal === 'string' && oldVal !== newVal) {
        // Value changed — the AM just overrode the AI's prior value.
        diffOverrides[key] = false
      } else if (typeof oldVal !== 'string' && typeof newVal === 'string') {
        // New value where there was none — the AM typed it manually, so
        // it's also not AI-sourced. (Extraction path goes through PATCH
        // with explicit field_origin_flags = true on those keys.)
        diffOverrides[key] = false
      }
    }
    // Caller-supplied flags merged first, server-diff overrides win for
    // keys whose answer actually changed.
    mergedFlags = { ...callerFlags, ...diffOverrides }
  }

  const updated = await updateInterview(session.client, {
    interviewId: interview.id,
    captured_answers: capturedAnswers.value,
    additional_notes: additionalNotes,
    field_origin_flags: mergedFlags,
    interview_question_set: interviewQuestionSet,
    interview_date: interviewDate,
    transcript: transcriptDraft,
  })

  return NextResponse.json({ interview: updated })
}

function validateCapturedAnswers(
  raw: unknown
):
  | { ok: true; value: Record<string, string> | undefined }
  | { ok: false; error: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, error: 'captured_answers must be an object' }
  }
  const entries = Object.entries(raw as Record<string, unknown>)
  const value: Record<string, string> = {}
  for (const [k, v] of entries) {
    if (typeof v !== 'string') {
      return { ok: false, error: `captured_answers.${k} must be a string` }
    }
    value[k] = v
  }
  return { ok: true, value }
}
