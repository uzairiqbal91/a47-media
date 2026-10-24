import { NextRequest, NextResponse } from 'next/server'
import { resumeHook } from 'workflow/api'

import { authoriseStyleGeneration } from '@/lib/brand/style-generation-access'
import { approveStyleReadingBodySchema, styleReadingHookToken } from '@/lib/brand/style-generation-contract'
import { styleRoundErrorResponse } from '@/lib/brand/style-generation-http'
import { approveReading } from '@/lib/brand/style-generation-run'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Params = { params: Promise<{ workspaceId: string; generationId: string }> }

/** The reading is free. Approving it is the moment the five sets start, and the holds begin. */
export async function POST(request: NextRequest, { params }: Params) {
  const { workspaceId, generationId } = await params
  const auth = await authoriseStyleGeneration(workspaceId)
  if (!auth.ok) return auth.response
  const body = approveStyleReadingBodySchema.safeParse(await request.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: 'Say which notes to keep and which to leave out.' }, { status: 400 })
  try {
    await approveReading(auth.client, {
      workspaceId: auth.workspaceId,
      generationId,
      actorUserId: auth.actorUserId,
    }, body.data.keep, body.data.leaveOut)
    try {
      await resumeHook(styleReadingHookToken(generationId), { outcome: 'approved' })
    } catch (error) {
      console.error('[style-generations] could not wake the job', error)
      return NextResponse.json({ error: 'The reading was saved, but the job was not ready to continue. Try again.' }, { status: 409 })
    }
    return NextResponse.json({ stage: 'painting' })
  } catch (error) {
    return styleRoundErrorResponse(error)
  }
}
