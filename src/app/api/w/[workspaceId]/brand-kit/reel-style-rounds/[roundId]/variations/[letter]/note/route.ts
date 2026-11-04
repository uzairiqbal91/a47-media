import { NextRequest, NextResponse } from 'next/server'

import { reviseReelLookBodySchema } from '@/lib/brand/reel-style-round-contract'
import { reelLookLetter, reviseReelLook, stopReelRound } from '@/lib/brand/reel-style-round'
import { authoriseStyleGeneration } from '@/lib/brand/style-generation-access'
import { styleRoundErrorResponse } from '@/lib/brand/style-generation-http'
import { setStyleGenerationRunId } from '@/lib/brand/style-generation-store'
import { enqueueWorkflowRun } from '@/lib/workflow/enqueue'
import { reelLookNoteWorkflow } from '@/workflows/reel-style-round'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 120

type Params = { params: Promise<{ workspaceId: string; roundId: string; letter: string }> }

/**
 * ENG-1855 — fix a finished look with a typed note ("move the headline higher"). The note is turned
 * into a change of the template here (a refusal comes back at once, nothing charged); the new version
 * then renders in the background like the round's looks. 202: poll the round.
 */
export async function POST(request: NextRequest, { params }: Params) {
  const { workspaceId, roundId, letter: rawLetter } = await params
  const auth = await authoriseStyleGeneration(workspaceId)
  if (!auth.ok) return auth.response
  const body = reviseReelLookBodySchema.safeParse(await request.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: body.error.issues[0]?.message ?? 'Say what to change.' }, { status: 400 })
  const job = { generationId: roundId, workspaceId: auth.workspaceId, actorUserId: auth.actorUserId }
  try {
    const letter = reelLookLetter(rawLetter)
    const revised = await reviseReelLook(auth.client, job, letter, body.data.note)
    const run = await enqueueWorkflowRun(reelLookNoteWorkflow, { ...job, letter }, {
      label: '[reel-style-round] note enqueue failed',
      context: { generationId: roundId, letter },
    })
    if (!run.started) {
      // The new version never renders: close it rather than leave the brand's round running.
      await stopReelRound(auth.client, job)
      return NextResponse.json({ error: 'The change could not start. Nothing was charged.' }, { status: 503 })
    }
    await setStyleGenerationRunId(auth.client, auth.workspaceId, roundId, run.runId)
    return NextResponse.json({ version: revised.version }, { status: 202 })
  } catch (error) {
    return styleRoundErrorResponse(error)
  }
}
