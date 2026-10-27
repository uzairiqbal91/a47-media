import { NextRequest, NextResponse } from 'next/server'

import { authoriseStyleGeneration } from '@/lib/brand/style-generation-access'
import { styleRoundErrorResponse } from '@/lib/brand/style-generation-http'
import { previewVideoCover, videoCoverSpecForSet } from '@/lib/brand/style-set-video-cover'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Params = { params: Promise<{ workspaceId: string; setId: string }> }

/** ENG-1549 — a saved set's matching video cover, as a small picture. Staff only. */
export async function GET(_request: NextRequest, { params }: Params) {
  const { workspaceId, setId } = await params
  const auth = await authoriseStyleGeneration(workspaceId)
  if (!auth.ok) return auth.response
  try {
    const spec = await videoCoverSpecForSet(auth.client, auth.workspaceId, setId, { requireOn: false })
    if (!spec) return NextResponse.json({ error: 'Only a set the generator made can have a matching video cover.' }, { status: 404 })
    return NextResponse.json({ cover: await previewVideoCover(auth.client, auth.workspaceId, spec) })
  } catch (error) {
    return styleRoundErrorResponse(error)
  }
}
