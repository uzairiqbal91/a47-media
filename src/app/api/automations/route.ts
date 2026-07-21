import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import type { SelectionCriteria } from '@/types/database'

/**
 * Max length of an automation instruction. Consistent with the agent chat's 10k-character message
 * cap (dashboard-consolidation Phase 2 — the instruction IS the message the agent runs each tick).
 */
const MAX_INSTRUCTION_LENGTH = 10000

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

    // run_count / last_run_at come straight from the automations row. The agent-driven engine never
    // stamps `runs.automation_id` (the runner is never handed the automation id), so the old per-row
    // override against `runs` reported "0 runs / Never" for every agent-driven automation AND hid the
    // cron-maintained counters — with an N+1 to boot. The cron stamps last_run_at + run_count at claim
    // time, so the automations row is the source of truth for these now.
    return NextResponse.json({
      success: true,
      automations: automations || [],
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

    // Agent-driven engine (dashboard-consolidation Phase 2, R13): the instruction carries ALL user
    // intent now that lens/format are gone. It is the message the workspace agent runs each tick.
    const instruction = typeof body.instruction === 'string' ? body.instruction.trim() : ''
    if (!instruction) {
      return NextResponse.json({ error: 'An instruction is required' }, { status: 400 })
    }
    if (instruction.length > MAX_INSTRUCTION_LENGTH) {
      return NextResponse.json(
        { error: `Instruction must be ${MAX_INSTRUCTION_LENGTH.toLocaleString()} characters or less` },
        { status: 400 },
      )
    }

    // An automation belongs to exactly ONE client workspace (R12) — there is no dashboard-level
    // automations surface anymore. Authorize the actor against it, with the onboarding gate folded in.
    if (!body.client_workspace_id) {
      return NextResponse.json({ error: 'A client workspace is required' }, { status: 400 })
    }
    // O6 hard gate folded into the resolve (#361): no automations for a client still onboarding.
    const actor = await resolveWorkspaceActor(body.client_workspace_id, user.id, undefined, { requireOnboarded: true })
    if (!actor.ok) return workspaceActorErrorResponse(actor)
    const clientWorkspaceId = actor.workspaceId

    // Per-CLIENT quota — agent-driven automations belong to a workspace (R12), so the budget is
    // per-workspace (agency work the client pays for), not per creator. Per-workspace rather than
    // per-(creator, workspace) so two staff on the same client cannot stack two budgets on it.
    const { count } = await supabase
      .from('automations')
      .select('*', { count: 'exact', head: true })
      .eq('client_workspace_id', clientWorkspaceId)

    if ((count || 0) >= MAX_AUTOMATIONS_PER_CLIENT) {
      return NextResponse.json({
        error: `This client already has the maximum of ${MAX_AUTOMATIONS_PER_CLIENT} automations. Delete one first.`,
      }, { status: 400 })
    }

    // Create automation. Agent-driven: the instruction rides in `selection_criteria.instruction`; the
    // workspace's own approved brand identity IS the lens, so `lens_id`/`format_spec_id` are NULL
    // (the U12 migration relaxes `format_spec_id`'s NOT NULL before this deploys).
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
        selection_criteria: { instruction },
        format_spec_id: null,
        lens_id: null,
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
      // Deploy-order guard: agent-driven creates write NULL `format_spec_id`, which needs the U12
      // migration (DROP NOT NULL) applied first. If that hand-run DDL has not landed yet, Postgres
      // raises 23502 here — surface a diagnosable message instead of a generic 500 so the failure
      // points at the pending migration rather than looking like a random server error.
      if ((error as { code?: string }).code === '23502') {
        return NextResponse.json(
          { error: 'The automations engine is not fully cut over yet (a database migration is pending). Please try again shortly.' },
          { status: 503 },
        )
      }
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
