import { NextRequest, NextResponse } from 'next/server'
import { resumeHook } from 'workflow/api'

import { authoriseStyleGeneration } from '@/lib/brand/style-generation-access'
import { styleReadingHookToken } from '@/lib/brand/style-generation-contract'
import { styleRoundErrorResponse } from '@/lib/brand/style-generation-http'
import { cancelStyleRound } from '@/lib/brand/style-generation-run'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Params = { params: Promise<{ workspaceId: string; generationId: string }> }

/** "Back" on the reading step: the round closes now instead of holding the brand for 24 h. */
export async function POST(_request: NextRequest, { params }: Params) {
  const { workspaceId, generationId } = await params
  const auth = await authoriseStyleGeneration(workspaceId)
  if (!auth.ok) return auth.response
  try {
    await cancelStyleRound(auth.client, {
      workspaceId: auth.workspaceId,
      generationId,
      actorUserId: auth.actorUserId,
    })
    // Wake the waiting job so it ends now; the round is already closed if this fails.
    await resumeHook(styleReadingHookToken(generationId), { outcome: 'expired' }).catch((error: unknown) => {
      console.error('[style-generations] could not wake the job after a cancel', error)
    })
    return NextResponse.json({ ok: true })
  } catch (error) {
    return styleRoundErrorResponse(error)
  }
}
