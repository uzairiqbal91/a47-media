import { NextRequest } from 'next/server'
import { readWorkspaceContent } from '@/lib/api/v1/desk-reads'
import { handleV1DeskGet } from '@/lib/api/v1/handle-desk-get'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ id: string }> }

export async function GET(req: NextRequest, { params }: Params) {
  const { id } = await params
  return handleV1DeskGet(req, {
    route: '/api/v1/workspaces/[id]/content',
    id,
    idField: 'workspace_id',
    read: readWorkspaceContent,
  })
}
