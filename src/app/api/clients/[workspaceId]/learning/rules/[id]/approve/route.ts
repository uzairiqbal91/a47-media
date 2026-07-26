import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { approveLearningRule } from '@/lib/learning/rule-actions'

type Params = { params: Promise<{ workspaceId: string; id: string }> }

/**
 * POST /api/clients/[workspaceId]/learning/rules/[id]/approve
 */
export async function POST(_req: NextRequest, { params }: Params) {
  const { workspaceId, id: ruleId } = await params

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

  const result = await approveLearningRule(session.client, {
    ruleId,
    workspaceId,
    actorUserId: user.id,
  })

  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 })
  }

  return NextResponse.json({ ok: true })
}
