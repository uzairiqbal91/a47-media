import { NextRequest, NextResponse } from 'next/server'

import { authoriseStyleGeneration } from '@/lib/brand/style-generation-access'
import { isStyleLetter } from '@/lib/brand/style-generation-contract'
import { styleRoundErrorResponse } from '@/lib/brand/style-generation-http'
import { presentSignedStyleGeneration } from '@/lib/brand/style-generation-run'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Params = { params: Promise<{ workspaceId: string; generationId: string }> }

export async function GET(request: NextRequest, { params }: Params) {
  const { workspaceId, generationId } = await params
  const auth = await authoriseStyleGeneration(workspaceId)
  if (!auth.ok) return auth.response
  // ENG-1545 — `?letter=C&version=1` answers that letter with an earlier version's slides.
  const letter = request.nextUrl.searchParams.get('letter')?.toUpperCase() ?? ''
  const version = Number(request.nextUrl.searchParams.get('version'))
  const show = isStyleLetter(letter) && Number.isInteger(version) && version >= 1 ? { letter, version } : null
  try {
    const round = await presentSignedStyleGeneration(auth.client, auth.workspaceId, generationId, show)
    if (!round) return NextResponse.json({ error: 'The round was not found' }, { status: 404 })
    return NextResponse.json(round)
  } catch (error) {
    return styleRoundErrorResponse(error)
  }
}
