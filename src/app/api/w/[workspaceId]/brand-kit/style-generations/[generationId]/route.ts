import { NextRequest, NextResponse } from 'next/server'

import { authoriseStyleGeneration } from '@/lib/brand/style-generation-access'
import { styleRoundErrorResponse } from '@/lib/brand/style-generation-http'
import { presentSignedStyleGeneration } from '@/lib/brand/style-generation-run'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Params = { params: Promise<{ workspaceId: string; generationId: string }> }

export async function GET(_request: NextRequest, { params }: Params) {
  const { workspaceId, generationId } = await params
  const auth = await authoriseStyleGeneration(workspaceId)
  if (!auth.ok) return auth.response
  try {
    const round = await presentSignedStyleGeneration(auth.client, auth.workspaceId, generationId)
    if (!round) return NextResponse.json({ error: 'The round was not found' }, { status: 404 })
    return NextResponse.json(round)
  } catch (error) {
    return styleRoundErrorResponse(error)
  }
}
