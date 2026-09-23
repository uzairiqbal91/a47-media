import { NextRequest } from 'next/server'
import { handleV1StudioGet } from '@/lib/api/v1/handle-studio-get'
import { readStudioJobEstimate } from '@/lib/api/v1/studio-reads'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ id: string }> }

export async function GET(req: NextRequest, { params }: Params) {
  const { id } = await params
  return handleV1StudioGet(req, {
    route: '/api/v1/studio/jobs/[id]/estimate',
    id,
    read: readStudioJobEstimate,
  })
}
