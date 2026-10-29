import { NextRequest, NextResponse } from 'next/server'

import { authoriseStyleGeneration } from '@/lib/brand/style-generation-access'
import { styleRoundErrorResponse } from '@/lib/brand/style-generation-http'
import { styleRoundStartInfo } from '@/lib/brand/style-generation-start'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Params = { params: Promise<{ workspaceId: string }> }

/** ENG-1782 — the price and rounds left for the Start button. Starts nothing, charges nothing. */
export async function GET(_request: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const auth = await authoriseStyleGeneration(workspaceId)
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json(await styleRoundStartInfo(auth.client, auth.workspaceId, auth.actorUserId))
  } catch (error) {
    return styleRoundErrorResponse(error)
  }
}
