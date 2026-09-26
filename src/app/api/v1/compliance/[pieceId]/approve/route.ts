import { NextRequest } from 'next/server'
import { handleV1ComplianceDecision } from '@/lib/api/v1/compliance-decision'
import { complianceApproveInputSchema } from '@/lib/api/v1/review-publish-schemas'

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ pieceId: string }> }

export async function POST(req: NextRequest, { params }: Params) {
  const { pieceId } = await params
  return handleV1ComplianceDecision(req, pieceId, 'approve', complianceApproveInputSchema)
}
