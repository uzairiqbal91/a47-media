import type { NextRequest } from 'next/server'
import { runLearningRuleAction } from '@/lib/learning/rule-route'

type Params = { params: Promise<{ workspaceId: string; id: string }> }

/**
 * POST /api/clients/[workspaceId]/learning/rules/[id]/dismiss — discard a lesson that was never
 * active (written before ENG-892). Owner or staff.
 */
export async function POST(_req: NextRequest, { params }: Params) {
  const { workspaceId, id } = await params
  return runLearningRuleAction(workspaceId, id, 'dismiss')
}
