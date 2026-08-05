import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { recordClientConfirmation } from '@/lib/clients/lens-client-confirmation'

/**
 * POST /api/clients/[workspaceId]/master-lens/[lensId]/client-confirmation
 *
 * Records that the CLIENT confirmed this Master Lens version sounds like them (U9b · R35, KD14).
 *
 * IT NEVER GATES. Promotion, the workspace unlock, and generation do not read this record and must
 * not start to: making the client's sign-off block go-live would reverse KD11 and give onboarding a
 * second finish line. This route writes a display record and returns it.
 *
 * Body: `{ confirmed_by_name: string, version_id: string, note?: string }`
 *   - `confirmed_by_name` is the CLIENT contact who confirmed — free text, because that person has
 *     no account here. It is the only operator-supplied value; the timestamp and the recording staff
 *     user are both derived server-side, never accepted from the request (sec-new-01).
 *   - `version_id` binds the record to the version the operator was looking at. The record lives ON
 *     that row, so the binding cannot drift.
 *
 * 200 → `{ confirmation }`
 * 400 → bad body
 * 401 → not authenticated
 * 403 → not staff / workspace missing / the lens is not a master lens belonging to this workspace
 * 404 → that version does not exist on that lens
 * 500 → the staff-session RPC failed, or the lens lookup / confirmation write raised
 *
 * ─── What actually protects this route (corrected in review) ───
 *
 * NOT the R35 trigger. `createStaffWorkspaceSession` already hands back a **service-role** client
 * (`staff-workspace-client.ts` opens with `createServiceClient()`), so `auth.role()` is
 * `service_role` on every staff route and the guard's
 * `auth.role() IS DISTINCT FROM 'service_role'` predicate never fires here. An earlier version of
 * this comment claimed the staff session's own client "is refused 42501 by design" — it is not, and
 * believing otherwise would credit this path with a control it does not have.
 *
 * The guard exists to stop a **token-bearing workspace owner** writing these columns directly
 * through PostgREST, which matters because `lens_versions` carries a blanket grant to
 * `anon`/`authenticated` and its UPDATE policy has a `USING` clause with no `WITH CHECK`.
 *
 * So the only control on THIS path is the workspace → lens → version scoping inside
 * `recordClientConfirmation`. Treat that scoping as load-bearing and review it as if the trigger
 * did not exist, because for this caller it does not.
 *
 * The explicit `createServiceClient()` below is kept deliberately: it makes the writer identity
 * legible at the call site instead of depending on an implementation detail of
 * `createStaffWorkspaceSession`. The staff session is what AUTHORISES the call.
 *
 * Helper errors propagate as thrown errors, which Next maps to 500 — the repo convention recorded
 * in `master-lens-definitive.ts` ("we destructure `{ data, error }` from `.rpc()` calls and never
 * wrap in try/catch"). The sibling promotion route behaves the same way.
 */

type Params = { params: Promise<{ workspaceId: string; lensId: string }> }

/** Long enough for a real name, short enough that the column is not a free-text dumping ground. */
const MAX_NAME_CHARS = 120
const MAX_NOTE_CHARS = 1000

export async function POST(request: NextRequest, { params }: Params) {
  const { workspaceId, lensId } = await params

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

  const body = (await request.json().catch(() => ({}))) as {
    confirmed_by_name?: unknown
    version_id?: unknown
    note?: unknown
  }

  const confirmedByName =
    typeof body.confirmed_by_name === 'string' ? body.confirmed_by_name.trim() : ''
  if (!confirmedByName) {
    return NextResponse.json(
      { error: 'confirmed_by_name is required — who at the client confirmed it?' },
      { status: 400 },
    )
  }
  if (confirmedByName.length > MAX_NAME_CHARS) {
    return NextResponse.json(
      { error: `confirmed_by_name must be ${MAX_NAME_CHARS} characters or fewer` },
      { status: 400 },
    )
  }
  if (typeof body.version_id !== 'string' || body.version_id.length === 0) {
    return NextResponse.json({ error: 'version_id is required (uuid string)' }, { status: 400 })
  }
  const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim() : null
  if (note && note.length > MAX_NOTE_CHARS) {
    return NextResponse.json(
      { error: `note must be ${MAX_NOTE_CHARS} characters or fewer` },
      { status: 400 },
    )
  }

  // The recorder's display name, resolved server-side and denormalised onto the row — there is no FK
  // from lens_versions to publishers for this column, so a join could not resolve it later and the
  // UI would render a uuid.
  const { data: publisher } = await session.client
    .from('publishers')
    .select('name, display_name')
    .eq('id', user.id)
    .maybeSingle()
  const recordedByName =
    (publisher as { display_name?: string | null; name?: string | null } | null)?.display_name ||
    (publisher as { name?: string | null } | null)?.name ||
    null

  const service = await createServiceClient()
  const result = await recordClientConfirmation(service, {
    workspaceId,
    lensId,
    versionId: body.version_id,
    confirmedByName,
    note,
    recordedByUserId: user.id,
    recordedByName,
  })

  if (result.status === 'lens_workspace_mismatch') {
    return NextResponse.json(
      { error: 'Lens does not belong to this workspace', code: 'lens_workspace_mismatch' },
      { status: 403 },
    )
  }
  if (result.status === 'not_found') {
    return NextResponse.json(
      { error: 'That Master Lens version was not found on this lens' },
      { status: 404 },
    )
  }

  return NextResponse.json({ confirmation: result.confirmation })
}
