import { NextRequest } from 'next/server'
import { handleV1DeskQueryGet } from '@/lib/api/v1/handle-desk-get'
import { readWorkspaceFeed } from '@/lib/api/v1/read-workspace-feed'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ id: string }> }

export async function GET(req: NextRequest, { params }: Params) {
  const { id } = await params
  return handleV1DeskQueryGet(req, {
    route: '/api/v1/workspaces/[id]/feed',
    ids: { workspace_id: id },
    read: (supabase, ids, searchParams) => readWorkspaceFeed(supabase, ids.workspace_id, searchParams),
  })
}
