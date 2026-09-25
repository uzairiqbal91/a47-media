import { NextRequest } from 'next/server'
import { handleV1SocialPublish } from '@/lib/api/v1/publish-social'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

type Params = { params: Promise<{ id: string }> }

export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params
  return handleV1SocialPublish(req, id)
}
