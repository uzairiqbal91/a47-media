import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { writeAuditLog } from '@/lib/clients/audit-log'
import { loadBillingAccountSummary, loadClientUsageDisplay } from '@/lib/usage/workspace-billing-display'

/**
 * ENG-1144 — the client account that pays for a Mission Control workspace. Staff only.
 *
 *   GET  ?q=<email start>  → up to 10 existing accounts whose email starts with q (3+ characters)
 *   GET                    → the current billing account and its usage this week
 *   PUT  { publisherId }   → pick an account (or null to go back to "A47 pays"); audit-logged
 *
 * Picking an account grants it NOTHING: workspace access stays `created_by = actor OR
 * is_staff(actor)` plus the external allowlist. There is no client acceptance step (Andre).
 */

type Params = { params: Promise<{ workspaceId: string }> }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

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
      console.error('[billing-account] search failed:', error.message)
      return NextResponse.json({ error: 'Search failed — try again.' }, { status: 500 })
    }
    const accounts = ((data ?? []) as Array<{ publisher_id: string; email: string; display_name: string | null; is_staff: boolean }>)
      .map((row) => ({ publisherId: row.publisher_id, email: row.email, displayName: row.display_name, isStaff: row.is_staff }))
    return NextResponse.json({ accounts })
  }

  const [account, usage] = await Promise.all([
    loadBillingAccountSummary(client, workspaceId),
    loadClientUsageDisplay(client, workspaceId),
  ])
  return NextResponse.json({ account, usage })
}

export async function PUT(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const auth = await staffSession(workspaceId)
  if (!auth.ok) return auth.response
  const { client, workspace } = auth.session

  const body = (await req.json().catch(() => null)) as { publisherId?: unknown } | null
  const next = body?.publisherId
  if (next !== null && (typeof next !== 'string' || !UUID.test(next))) {
    return NextResponse.json({ error: 'Pick an account from the list.' }, { status: 400 })
  }

  if (typeof next === 'string') {
    const { data: publisher, error } = await client.from('publishers').select('id').eq('id', next).maybeSingle()
    if (error) return NextResponse.json({ error: 'Could not check that account — try again.' }, { status: 500 })
    if (!publisher) return NextResponse.json({ error: 'That account does not exist.' }, { status: 400 })
  }

  const { data: current, error: readError } = await client
    .from('client_workspaces')
    .select('billing_publisher_id')
    .eq('id', workspaceId)
    .single()
  if (readError) return NextResponse.json({ error: 'Could not read the workspace — try again.' }, { status: 500 })
  const previous = (current as { billing_publisher_id: string | null }).billing_publisher_id

  if (previous !== next) {
    const { error: updateError } = await client
      .from('client_workspaces')
      .update({
        billing_publisher_id: next,
        billing_set_by: auth.userId,
        billing_set_at: new Date().toISOString(),
      })
      .eq('id', workspaceId)
    if (updateError) {
      console.error('[billing-account] update failed:', updateError.message)
      return NextResponse.json({ error: 'Could not save the billing account — try again.' }, { status: 500 })
    }
    await writeAuditLog(client, {
      workspaceId,
      field: 'billing_publisher_id',
      oldValue: previous,
      newValue: next,
      changedByUserId: auth.userId,
    })
    // Make sure the account has its weekly allowance row, so its usage reads right away.
    if (typeof next === 'string') {
      const { error: ensureError } = await client.rpc('ensure_usage_allowance', { p_publisher_id: next })
      if (ensureError) console.error('[billing-account] ensure_usage_allowance failed:', ensureError.message)
    }
  }

  const [account, usage] = await Promise.all([
    loadBillingAccountSummary(client, workspace.id),
    loadClientUsageDisplay(client, workspace.id),
  ])
  return NextResponse.json({ account, usage })
}
