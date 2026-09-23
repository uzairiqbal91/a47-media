import { NextRequest } from 'next/server'
import { readContentRenderStatus } from '@/lib/api/v1/generation-status'
import { handleV1DeskGet } from '@/lib/api/v1/handle-desk-get'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ id: string }> }

export async function GET(req: NextRequest, { params }: Params) {
  const { id } = await params
  return handleV1DeskGet(req, {
    route: '/api/v1/content/[id]/render',
    id,
    idField: 'content_output_id',
    read: readContentRenderStatus,
  })
}
