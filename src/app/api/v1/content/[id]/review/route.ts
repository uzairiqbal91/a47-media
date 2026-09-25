import { NextRequest } from 'next/server'
import { handleV1ReviewDecision, handleV1ReviewRead } from '@/lib/api/v1/review-decision'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ id: string }> }

export async function GET(req: NextRequest, { params }: Params) {
  const { id } = await params
  return handleV1ReviewRead(req, id)
}

export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params
  return handleV1ReviewDecision(req, id)
}
