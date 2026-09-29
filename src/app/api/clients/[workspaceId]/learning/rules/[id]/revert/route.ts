import type { NextRequest } from 'next/server'
import { runLearningRuleAction } from '@/lib/learning/rule-route'

type Params = { params: Promise<{ workspaceId: string; id: string }> }

/**
 * POST /api/clients/[workspaceId]/learning/rules/[id]/revert — undo an active lesson: the next piece
 * no longer reads it. Owner or staff (ENG-892).
 */
export async function POST(_req: NextRequest, { params }: Params) {
  const { workspaceId, id } = await params
  return runLearningRuleAction(workspaceId, id, 'revert')
}
