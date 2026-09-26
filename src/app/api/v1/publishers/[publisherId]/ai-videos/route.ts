import { NextRequest } from 'next/server'
import { handleV1PublisherMediaStart } from '@/lib/api/v1/start-publisher-media'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

type Params = { params: Promise<{ publisherId: string }> }

export async function POST(req: NextRequest, { params }: Params) {
  const { publisherId } = await params
  return handleV1PublisherMediaStart(req, {
    route: '/api/v1/publishers/[publisherId]/ai-videos',
    kind: 'video',
    publisherId,
  })
}
