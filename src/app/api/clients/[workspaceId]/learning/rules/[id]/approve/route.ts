import type { NextRequest } from 'next/server'
import { runLearningRuleAction } from '@/lib/learning/rule-route'

type Params = { params: Promise<{ workspaceId: string; id: string }> }

/**
 * POST /api/clients/[workspaceId]/learning/rules/[id]/approve — activate a lesson written before
 * ENG-892, when lessons still waited for approval. Owner or staff.
 */
export async function POST(_req: NextRequest, { params }: Params) {
  const { workspaceId, id } = await params
  return runLearningRuleAction(workspaceId, id, 'approve')
}
