/**
 * Manual automation execution — "Run Now".
 *
 * Authorizes and claims in this request, then starts the workspace agent in `after`
 * so the page is not held open for the whole turn. The turn writes one unpublished draft.
 * The finish bell is written when that turn reaches completed or failed.
 */

import { NextRequest, NextResponse, after } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { prepareAutomationRun } from '@/lib/automation/manage'

export const maxDuration = 300

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = (await request.json().catch(() => null)) as { runOnA47?: unknown; confirm_spend?: unknown } | null
    const prepared = await prepareAutomationRun({
      userId: user.id,
      automationId: id,
      runOnA47: body?.runOnA47 === true,
      confirmSpend: body?.confirm_spend === true,
    })
    if (!prepared.ok) return prepared.response

    after(async () => {
      await prepared.execute()
    })

    return NextResponse.json({ success: true, started: true }, { status: 202 })
  } catch (error) {
    console.error('[RunNow] Error:', error)
    return NextResponse.json(
      { error: 'Failed to start automation run' },
      { status: 500 },
    )
  }
}
