import { NextRequest } from 'next/server'
import { readContentRenderStatus } from '@/lib/api/v1/generation-status'
import { handleV1DeskGet } from '@/lib/api/v1/handle-desk-get'
import { handleV1ContentPaintStart } from '@/lib/api/v1/start-content-paint'

export const dynamic = 'force-dynamic'
export const maxDuration = 600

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

export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params
  return handleV1ContentPaintStart(req, {
    route: '/api/v1/content/[id]/render',
    contentOutputId: id,
    mode: 'render',
    maxDurationSeconds: maxDuration,
  })
}
