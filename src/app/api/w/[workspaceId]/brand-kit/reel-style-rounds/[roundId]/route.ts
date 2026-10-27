import { NextRequest, NextResponse } from 'next/server'

import { presentReelRound } from '@/lib/brand/reel-style-round'
import { authoriseStyleGeneration } from '@/lib/brand/style-generation-access'
import { styleRoundErrorResponse } from '@/lib/brand/style-generation-http'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Params = { params: Promise<{ workspaceId: string; roundId: string }> }

/** ENG-1548 — a reel round and its five looks, every finished sample signed for an hour. The screen polls this. */
export async function GET(_request: NextRequest, { params }: Params) {
  const { workspaceId, roundId } = await params
  const auth = await authoriseStyleGeneration(workspaceId)
  if (!auth.ok) return auth.response
  try {
    const view = await presentReelRound(auth.client, auth.workspaceId, roundId)
    if (!view) return NextResponse.json({ error: 'That round was not found' }, { status: 404 })
    return NextResponse.json(view)
  } catch (error) {
    return styleRoundErrorResponse(error)
  }
}
