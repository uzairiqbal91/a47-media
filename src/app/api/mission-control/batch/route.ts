/**
 * POST /api/mission-control/batch
 *
 * Approve, reject, or reschedule several queue items. The body is one action plus the items.
 * The response is one outcome per item, in the same order: `{ id, ok, reason }`. A failed item
 * does not cancel the others. Over the batch limit, or a reject with no reason, refuses the
 * whole request before any item runs.
 *
 * Each item is handed to the existing single-item handler (see `batch-actions.ts`), which repeats
 * that item's own workspace authorization and audit. External reviewers may approve and reject.
 * Reschedule refuses them inside `rescheduleBookedItem` (`forbidIfExternal`).
 */
import { NextRequest, NextResponse } from 'next/server'

import { runMissionControlBatch } from '@/lib/mission-control/batch-actions'
import {
  MISSION_CONTROL_BATCH_LIMIT,
  type BatchAction,
  type BatchItemRequest,
  type BatchKind,
} from '@/lib/mission-control/batch-target'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

const ACTIONS: readonly BatchAction[] = ['approve', 'reject', 'reschedule']

function isAction(value: unknown): value is BatchAction {
  return typeof value === 'string' && (ACTIONS as readonly string[]).includes(value)
}

function parseItems(value: unknown): BatchItemRequest[] | string {
  if (!Array.isArray(value) || value.length === 0) return 'Choose at least one item.'
  if (value.length > MISSION_CONTROL_BATCH_LIMIT) {
    return `A batch can include at most ${MISSION_CONTROL_BATCH_LIMIT} items.`
  }
  const items: BatchItemRequest[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') return 'Malformed batch item.'
    const item = raw as { id?: unknown; kind?: unknown; expectedVersion?: unknown }
    if (typeof item.id !== 'string' || item.id.trim().length === 0) return 'Each item needs an id.'
    let kind: BatchKind | undefined
    if (item.kind !== undefined) {
      if (item.kind !== 'compliance_approval' && item.kind !== 'content_review') return 'Malformed batch item.'
      kind = item.kind
    }
    const expectedVersion =
      typeof item.expectedVersion === 'number' && Number.isInteger(item.expectedVersion)
        ? item.expectedVersion
        : undefined
    items.push({ id: item.id.trim(), ...(kind ? { kind } : {}), ...(expectedVersion !== undefined ? { expectedVersion } : {}) })
  }
  return items
}

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = (await req.json().catch(() => null)) as {
    action?: unknown
    items?: unknown
    reason?: unknown
    scheduledFor?: unknown
  } | null
  if (!body || !isAction(body.action)) {
    return NextResponse.json({ error: 'action must be approve, reject, or reschedule.' }, { status: 400 })
  }

  const items = parseItems(body.items)
  if (typeof items === 'string') return NextResponse.json({ error: items }, { status: 400 })

  const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
  if (body.action === 'reject' && reason.length === 0) {
    return NextResponse.json({ error: 'A rejection needs a reason.' }, { status: 400 })
  }

  let scheduledFor: string | undefined
  if (body.action === 'reschedule') {
    if (typeof body.scheduledFor !== 'string' || !Number.isFinite(Date.parse(body.scheduledFor))) {
      return NextResponse.json({ error: 'Choose a time to reschedule to.' }, { status: 400 })
    }
    if (Date.parse(body.scheduledFor) <= Date.now()) {
      return NextResponse.json({ error: 'Pick a time that is still ahead.' }, { status: 400 })
    }
    scheduledFor = new Date(body.scheduledFor).toISOString()
  }

  const outcomes = await runMissionControlBatch({
    userId: user.id,
    action: body.action,
    items,
    ...(reason ? { reason } : {}),
    ...(scheduledFor ? { scheduledFor } : {}),
  })
  return NextResponse.json(outcomes)
}
