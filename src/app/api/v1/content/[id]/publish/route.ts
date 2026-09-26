import { NextRequest } from 'next/server'
import { handleV1PublishEligibility } from '@/lib/api/v1/publish-eligibility'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ id: string }> }

/** Read eligibility. This route does not publish. */
export async function GET(req: NextRequest, { params }: Params) {
  const { id } = await params
  return handleV1PublishEligibility(req, id)
}
