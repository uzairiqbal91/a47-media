import type { NextRequest } from 'next/server'
import { listLearningRules } from '@/lib/learning/rule-route'

type Params = { params: Promise<{ workspaceId: string }> }

/**
 * GET /api/clients/[workspaceId]/learning/rules — the workspace's lessons (owner or staff, ENG-892).
 */
export async function GET(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  return listLearningRules(workspaceId)
}
