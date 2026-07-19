/**
 * Automation execution endpoint.
 * Triggered by Vercel Cron (defined in vercel.json).
 * Runs the full content generation pipeline for each due automation.
 *
 * Auth: Vercel sends Authorization: Bearer <CRON_SECRET> automatically.
 * All DB operations use createServiceClient() to bypass RLS.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { getDueAutomations } from '@/lib/automation/scheduler'
import { executeAutomation } from '@/lib/automation/pipeline'
import type { ExecutionResult } from '@/lib/automation/pipeline'

// 300, not 120: the infographic path's shared Seedream renderer allows up to 210s for the
// render alone (+ bounded post-render legs) — a 120s budget killed the function mid-render
// and stranded the run at 'generating'.
export const maxDuration = 300

export async function GET(request: NextRequest) {
  try {
    // Auth: verify Vercel Cron secret
    const cronSecret = process.env.CRON_SECRET
    const authHeader = request.headers.get('authorization')
    if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const client = await createServiceClient()
    console.log('[AutomationExecute] Starting execution cycle')

    // 1. Find automations due to run
    const dueAutomations = await getDueAutomations(client)
    console.log(`[AutomationExecute] Found ${dueAutomations.length} automation(s) due to run`)

    if (dueAutomations.length === 0) {
      return NextResponse.json({ success: true, executed: 0, message: 'No automations due' })
    }

    const results: ExecutionResult[] = []

    // 2. Execute each automation sequentially
    for (const automation of dueAutomations) {
      const result = await executeAutomation(automation, client)
      results.push(result)
    }

    const successCount = results.filter(r => r.success).length
    console.log(`[AutomationExecute] Cycle complete: ${successCount}/${results.length} succeeded`)

    return NextResponse.json({
      success: true,
      executed: results.length,
      succeeded: successCount,
      results,
    })
  } catch (error) {
    console.error('[AutomationExecute] Fatal error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    )
  }
}
