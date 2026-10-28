import { NextRequest, NextResponse } from 'next/server'

import { POST as approveCompliance } from '@/app/api/compliance/[pieceId]/approve/route'
import { POST as rejectCompliance } from '@/app/api/compliance/[pieceId]/reject/route'
import { POST as reviewContent } from '@/app/api/content-feed/[id]/review/route'
import { rescheduleBookedItem } from '@/lib/editorial/reschedule-item'
import {
  type BatchAction,
  type BatchItemOutcome,
  type BatchItemRequest,
  type BatchTarget,
  batchTarget,
} from '@/lib/mission-control/batch-target'
import { createServiceClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'

/**
 * One operator action, applied to each selected queue item by the single-item handler that already
 * owns it.
 *
 * Approve and reject call the existing route handlers, so each item repeats that handler's
 * workspace check, audit write, and (on reject) the learning loop. Reschedule calls the one slot
 * move. `Promise.allSettled` is the whole isolation story: one item throwing does not drop the rest.
 */

export interface MissionControlBatchInput {
  userId: string
  action: BatchAction
  items: BatchItemRequest[]
  reason?: string
  scheduledFor?: string
}

function jsonRequest(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function unsupported(action: BatchAction): string {
  switch (action) {
    case 'approve':
      return 'Approve does not apply to this item.'
    case 'reject':
      return 'Reject does not apply to this item.'
    case 'reschedule':
      return 'Nothing is scheduled for this item.'
    default: {
      const neverAction: never = action
      return neverAction
    }
  }
}

async function reasonFromResponse(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown; message?: unknown }
    const error = typeof body?.error === 'string' ? body.error.trim() : ''
    const message = typeof body?.message === 'string' ? body.message.trim() : ''
    if (message && (error === 'Forbidden' || error === 'access_check_unavailable' || error.length === 0)) {
      return message
    }
    if (error) return error
  } catch {
    // A non-JSON failure still names the item.
  }
  return `Request failed (${res.status}).`
}

async function applyOne(input: MissionControlBatchInput, item: BatchItemRequest, target: BatchTarget): Promise<Response> {
  if (!target.ok) {
    return NextResponse.json({ error: unsupported(input.action) }, { status: 409 })
  }

  if (input.action === 'reschedule') {
    // Approve and reject stay on their own handlers, which allow an external reviewer.
    // Moving a slot is not a review.
    const denial = await forbidIfExternal(await createServiceClient(), input.userId)
    if (denial) return denial
    return rescheduleBookedItem({
      userId: input.userId,
      target: { kind: target.kind, targetId: target.targetId },
      scheduledFor: input.scheduledFor ?? '',
    })
  }

  if (target.kind === 'content_review') {
    return reviewContent(
      jsonRequest(`http://localhost/api/content-feed/${target.targetId}/review`, {
        action: input.action,
        ...(input.action === 'reject' ? { rejection_reason: input.reason } : {}),
      }),
      { params: Promise.resolve({ id: target.targetId }) },
    )
  }

  const body = {
    ...(typeof item.expectedVersion === 'number' ? { expectedVersion: item.expectedVersion } : {}),
    ...(input.action === 'reject' ? { reason: input.reason } : {}),
  }
  const params = { params: Promise.resolve({ pieceId: target.targetId }) }
  if (input.action === 'approve') {
    return approveCompliance(jsonRequest(`http://localhost/api/compliance/${target.targetId}/approve`, body), params)
  }
  return rejectCompliance(jsonRequest(`http://localhost/api/compliance/${target.targetId}/reject`, body), params)
}

function thrownReason(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim()
  return 'This item failed.'
}

export async function runMissionControlBatch(input: MissionControlBatchInput): Promise<BatchItemOutcome[]> {
  const settled = await Promise.allSettled(
    input.items.map(async (item) => {
      const target = batchTarget(item)
      const res = await applyOne(input, item, target)
      if (res.ok) return { id: item.id, ok: true, reason: null }
      return { id: item.id, ok: false, reason: await reasonFromResponse(res) }
    }),
  )

  return settled.map((result, index) => {
    if (result.status === 'fulfilled') return result.value
    return { id: input.items[index].id, ok: false, reason: thrownReason(result.reason) }
  })
}
