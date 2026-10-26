import { NextRequest, NextResponse } from 'next/server'

import { authoriseStyleGeneration } from '@/lib/brand/style-generation-access'
import { restoreStyleVariationBodySchema } from '@/lib/brand/style-generation-contract'
import { styleRoundErrorResponse } from '@/lib/brand/style-generation-http'
import { assertLetter, restoreVariationVersion } from '@/lib/brand/style-generation-run'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Params = { params: Promise<{ workspaceId: string; generationId: string; letter: string }> }

/** ENG-1545 — show and save an earlier version of a set again. Free. */
export async function POST(request: NextRequest, { params }: Params) {
  const { workspaceId, generationId, letter: rawLetter } = await params
  const auth = await authoriseStyleGeneration(workspaceId)
  if (!auth.ok) return auth.response
  const body = restoreStyleVariationBodySchema.safeParse(await request.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: 'Name the version to restore.' }, { status: 400 })
  try {
    const letter = assertLetter(rawLetter.toUpperCase())
    const restored = await restoreVariationVersion(auth.client, {
      workspaceId: auth.workspaceId,
      generationId,
      actorUserId: auth.actorUserId,
    }, letter, body.data.version)
    return NextResponse.json(restored)
  } catch (error) {
    return styleRoundErrorResponse(error)
  }
}
