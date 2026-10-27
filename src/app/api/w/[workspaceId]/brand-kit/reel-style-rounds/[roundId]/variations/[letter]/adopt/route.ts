import { NextRequest, NextResponse } from 'next/server'

import { adoptReelLookBodySchema } from '@/lib/brand/reel-style-round-contract'
import { adoptReelLook, reelLookLetter } from '@/lib/brand/reel-style-round'
import { authoriseStyleGeneration } from '@/lib/brand/style-generation-access'
import { styleRoundErrorResponse } from '@/lib/brand/style-generation-http'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Params = { params: Promise<{ workspaceId: string; roundId: string; letter: string }> }

/** ENG-1548 — save a rendered look as a video style. `useNow` makes it the brand's reel style. */
export async function POST(request: NextRequest, { params }: Params) {
  const { workspaceId, roundId, letter: rawLetter } = await params
  const auth = await authoriseStyleGeneration(workspaceId)
  if (!auth.ok) return auth.response
  const body = adoptReelLookBodySchema.safeParse(await request.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: 'Name the video style (up to 60 characters).' }, { status: 400 })
  try {
    const saved = await adoptReelLook(auth.client, {
      workspaceId: auth.workspaceId,
      generationId: roundId,
      actorUserId: auth.actorUserId,
    }, reelLookLetter(rawLetter), body.data.name, body.data.useNow === true)
    return NextResponse.json(saved)
  } catch (error) {
    return styleRoundErrorResponse(error)
  }
}
