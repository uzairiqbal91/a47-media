import { NextRequest, NextResponse } from 'next/server'

import { authoriseStyleGeneration } from '@/lib/brand/style-generation-access'
import { adoptStyleVariationBodySchema } from '@/lib/brand/style-generation-contract'
import { styleRoundErrorResponse } from '@/lib/brand/style-generation-http'
import { adoptVariation, assertLetter } from '@/lib/brand/style-generation-run'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Params = { params: Promise<{ workspaceId: string; generationId: string; letter: string }> }

/** Save the chosen set as an ordinary style set. `useNow` selects it for the next carousel. */
export async function POST(request: NextRequest, { params }: Params) {
  const { workspaceId, generationId, letter: rawLetter } = await params
  const auth = await authoriseStyleGeneration(workspaceId)
  if (!auth.ok) return auth.response
  const body = adoptStyleVariationBodySchema.safeParse(await request.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: 'Name the style set.' }, { status: 400 })
  try {
    const letter = assertLetter(rawLetter.toUpperCase())
    const saved = await adoptVariation(auth.client, {
      workspaceId: auth.workspaceId,
      generationId,
      actorUserId: auth.actorUserId,
    }, letter, body.data.name, body.data.useNow === true, body.data.videoCover === true)
    return NextResponse.json(saved)
  } catch (error) {
    return styleRoundErrorResponse(error)
  }
}
