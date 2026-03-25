import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import type { SelectionCriteria } from '@/types/database'

const MAX_AUTOMATIONS = 4

// GET - List user's automations (optionally filtered by workspace)
export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const workspaceId = searchParams.get('workspace_id')

    // If workspace_id provided, verify ownership
    if (workspaceId) {
      const { data: workspace } = await supabase
        .from('client_workspaces')
        .select('id')
        .eq('id', workspaceId)
        .eq('created_by', user.id)
        .single()

      if (!workspace) {
        return NextResponse.json({ error: 'Workspace not found' }, { status: 404 })
      }
    }

    let query = supabase
      .from('automations')
      .select(`
        *,
        format_specs (
          id,
          format,
          spec_name
        ),
        lenses (
          id,
          name
        )
      `)
      .eq('publisher_id', user.id)

    // Filter by workspace if provided
    if (workspaceId) {
      query = query.eq('client_workspace_id', workspaceId)
    }

    const { data: automations, error } = await query
      .order('created_at', { ascending: false })

    if (error) {
      console.error('Error fetching automations:', error)
      return NextResponse.json({ error: 'Failed to fetch automations' }, { status: 500 })
    }

    const automationsWithLiveStats = await Promise.all(
      (automations || []).map(async (automation: any) => {
        const { count: liveRunCount } = await supabase
          .from('runs')
          .select('*', { count: 'exact', head: true })
          .eq('publisher_id', user.id)
          .eq('automation_id', automation.id)

        const { data: latestRun } = await supabase
          .from('runs')
          .select('created_at')
          .eq('publisher_id', user.id)
          .eq('automation_id', automation.id)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle()

        return {
          ...automation,
          run_count: liveRunCount || 0,
          last_run_at: latestRun?.created_at || null,
        }
      })
    )

    return NextResponse.json({
      success: true,
      automations: automationsWithLiveStats,
    })
  } catch (error) {
    console.error('Error in GET /api/automations:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// POST - Create new automation
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Check current automation count
    const { count } = await supabase
      .from('automations')
      .select('*', { count: 'exact', head: true })
      .eq('publisher_id', user.id)

    if ((count || 0) >= MAX_AUTOMATIONS) {
      return NextResponse.json({
        error: `Maximum ${MAX_AUTOMATIONS} automations allowed. Please delete an existing automation first.`
      }, { status: 400 })
    }

    const body = await request.json()

    // Validate required fields
    if (!body.name || !body.name.trim()) {
      return NextResponse.json({ error: 'Name is required' }, { status: 400 })
    }

    if (!body.schedule_type || !['hourly', 'daily', 'weekly'].includes(body.schedule_type)) {
      return NextResponse.json({ error: 'Invalid schedule type' }, { status: 400 })
    }

    if ((body.schedule_type === 'daily' || body.schedule_type === 'weekly') && !body.schedule_time) {
      return NextResponse.json({ error: 'Schedule time is required for daily/weekly automations' }, { status: 400 })
    }

    // Validate weekly schedule_days
    if (body.schedule_type === 'weekly') {
      if (!Array.isArray(body.schedule_days) || body.schedule_days.length === 0) {
        return NextResponse.json({ error: 'At least one day must be selected for weekly automations' }, { status: 400 })
      }
      const validDays = body.schedule_days.every((d: number) => Number.isInteger(d) && d >= 0 && d <= 6)
      if (!validDays) {
        return NextResponse.json({ error: 'Invalid day values in schedule_days' }, { status: 400 })
      }
    }

    // Validate required format_spec_id
    if (!body.format_spec_id) {
      return NextResponse.json({ error: 'Output format is required' }, { status: 400 })
    }

    const { data: formatSpec } = await supabase
      .from('format_specs')
      .select('id')
      .eq('id', body.format_spec_id)
      .single()

    if (!formatSpec) {
      return NextResponse.json({ error: 'Invalid format specification' }, { status: 400 })
    }

    // Validate required lens_id
    if (!body.lens_id) {
      return NextResponse.json({ error: 'House Lens is required' }, { status: 400 })
    }

    const { data: lens } = await supabase
      .from('lenses')
      .select('id')
      .eq('id', body.lens_id)
      .eq('publisher_id', user.id)
      .is('archived_at', null)
      .single()

    if (!lens) {
      return NextResponse.json({ error: 'Invalid or archived House Lens' }, { status: 400 })
    }

    // Validate topic_description length
    if (body.selection_criteria?.topic_description &&
        typeof body.selection_criteria.topic_description === 'string' &&
        body.selection_criteria.topic_description.length > 500) {
      return NextResponse.json({ error: 'Topic description must be 500 characters or less' }, { status: 400 })
    }

    // If workspace_id provided, verify ownership
    let clientWorkspaceId: string | null = null
    if (body.client_workspace_id) {
      const { data: workspace } = await supabase
        .from('client_workspaces')
        .select('id')
        .eq('id', body.client_workspace_id)
        .eq('created_by', user.id)
        .single()

      if (!workspace) {
        return NextResponse.json({ error: 'Workspace not found' }, { status: 404 })
      }
      clientWorkspaceId = body.client_workspace_id
    }

    // Create automation
    const { data: automation, error } = await supabase
      .from('automations')
      .insert({
        publisher_id: user.id,
        client_workspace_id: clientWorkspaceId,
        name: body.name.trim(),
        status: 'active',
        schedule_type: body.schedule_type,
        schedule_time: body.schedule_time || null,
        schedule_days: body.schedule_type === 'weekly' ? body.schedule_days : null,
        timezone: body.timezone || 'UTC',
        selection_criteria: body.selection_criteria || {},
        format_spec_id: body.format_spec_id,
        lens_id: body.lens_id,
      })
      .select(`
        *,
        format_specs (
          id,
          format,
          spec_name
        ),
        lenses (
          id,
          name
        )
      `)
      .single()

    if (error) {
      console.error('Error creating automation:', error)
      return NextResponse.json({ error: 'Failed to create automation' }, { status: 500 })
    }

    return NextResponse.json({
      success: true,
      automation,
    })
  } catch (error) {
    console.error('Error in POST /api/automations:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
