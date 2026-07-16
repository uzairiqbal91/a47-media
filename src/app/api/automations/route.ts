import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
  requireOnboarded,
} from '@/lib/workspace/resolve-workspace-actor'
import type { SelectionCriteria } from '@/types/database'

/** Self-serve plan limit: how many automations a user may run FOR THEMSELVES. */
const MAX_AUTOMATIONS = 4

/**
 * Client-workspace limit: how many automations one CLIENT may have.
 *
 * A separate budget on a separate axis, because it is a separate thing. Deliberately the same
 * number — this fix exists to unblock the Clients product, not to invent a new pricing policy.
 * Raise it when a real client needs a fifth content stream, not before.
 */
const MAX_AUTOMATIONS_PER_CLIENT = 4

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

    // If workspace_id provided, authorize the actor against it
    if (workspaceId) {
      const actor = await resolveWorkspaceActor(workspaceId, user.id)
      if (!actor.ok) return workspaceActorErrorResponse(actor)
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

    // NOTE: the quota check used to live here — BEFORE the body was parsed, so it could not know
    // whether this was a self-serve automation or client work. It has moved below, to where that
    // is known. See the comment there; it was blocking the entire Clients product.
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

    // If workspace_id provided, authorize the actor against it
    let clientWorkspaceId: string | null = null
    if (body.client_workspace_id) {
      const actor = await resolveWorkspaceActor(body.client_workspace_id, user.id)
      if (!actor.ok) return workspaceActorErrorResponse(actor)
      // O6 hard gate: no automations for a client still onboarding.
      const gate = requireOnboarded(actor.workspace)
      if (gate) return gate
      clientWorkspaceId = actor.workspaceId
    }

    // ─── The quota, scoped to the dimension it is actually about ───
    //
    // `MAX_AUTOMATIONS` is a SELF-SERVE plan limit: how many content automations one user may run
    // for themselves. It was counting EVERY automation the user owns — including client work —
    // against that one budget.
    //
    // Which means an operator with 4 self-serve automations could serve **zero clients**, and the
    // platform could serve at most 4 clients per operator no matter how many it onboarded. The
    // Clients product was unreachable, and the error message said "delete an existing automation".
    //
    // Measured in production the day this was found: 12 automations, ALL self-serve, 0 bound to a
    // client — against 9 client workspaces that each needed at least one. This cap was the reason
    // `content_outputs.client_workspace_id` had 0 writers out of 1,501 rows. The FK, the feed, the
    // Mission Control queue and the compliance gate were all waiting on a quota check.
    //
    // So: two budgets, because they are two different things.
    //
    //   * SELF-SERVE — per user, and it must NOT be diluted by client work. Unchanged behaviour
    //     for every existing user.
    //   * CLIENT WORK — per WORKSPACE, not per creator. It is agency work: staff-gated
    //     (`resolveWorkspaceActor` above), and the client is paying for it. Per-workspace rather
    //     than per-(creator, workspace) so two staff working the same client cannot quietly stack
    //     two budgets on it.
    //
    // `.is('client_workspace_id', null)` and NOT `.eq(..., null)` — PostgREST emits `col=eq.null`,
    // which matches nothing, so `.eq` would silently count ZERO self-serve automations and the cap
    // would never fire at all.
    const { count } = clientWorkspaceId
      ? await supabase
          .from('automations')
          .select('*', { count: 'exact', head: true })
          .eq('client_workspace_id', clientWorkspaceId)
      : await supabase
          .from('automations')
          .select('*', { count: 'exact', head: true })
          .eq('publisher_id', user.id)
          .is('client_workspace_id', null)

    const limit = clientWorkspaceId ? MAX_AUTOMATIONS_PER_CLIENT : MAX_AUTOMATIONS
    if ((count || 0) >= limit) {
      return NextResponse.json({
        error: clientWorkspaceId
          ? `This client already has the maximum of ${limit} automations. Delete one first.`
          : `Maximum ${limit} automations allowed. Please delete an existing automation first.`
      }, { status: 400 })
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
