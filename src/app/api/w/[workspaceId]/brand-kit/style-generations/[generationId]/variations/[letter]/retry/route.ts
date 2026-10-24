import { NextRequest, NextResponse } from 'next/server'

import { authoriseStyleGeneration } from '@/lib/brand/style-generation-access'
import { styleRoundErrorResponse } from '@/lib/brand/style-generation-http'
import { abandonUnstartedRetry, assertLetter, openRetry } from '@/lib/brand/style-generation-run'
import { enqueueWorkflowRun } from '@/lib/workflow/enqueue'
import { styleGenerationRetryWorkflow } from '@/workflows/style-generation'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Params = { params: Promise<{ workspaceId: string; generationId: string; letter: string }> }

/**
 * A new version of one failed set. The failed version was refunded when it failed.
 * This version holds the redo price and does not count toward the three rounds a week.
 */
export async function POST(_request: NextRequest, { params }: Params) {
  const { workspaceId, generationId, letter: rawLetter } = await params
  const auth = await authoriseStyleGeneration(workspaceId)
  if (!auth.ok) return auth.response
  try {
    const letter = assertLetter(rawLetter.toUpperCase())
    const job = { workspaceId: auth.workspaceId, generationId, actorUserId: auth.actorUserId }
    const opened = await openRetry(auth.client, job, letter)
    const run = await enqueueWorkflowRun(styleGenerationRetryWorkflow, { ...job, letter }, {
      label: '[style-generation] retry enqueue failed',
      context: { generationId, letter },
    })
    if (!run.started) {
      await abandonUnstartedRetry(auth.client, job, opened.variationId)
      return NextResponse.json({ error: 'The retry did not start. Nothing new was charged.' }, { status: 503 })
    }
    return NextResponse.json({ version: opened.version })
  } catch (error) {
    return styleRoundErrorResponse(error)
  }
}
