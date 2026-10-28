import { NextRequest, NextResponse } from 'next/server'

import { authoriseStyleGeneration } from '@/lib/brand/style-generation-access'
import { startStyleGenerationBodySchema } from '@/lib/brand/style-generation-contract'
import { styleRoundErrorResponse } from '@/lib/brand/style-generation-http'
import { activeStyleGeneration } from '@/lib/brand/style-generation-run'
import { openStyleRound, saveExampleAsIs } from '@/lib/brand/style-generation-start'
import { readStyleGeneration, saveStyleGeneration, setStyleGenerationRunId } from '@/lib/brand/style-generation-store'
import { enqueueWorkflowRun } from '@/lib/workflow/enqueue'
import { styleGenerationWorkflow } from '@/workflows/style-generation'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

// ENG-1760 — starting from a post that is not saved yet reads it first (up to about a minute).
export const maxDuration = 300

type Params = { params: Promise<{ workspaceId: string }> }

/** The newest round still running, for the Styles tile. */
export async function GET(_request: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const auth = await authoriseStyleGeneration(workspaceId)
  if (!auth.ok) return auth.response
  try {
    const active = await activeStyleGeneration(auth.client, auth.workspaceId)
    return NextResponse.json({ active })
  } catch (error) {
    return styleRoundErrorResponse(error)
  }
}

/** Start a round, or save the example as an ordinary style set. */
export async function POST(request: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const auth = await authoriseStyleGeneration(workspaceId)
  if (!auth.ok) return auth.response
  const body = startStyleGenerationBodySchema.safeParse(await request.json().catch(() => null))
  if (!body.success) {
    return NextResponse.json({ error: body.error.issues[0]?.message ?? 'Choose an example first.' }, { status: 400 })
  }
  try {
    if (body.data.mode === 'use_as_is') {
      const saved = await saveExampleAsIs(auth.client, auth.workspaceId, body.data.source, auth.actorUserId)
      return NextResponse.json({ mode: 'use_as_is', ...saved }, { status: saved.created ? 201 : 200 })
    }
    const opened = await openStyleRound(auth.client, {
      workspaceId: auth.workspaceId,
      actorUserId: auth.actorUserId,
      body: body.data,
    })
    const job = { generationId: opened.id, workspaceId: auth.workspaceId, actorUserId: auth.actorUserId }
    const run = await enqueueWorkflowRun(styleGenerationWorkflow, job, {
      label: '[style-generation] enqueue failed',
      context: { generationId: opened.id },
    })
    if (!run.started) {
      const round = await readStyleGeneration(auth.client, auth.workspaceId, opened.id)
      if (round) {
        await saveStyleGeneration(auth.client, auth.workspaceId, opened.id, {
          ...round.inputs,
          stage: 'done',
          error: 'The job did not start. Nothing was charged.',
        }, 'failed')
      }
      return NextResponse.json({ error: 'The job did not start. Nothing was charged.' }, { status: 503 })
    }
    await setStyleGenerationRunId(auth.client, auth.workspaceId, opened.id, run.runId)
    return NextResponse.json({
      id: opened.id,
      status: 'running',
      stage: 'reading',
      quote: opened.quote,
    }, { status: 201 })
  } catch (error) {
    return styleRoundErrorResponse(error)
  }
}
