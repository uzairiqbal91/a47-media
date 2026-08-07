import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { generateInterviewQuestions } from '@/lib/clients/interview-question-generator'
import { hashLockKey, withAdvisoryLock } from '@/lib/api/advisory-lock'

/**
 * POST /api/clients/[workspaceId]/interview/generate-questions
 *
 * Generates a 6-section interview question set off the workspace's current
 * Sample Lens. Persists into `client_interviews.interview_question_set`
 * (creating an interview row if none is in progress).
 *
 * Auth: staff via `createStaffWorkspaceClient`. Body: none.
 *
 * 200 → `{ question_set, interview_id }`
 * 400 → no Sample Lens yet for this workspace
 * 401 → not authenticated
 * 403 → not staff, or workspace missing / archived
 * 409 → `{ error: 'generate_in_progress' }` — another interview-question
 *        generate is already running for this workspace (B4 / rel-003).
 * 422 → `{ error: 'document_too_long', limit, actual }` — the Sample Lens
 *        document is over its derived budget (permanent for this document;
 *        shorten it or raise the budget — retrying changes nothing, so no
 *        5xx retry semantics)
 * 500 → AI failed, or AI output failed shape validation
 */

export const maxDuration = 180

type Params = { params: Promise<{ workspaceId: string }> }

export async function POST(_req: NextRequest, { params }: Params) {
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

  const workspace = session.workspace as {
    name: string
    editorial_owner_name: string | null
    primary_beats: string[] | null
  }

  // ─── In-flight lock (B4 / rel-003): serialise concurrent interview
  //      question generates per workspace.
  const lockKey = hashLockKey(`${workspaceId}:interview:generate_questions`)
  const locked = await withAdvisoryLock(session.client, lockKey, async () => {
    const result = await generateInterviewQuestions(session.client, {
      workspaceId,
      workspaceName: workspace.name,
      amUserId: user.id,
      clientMetadata: {
        publication_name: workspace.name,
        editorial_owner_name: workspace.editorial_owner_name ?? null,
        primary_beats: workspace.primary_beats ?? [],
      },
    })

    if (result.status === 'no_sample_lens') {
      return NextResponse.json(
        {
          error:
            'No Sample Lens exists for this workspace yet. Generate it first before seeding interview questions.',
        },
        { status: 400 }
      )
    }
    if (result.status === 'document_too_long') {
      // U13 round 2: the typed budget refusal — permanent for this document, so 4xx (a 5xx
      // would imply retry-after semantics, and a retry changes nothing).
      return NextResponse.json(
        {
          error: 'document_too_long',
          detail:
            `The Sample Lens document is ${result.actualChars} characters — over its ` +
            `${result.maxChars}-character budget. Shorten the lens document (or raise the ` +
            `derived budget in src/lib/lens/lens-assembly.ts), then retry.`,
          limit: result.maxChars,
          actual: result.actualChars,
        },
        { status: 422 }
      )
    }
    if (result.status === 'ai_error') {
      return NextResponse.json(
        { error: 'AI generation failed', detail: result.message },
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
      question_set: result.questionSet,
      interview_id: result.interviewId,
    })
  })

  if (!locked.acquired) {
    return NextResponse.json(
      { error: 'generate_in_progress' },
      { status: 409 }
    )
  }
  return locked.result
}
