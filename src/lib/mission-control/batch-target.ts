/**
 * Shared batch contract for the operator queue.
 *
 * The limit lives here, and only here, so the route and the action bar cannot disagree about
 * how many items one request may carry. This file stays free of server imports so the queue UI
 * can read the same constant.
 */

export const MISSION_CONTROL_BATCH_LIMIT = 50

export type BatchAction = 'approve' | 'reject' | 'reschedule'

export type BatchKind = 'compliance_approval' | 'content_review'

export interface BatchItemRequest {
  id: string
  kind?: BatchKind
  expectedVersion?: number
}

export interface BatchItemOutcome {
  id: string
  ok: boolean
  reason: string | null
}

export type BatchTarget =
  | { ok: true; kind: BatchKind; targetId: string }
  | { ok: false }

/**
 * An exception id is `review:<content output>` or `approval:<compliance piece>`.
 * The approval queue sends the piece id with `kind` instead of a prefix.
 */
export function batchTarget(item: BatchItemRequest): BatchTarget {
  const id = item.id.trim()
  const split = id.indexOf(':')
  const prefix = split > 0 ? id.slice(0, split) : null
  const rest = split > 0 ? id.slice(split + 1).trim() : id

  if (prefix === 'review' && rest) return { ok: true, kind: 'content_review', targetId: rest }
  if (prefix === 'approval' && rest) return { ok: true, kind: 'compliance_approval', targetId: rest }
  if (!prefix && item.kind && id) return { ok: true, kind: item.kind, targetId: id }
  return { ok: false }
}
