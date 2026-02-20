import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

const ITEMS_PER_PAGE = 9
const ACTIVITY_LOG_LIMIT = 10

// GET - Fetch paginated runs + activity log for an automation
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: automationId } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Verify ownership
    const { data: automation, error: automationError } = await supabase
      .from('automations')
      .select('id, name, status, run_count')
      .eq('id', automationId)
      .eq('publisher_id', user.id)
      .single()

    if (automationError || !automation) {
      return NextResponse.json({ error: 'Automation not found' }, { status: 404 })
    }

    // Parse pagination params
    const { searchParams } = new URL(request.url)
    const page = parseInt(searchParams.get('page') || '0', 10)
    const offset = page * ITEMS_PER_PAGE

    // Fetch runs with related data
    // Must filter by publisher_id for RLS, and use explicit FK hints to avoid ambiguity
    const { data: runs, error: runsError, count: totalRuns } = await supabase
      .from('runs')
      .select(`
        id, status, created_at, completed_at, selected_angle_index,
        news!runs_news_id_fkey ( news_id, title, category, region ),
        format_specs!runs_format_spec_id_fkey ( id, name, format ),
        content_outputs!content_outputs_run_id_fkey ( id, status )
      `, { count: 'exact' })
      .eq('publisher_id', user.id)
      .eq('automation_id', automationId)
      .order('created_at', { ascending: false })
      .range(offset, offset + ITEMS_PER_PAGE - 1)

    if (runsError) {
      console.error('Error fetching runs:', runsError)
      return NextResponse.json({ error: 'Failed to fetch runs' }, { status: 500 })
    }

    // Fetch activity log (notifications for skips and failures)
    const { data: activityLog, error: activityError } = await supabase
      .from('notifications')
      .select('id, type, title, message, created_at, related_run_id')
      .eq('publisher_id', user.id)
      .eq('related_automation_id', automationId)
      .in('type', ['system', 'automation_failed'])
      .order('created_at', { ascending: false })
      .range(0, ACTIVITY_LOG_LIMIT - 1)

    if (activityError) {
      console.error('Error fetching activity log:', activityError)
      // Non-fatal — still return runs
    }

    return NextResponse.json({
      success: true,
      runs: runs || [],
      activity_log: activityLog || [],
      total_runs: totalRuns || 0,
      automation,
    })
  } catch (error) {
    console.error('Error in GET /api/automations/[id]/runs:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
