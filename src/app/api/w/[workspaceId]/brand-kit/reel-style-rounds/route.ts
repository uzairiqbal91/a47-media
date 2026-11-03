import { NextRequest, NextResponse } from 'next/server'

import { startReelRoundBodySchema } from '@/lib/brand/reel-style-round-contract'
import { closeUnstartedReelRound, openReelRound, reelRoundStartInfo } from '@/lib/brand/reel-style-round'
import { authoriseStyleGeneration } from '@/lib/brand/style-generation-access'
import { styleRoundErrorResponse } from '@/lib/brand/style-generation-http'
import { setStyleGenerationRunId } from '@/lib/brand/style-generation-store'
import { enqueueWorkflowRun } from '@/lib/workflow/enqueue'
import { reelStyleRoundWorkflow } from '@/workflows/reel-style-round'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Params = { params: Promise<{ workspaceId: string }> }

/** ENG-1548 — before a reel round: the round in progress, the price and whether one can start. */
export async function GET(_request: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const auth = await authoriseStyleGeneration(workspaceId)
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json(await reelRoundStartInfo(auth.client, auth.workspaceId, auth.actorUserId))
  } catch (error) {
    return styleRoundErrorResponse(error)
  }
}

/** ENG-1548 / ENG-1855 — start a reel round from ONE example reel. */
export async function POST(request: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const auth = await authoriseStyleGeneration(workspaceId)
  if (!auth.ok) return auth.response
  const body = startReelRoundBodySchema.safeParse(await request.json().catch(() => null))
  if (!body.success) {
    return NextResponse.json({ error: body.error.issues[0]?.message ?? 'Add the example reel\'s link.' }, { status: 400 })
  }
  try {
    const opened = await openReelRound(auth.client, { workspaceId: auth.workspaceId, actorUserId: auth.actorUserId, body: body.data })
    const job = { generationId: opened.id, workspaceId: auth.workspaceId, actorUserId: auth.actorUserId }
    const run = await enqueueWorkflowRun(reelStyleRoundWorkflow, job, {
      label: '[reel-style-round] enqueue failed',
      context: { generationId: opened.id },
    })
    if (!run.started) {
      await closeUnstartedReelRound(auth.client, auth.workspaceId, opened.id)
      return NextResponse.json({ error: 'The job did not start. Nothing was charged.' }, { status: 503 })
    }
    await setStyleGenerationRunId(auth.client, auth.workspaceId, opened.id, run.runId)
    return NextResponse.json({ id: opened.id, status: 'running', stage: 'reading', quote: opened.quote }, { status: 201 })
  } catch (error) {
    return styleRoundErrorResponse(error)
  }
}
