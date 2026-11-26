import 'server-only'
import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'

/**
 * ENG-2103 — Mission Control › Connected apps: staff look up a person and disconnect their MCP apps
 * (lost laptop, security response). The list and the revoke are the person's own Settings helpers
 * (`listConnectedApps`, `revokeAppForPublisher`); this file only holds the staff gate and the email
 * lookup the two staff routes share.
 */

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The acting human from the session cookie, confirmed by the `is_staff` RPC. Fails closed: signed out
 * is 401, not staff or an unreadable check is 403, before any service-role read. The actor is never
 * read from the request.
 */
export async function requireStaffActor(tag: string): Promise<{ ok: true; userId: string } | { ok: false; response: NextResponse }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const { data: isStaff, error } = await supabase.rpc('is_staff', { uid: user.id })
  if (error) console.error(`[${tag}] is_staff RPC failed:`, error.message)
  if (isStaff !== true) return { ok: false, response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
  return { ok: true, userId: user.id }
}

export function normalizeLookupEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const email = raw.trim().toLowerCase()
  if (email.length < 3 || email.length > 320 || !/^[^\s@]+@[^\s@]+$/.test(email)) return null
  return email
}

/**
 * The account id for an email, through the service-only `ops_alert_recipient_ids` lookup (ENG-1584:
 * exact, case-insensitive, skips deleted accounts). `null` when nobody has that email.
 */
export async function findAccountIdByEmail(email: string): Promise<string | null> {
  const service = await createServiceClient()
  const { data, error } = await service.rpc('ops_alert_recipient_ids', { p_emails: [email] })
  if (error) throw new Error('account lookup failed')
  const row = (Array.isArray(data) ? data : []).find(
    (item: { id?: unknown; email?: unknown }) => typeof item.id === 'string' && item.email === email,
  ) as { id: string } | undefined
  return row?.id ?? null
}
