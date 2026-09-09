import { NextRequest, NextResponse } from 'next/server'

import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { hashLockKey, withAdvisoryLock } from '@/lib/api/advisory-lock'
import { undoReonboarding } from '@/lib/clients/reonboarding-undo'

/**
 * POST /api/clients/[workspaceId]/reonboard/[reonboardingId]/undo — ENG-564.
 *
 * Put a client back on the brand documents they had before a re-onboarding — every part it
 * changed, together, in one action.
 *
 * ─── Staff only, same as the change it reverses ───
 *
 * `createStaffWorkspaceSession`, not `resolveWorkspaceActor`. An undo is the same authority as the
 * change: if a client cannot rebuild their own voice, they cannot un-rebuild it either.
 *
 * ─── The same lock as the apply ───
 *
 * Keyed on `reonboard:apply`, deliberately the SAME key rather than an `:undo` sibling. An undo
 * running while a new re-onboarding is being applied would have each snapshot the other's
 * half-written state, and two different keys would let exactly that happen. They are the same
 * operation on the same documents and they must not overlap.
 *
 * 200 → `{ status: 'ok', outcomes }` — per part: restored, skipped or failed
 * 200 → `{ status: 'already_undone', undoneAt }` — not an error; the state is already the goal
 * 401 → not authenticated
 * 403 → not staff, or the workspace is missing / archived
 * 404 → no such re-onboarding for this workspace
 * 409 → `{ status: 'stale' }` — something changed since; NOTHING was written
 * 409 → `{ error: 'reonboard_in_progress' }` — a change or undo is already running
 * 500 → every part failed
 */
export const maxDuration = 300

type Params = { params: Promise<{ workspaceId: string; reonboardingId: string }> }

export async function POST(_req: NextRequest, { params }: Params) {
  const { workspaceId, reonboardingId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const session = await createStaffWorkspaceSession(workspaceId, user.id)
  if (!session.ok) {
    return staffSessionErrorResponse(session)
  }

  const lockKey = hashLockKey(`${workspaceId}:reonboard:apply`)
  const locked = await withAdvisoryLock(session.client, lockKey, async () => {
    const result = await undoReonboarding(session.client, {
      workspaceId,
      reonboardingId,
      actorUserId: user.id,
    })

    if (result.status === 'not_found') {
      return NextResponse.json({ status: 'not_found' }, { status: 404 })
    }
    // 409, because it is a conflict with newer work rather than a bad request — and because
    // nothing was written, so retrying after looking at what changed is the right next move.
    if (result.status === 'stale') {
      return NextResponse.json(result, { status: 409 })
    }
    if (result.status === 'failed') {
      return NextResponse.json(result, { status: 500 })
    }
    return NextResponse.json(result, { status: 200 })
  })

  if (!locked.acquired) {
    return NextResponse.json({ error: 'reonboard_in_progress' }, { status: 409 })
  }
  return locked.result
}
