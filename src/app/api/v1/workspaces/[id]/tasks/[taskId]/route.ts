import { NextRequest } from 'next/server'
import { handleV1TaskGet } from '@/lib/api/v1/handle-task-get'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ id: string; taskId: string }> }

export async function GET(req: NextRequest, { params }: Params) {
  const { id, taskId } = await params
  return handleV1TaskGet(req, { workspaceId: id, taskId })
}
