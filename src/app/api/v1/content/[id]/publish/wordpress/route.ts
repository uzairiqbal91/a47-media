import { NextRequest } from 'next/server'
import { handleV1WordPressPublish } from '@/lib/api/v1/publish-wordpress'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

type Params = { params: Promise<{ id: string }> }

export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params
  return handleV1WordPressPublish(req, id)
}
