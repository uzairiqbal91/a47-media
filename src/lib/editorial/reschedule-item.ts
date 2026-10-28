import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'

import { GateError, loadPiece } from '@/lib/compliance/gate'
import { recordEvent } from '@/lib/editorial/plan-store'
import type { BatchKind } from '@/lib/mission-control/batch-target'
import { createServiceClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'

/**
 * Move one booked Today slot.
 *
 * The single-item reschedule the batch calls. There is no separate HTTP route: the queue is the
 * only place an operator moves several slots, and this function is the one implementation so the
 * batch cannot grow a second write. Workspace authorization is the row's own workspace, never a
 * workspace id from the request.
 */

const MOVABLE = new Set(['pending', 'scheduled', 'held', 'made', 'queued'])

interface PlanItemRow {
  id: string
  plan_id: string
  client_workspace_id: string
  execution_status: string
  slot_at: string | null
  daily_plans: { timezone: string | null } | { timezone: string | null }[] | null
}

function nothingScheduled(): NextResponse {
  return NextResponse.json({ error: 'Nothing is scheduled for this item.' }, { status: 409 })
}

function slotTimeInZone(instant: Date, timezone: string): string {
  const format = (zone: string) => {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(instant)
    const read = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '00'
    return `${read('hour')}:${read('minute')}:${read('second')}`
  }
  try {
    return format(timezone || 'UTC')
  } catch {
    return format('UTC')
  }
}

async function contentOutputIdFor(
  service: SupabaseClient,
  target: { kind: BatchKind; targetId: string },
): Promise<string | null> {
  if (target.kind === 'content_review') return target.targetId
  try {
    const piece = await loadPiece(service, target.targetId)
    return piece.content_output_id
  } catch (error) {
    if (error instanceof GateError) return null
    throw error
  }
}

export async function rescheduleBookedItem(input: {
  userId: string
  target: { kind: BatchKind; targetId: string }
  scheduledFor: string
}): Promise<Response> {
  const service = await createServiceClient()
  const externalDenial = await forbidIfExternal(service, input.userId)
  if (externalDenial) return externalDenial

  const contentOutputId = await contentOutputIdFor(service, input.target)
  if (!contentOutputId) return nothingScheduled()

  const { data, error } = await service
    .from('daily_plan_items')
    .select('id, plan_id, client_workspace_id, execution_status, slot_at, daily_plans(timezone)')
    .eq('content_output_id', contentOutputId)
    .not('slot_at', 'is', null)
    .order('slot_at', { ascending: true })
    .limit(5)

  if (error) {
    console.error('[reschedule] plan item lookup failed', { contentOutputId, error: error.message })
    return NextResponse.json({ error: 'Could not read the schedule for this item.' }, { status: 500 })
  }

  const rows = (data ?? []) as unknown as PlanItemRow[]
  const row = rows.find((candidate) => MOVABLE.has(candidate.execution_status)) ?? null
  if (!row) {
    if (rows.length === 0) return nothingScheduled()
    return NextResponse.json(
      { error: `This item is ${rows[0].execution_status.replaceAll('_', ' ')}, so its time cannot move.` },
      { status: 409 },
    )
  }

  const actor = await resolveWorkspaceActor(row.client_workspace_id, input.userId, service)
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  const when = new Date(input.scheduledFor)
  const plan = Array.isArray(row.daily_plans) ? row.daily_plans[0] : row.daily_plans
  const slotTime = slotTimeInZone(when, plan?.timezone || 'UTC')

  const { data: updated, error: updateError } = await service
    .from('daily_plan_items')
    .update({ slot_at: when.toISOString(), slot_time: slotTime })
    .eq('id', row.id)
    .in('execution_status', Array.from(MOVABLE))
    .select('id')
    .maybeSingle()

  if (updateError) {
    console.error('[reschedule] slot update failed', { itemId: row.id, error: updateError.message })
    return NextResponse.json({ error: 'Could not move this item.' }, { status: 500 })
  }
  if (!updated) {
    return NextResponse.json(
      { error: 'This item changed while it was being rescheduled.' },
      { status: 409 },
    )
  }

  await recordEvent(service, {
    planId: row.plan_id,
    itemId: row.id,
    workspaceId: row.client_workspace_id,
    eventType: 'rescheduled',
    actorKind: 'human',
    actorUserId: input.userId,
    payload: { slot_at: when.toISOString(), previous_slot_at: row.slot_at },
  })

  return NextResponse.json({ ok: true, id: row.id, slotAt: when.toISOString() })
}
