import { NextRequest, NextResponse } from 'next/server'

import { authoriseStyleGeneration } from '@/lib/brand/style-generation-access'
import { refineStyleVariationBodySchema } from '@/lib/brand/style-generation-contract'
import { styleRoundErrorResponse } from '@/lib/brand/style-generation-http'
import { abandonUnstartedRetry, assertLetter, openRefine } from '@/lib/brand/style-generation-run'
import { enqueueWorkflowRun } from '@/lib/workflow/enqueue'
import { styleGenerationRetryWorkflow } from '@/workflows/style-generation'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Params = { params: Promise<{ workspaceId: string; generationId: string; letter: string }> }

/**
 * ENG-1545 — a new version of a painted set from notes pinned to its slides. Paid as a redo and
 * painted by the retry job, which reads the notes from the new version's plan.
 */
export async function POST(request: NextRequest, { params }: Params) {
  const { workspaceId, generationId, letter: rawLetter } = await params
  const auth = await authoriseStyleGeneration(workspaceId)
  if (!auth.ok) return auth.response
  const body = refineStyleVariationBodySchema.safeParse(await request.json().catch(() => null))
  if (!body.success) {
    return NextResponse.json({ error: 'Pin 1 to 10 notes, each on a slide, with a few words.' }, { status: 400 })
  }
  try {
    const letter = assertLetter(rawLetter.toUpperCase())
    const job = { workspaceId: auth.workspaceId, generationId, actorUserId: auth.actorUserId }
    const opened = await openRefine(auth.client, job, letter, body.data)
    const run = await enqueueWorkflowRun(styleGenerationRetryWorkflow, { ...job, letter }, {
      label: '[style-generation] refine enqueue failed',
      context: { generationId, letter },
    })
    if (!run.started) {
      await abandonUnstartedRetry(auth.client, job, opened.variationId)
      return NextResponse.json({ error: 'The new version did not start. Nothing was charged.' }, { status: 503 })
    }
    return NextResponse.json({
      letter,
      version: opened.version,
      variationId: opened.variationId,
      status: 'queued',
      chargeStatus: null,
      usageCents: opened.usageCents,
    }, { status: 202 })
  } catch (error) {
    return styleRoundErrorResponse(error)
  }
}
