import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceClient } from '@/lib/workspace/staff-workspace-client'
import { generateInterviewQuestions } from '@/lib/clients/interview-question-generator'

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

  const session = await createStaffWorkspaceClient(workspaceId, user.id)
  if (!session) {
    return NextResponse.json(
      { error: 'Workspace not found or staff access denied' },
      { status: 403 }
    )
  }

  const workspace = session.workspace as {
    name: string
    editorial_owner_name: string | null
    primary_beats: string[] | null
  }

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
}
