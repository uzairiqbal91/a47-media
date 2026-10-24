import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import {
  addWorkspaceAllowlistEmails,
  listWorkspaceAllowlist,
  removeWorkspaceAllowlistEmail,
} from '@/lib/workspace/allowlist-admin'

/**
 * ENG-1255 — emails that may log in and see this client's Mission Control. Staff only.
 *
 *   GET                    → the current allowlist for this workspace
 *   GET  ?q=<email start>  → up to 10 existing accounts whose email starts with q (3+ characters)
 *   POST { email } | { emails } → add one or many (normalized; blocked addresses refused)
 *   DELETE ?email= | { email }  → remove that address from this workspace
 *
 * Who pays is a different field. This route never writes `billing_publisher_id`.
 */

type Params = { params: Promise<{ workspaceId: string }> }

type StaffSession = Extract<Awaited<ReturnType<typeof createStaffWorkspaceSession>>, { ok: true }>

async function staffSession(
  workspaceId: string,
): Promise<{ ok: false; response: NextResponse } | { ok: true; session: StaffSession; userId: string }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const session = await createStaffWorkspaceSession(workspaceId, user.id)
  if (!session.ok) return { ok: false, response: staffSessionErrorResponse(session) }
  return { ok: true, session, userId: user.id }
}

function writeResponse(result: Awaited<ReturnType<typeof listWorkspaceAllowlist>>) {
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status })
  }
  return NextResponse.json({ emails: result.emails })
}

export async function GET(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const auth = await staffSession(workspaceId)
  if (!auth.ok) return auth.response
  const { client } = auth.session

  const q = req.nextUrl.searchParams.get('q')
  if (q !== null) {
    const query = q.trim().toLowerCase()
    if (query.length < 3) return NextResponse.json({ accounts: [] })
    const { data, error } = await client.rpc('staff_find_accounts_by_email', { p_query: query, p_limit: 10 })
    if (error) {
      console.error('[allowlist] search failed:', error.message)
      return NextResponse.json({ error: 'Search failed — try again.' }, { status: 500 })
    }
    const accounts = ((data ?? []) as Array<{
      publisher_id: string
      email: string
      display_name: string | null
      is_staff: boolean
    }>).map((row) => ({
      publisherId: row.publisher_id,
      email: row.email,
      displayName: row.display_name,
      isStaff: row.is_staff,
    }))
    return NextResponse.json({ accounts })
  }

  return writeResponse(await listWorkspaceAllowlist(client, workspaceId))
}

export async function POST(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const auth = await staffSession(workspaceId)
  if (!auth.ok) return auth.response

  const body = (await req.json().catch(() => null)) as { email?: unknown; emails?: unknown } | null
  const raw = Array.isArray(body?.emails)
    ? body.emails
    : body?.email !== undefined
      ? [body.email]
      : []

  return writeResponse(
    await addWorkspaceAllowlistEmails(auth.session.client, workspaceId, raw, auth.userId),
  )
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const auth = await staffSession(workspaceId)
  if (!auth.ok) return auth.response

  const fromQuery = req.nextUrl.searchParams.get('email')
  const body = (await req.json().catch(() => null)) as { email?: unknown } | null
  const email = fromQuery ?? body?.email ?? null

  return writeResponse(
    await removeWorkspaceAllowlistEmail(auth.session.client, workspaceId, email),
  )
}
