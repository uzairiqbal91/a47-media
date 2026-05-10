import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceClient } from '@/lib/workspace/staff-workspace-client'
import { extractFromTranscript } from '@/lib/clients/transcript-extractor'
import { TRANSCRIPT_TOKEN_LIMIT } from '@/lib/clients/sanitize-transcript'

/**
 * POST /api/clients/[workspaceId]/interview/extract-from-transcript
 *
 * Sanitizes a raw transcript, wraps it for injection-safety, then asks the
 * extraction prompt to emit the six section answers + free-form notes.
 * Returns the answers WITHOUT writing to captured_answers — U10's merge UI
 * lets the AM preview before the PATCH route writes them with audit.
 *
 * `maxDuration = 300` because long transcripts + Claude latency can sit at
 * the 60-90s mark; 300 is Vercel's hobby/pro ceiling and gives headroom.
 *
 * Auth: staff via `createStaffWorkspaceClient`. Body:
 *   { transcript: string, interview_id: uuid }
 *
 * 200 → `{ extracted_answers, additional_notes, transcript_token_estimate }`
 * 400 → invalid body, or interview row doesn't match this workspace
 * 401 → not authenticated
 * 403 → not staff, or workspace missing / archived
 * 413 → cleaned transcript exceeds TRANSCRIPT_TOKEN_LIMIT
 * 500 → AI failed, or AI output failed shape validation
 */

export const maxDuration = 300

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

  const session = await createStaffWorkspaceClient(workspaceId, user.id)
  if (!session) {
    return NextResponse.json(
      { error: 'Workspace not found or staff access denied' },
      { status: 403 }
    )
  }

  const body = (await req.json().catch(() => ({}))) as {
    transcript?: unknown
    interview_id?: unknown
  }

  if (typeof body.transcript !== 'string' || body.transcript.trim().length === 0) {
    return NextResponse.json(
      { error: 'transcript (non-empty string) is required' },
      { status: 400 }
    )
  }
  if (typeof body.interview_id !== 'string' || body.interview_id.length === 0) {
    return NextResponse.json(
      { error: 'interview_id (uuid) is required' },
      { status: 400 }
    )
  }

  const result = await extractFromTranscript(session.client, {
    workspaceId,
    interviewId: body.interview_id,
    transcript: body.transcript,
  })

  if (result.status === 'no_interview') {
    return NextResponse.json(
      { error: 'Interview row not found for this workspace' },
      { status: 400 }
    )
  }
  if (result.status === 'transcript_too_large') {
    return NextResponse.json(
      {
        error: 'Transcript too large',
        cleanedTokens: result.cleanedTokens,
        limit: TRANSCRIPT_TOKEN_LIMIT,
      },
      { status: 413 }
    )
  }
  if (result.status === 'ai_error') {
    return NextResponse.json(
      { error: 'AI extraction failed', detail: result.message },
      { status: 500 }
    )
  }
  if (result.status === 'parse_error') {
    return NextResponse.json(
      { error: 'AI output failed validation', detail: result.message },
      { status: 500 }
    )
  }

  return NextResponse.json({
    extracted_answers: result.extracted_answers,
    additional_notes: result.additional_notes,
    transcript_token_estimate: result.transcript_token_estimate,
  })
}
