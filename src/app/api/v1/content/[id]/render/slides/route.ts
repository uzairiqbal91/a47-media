import { NextRequest } from 'next/server'
import { handleV1ContentPaintStart } from '@/lib/api/v1/start-content-paint'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

type Params = { params: Promise<{ id: string }> }

export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params
  return handleV1ContentPaintStart(req, {
    route: '/api/v1/content/[id]/render/slides',
    contentOutputId: id,
    mode: 'slide',
    maxDurationSeconds: maxDuration,
  })
}
