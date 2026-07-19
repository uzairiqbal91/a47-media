/**
 * Manual automation execution endpoint — "Run Now".
 * Triggers the full content generation pipeline for a single automation.
 *
 * Auth: User session (not cron secret). Verifies ownership.
 * Execution: Synchronous — response returns after pipeline completes (30-90s).
 */

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { executeAutomation } from '@/lib/automation/pipeline'

// 300, not 120: the infographic path's shared Seedream renderer allows up to 210s for the
// render alone (+ bounded post-render legs) — a 120s budget killed the function mid-render
// and stranded the run at 'generating'.
export const maxDuration = 300

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Verify ownership and load automation with relations (includes lens archived_at for validation)
    const { data: automation, error: fetchError } = await supabase
      .from('automations')
      .select(`
        *,
        format_specs (id, format, spec_name),
        lenses (id, name, archived_at)
      `)
      .eq('id', id)
      .eq('publisher_id', user.id)
      .single()

    if (fetchError || !automation) {
      return NextResponse.json({ error: 'Automation not found' }, { status: 404 })
    }

    // Validate completeness
    if (!automation.format_spec_id) {
      return NextResponse.json(
        { error: 'Cannot run: no content format selected. Edit this automation to choose a format.' },
        { status: 400 }
      )
    }

    if (!automation.lens_id) {
      return NextResponse.json(
        { error: 'Cannot run: no House Lens selected. Edit this automation to choose a House Lens.' },
        { status: 400 }
      )
    }

    // Check if the lens is archived (from the JOIN above)
    const lensData = automation.lenses as { archived_at: string | null } | { archived_at: string | null }[] | null
    const lensRecord = Array.isArray(lensData) ? lensData[0] : lensData
    if (lensRecord?.archived_at) {
      return NextResponse.json(
        { error: 'Cannot run: the selected House Lens has been archived. Edit this automation to choose a different lens.' },
        { status: 400 }
      )
    }

    // Expire stale runs stuck in 'generating' for over 10 minutes (e.g., Vercel timeout)
    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString()
    const serviceClient = await createServiceClient()
    await serviceClient
      .from('runs')
      .update({ status: 'failed', skip_reason: 'Expired: stuck in generating for over 10 minutes' })
      .eq('automation_id', id)
      .eq('status', 'generating')
      .lt('created_at', tenMinutesAgo)

    // Check for in-progress run (only genuinely active ones remain after cleanup)
    const { count: inProgressCount } = await supabase
      .from('runs')
      .select('*', { count: 'exact', head: true })
      .eq('automation_id', id)
      .eq('status', 'generating')

    if (inProgressCount && inProgressCount > 0) {
      return NextResponse.json(
        { error: 'A run is already in progress for this automation.' },
        { status: 409 }
      )
    }

    // Race guard: if last_run_at is very recent, a cron execution likely just ran
    const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000)
    if (automation.last_run_at && new Date(automation.last_run_at) > twoMinutesAgo) {
      return NextResponse.json(
        { error: 'This automation just ran within the last 2 minutes. Please wait before running again.' },
        { status: 409 }
      )
    }

    // Execute with service client (needs RLS bypass for pipeline operations)
    const result = await executeAutomation(automation, serviceClient)

    if (result.success) {
      return NextResponse.json({
        success: true,
        runId: result.runId,
        message: result.error || 'Content generated successfully',
      })
    } else {
      return NextResponse.json({
        success: false,
        error: result.error || 'Automation execution failed',
      })
    }
  } catch (error) {
    console.error('[RunNow] Error:', error)
    return NextResponse.json(
      { error: 'Failed to execute automation' },
      { status: 500 }
    )
  }
}
