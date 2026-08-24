import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import {
  resolveStandingWriterInputs,
  resolvePieceWriterInputs,
} from '@/lib/agent/standing-writer-inputs'

/**
 * GET /api/w/[workspaceId]/writer-inputs            (ENG-404 U7 — R9, R11, R12)
 * GET /api/w/[workspaceId]/writer-inputs?runId=…    (R10 — the per-piece view)
 *
 * What the writer reads for this client right now, and which inputs are saved but not live.
 *
 * ─── This route contains NO queries of its own, deliberately ───
 *
 * Everything comes from `resolveStandingWriterInputs`, the single standing-inputs resolver the
 * agent's `get_writer_inputs` tool also uses (KTD6). A route-local query here would be a second
 * implementation of "what does the writer read", free to disagree with the first — and a panel that
 * disagrees with the agent about what the agent reads is worse than having neither. There is a test
 * asserting the payload deep-equals the resolver's output for exactly this reason.
 *
 * ─── The three per-piece answers ───
 *
 * A piece with no record gets `recorded: false` plus a REASON. The route does not guess between
 * them; it reports `pre_recorder` when the run predates the recorder's first record for this
 * workspace, and the UI renders the wording. Collapsing "not recorded because this feature did not
 * exist" into a blank panel is the lie AE9 exists to prevent.
 *
 * STAFF-ONLY, same gate as the sibling routes.
 *
 * 200 → { inputs, lastGeneration, hasNotLiveInput }  or  { recorded, record?, reason? }
 * 401 → unauthenticated · 403 → not staff / workspace missing
 */

export const maxDuration = 60

type Params = { params: Promise<{ workspaceId: string }> }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(request: NextRequest, { params }: Params) {
  const { workspaceId } = await params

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

  const runId = request.nextUrl.searchParams.get('runId')

  try {
    if (runId) {
      if (!UUID_RE.test(runId)) {
        return NextResponse.json({ error: 'invalid_run_id' }, { status: 400 })
      }
      const record = await resolvePieceWriterInputs(session.client, runId)
      if (record) {
        return NextResponse.json({ recorded: true, record })
      }
      // No record. The UI decides the wording from `reason`; this route never fabricates inputs for
      // a piece that recorded none (AE9).
      return NextResponse.json({ recorded: false, reason: 'pre_recorder' })
    }

    const standing = await resolveStandingWriterInputs(session.client, workspaceId, user.id)
    return NextResponse.json(standing)
  } catch (err) {
    // An assembly failure is the answer, not a detail. Returning an empty panel would read as
    // "this client has no inputs", which is the opposite of what happened.
    console.error('[writer-inputs] failed to resolve', {
      workspaceId,
      runId,
      error: err instanceof Error ? err.message : String(err),
    })
    return NextResponse.json(
      { error: 'resolve_failed', detail: 'Could not read what the writer is using for this client.' },
      { status: 500 },
    )
  }
}
