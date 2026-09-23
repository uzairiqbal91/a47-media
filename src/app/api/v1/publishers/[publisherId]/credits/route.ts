import { NextRequest } from 'next/server'
import { readPublisherCredits } from '@/lib/api/v1/desk-reads'
import { handleV1DeskGet } from '@/lib/api/v1/handle-desk-get'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ publisherId: string }> }

export async function GET(req: NextRequest, { params }: Params) {
  const { publisherId } = await params
  return handleV1DeskGet(req, {
    route: '/api/v1/publishers/[publisherId]/credits',
    id: publisherId,
    idField: 'publisher_id',
    read: readPublisherCredits,
  })
}
