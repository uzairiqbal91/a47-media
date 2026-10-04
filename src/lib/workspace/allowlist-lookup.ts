import type { SupabaseClient } from '@supabase/supabase-js'
import { allowlistEmailDomain, canShareAllowlistByDomain } from './allowlist-email'

export type AllowlistLookupOk = {
  ok: true
  workspaceIds: string[]
  /** Workspaces mapped to this exact email. */
  exactIds: string[]
  /** Extra workspaces from another address on the same business domain (ENG-954). */
  inheritedIds: string[]
}

export type AllowlistLookupResult = AllowlistLookupOk | { ok: false; error: string }

const emptyAllowlist = (): AllowlistLookupOk => ({
  ok: true,
  workspaceIds: [],
  exactIds: [],
  inheritedIds: [],
})

function workspaceIdOf(value: unknown): string | null {
  if (typeof value === 'string' && value.length > 0) return value
  if (value && typeof value === 'object' && 'workspace_id' in value) {
    return workspaceIdOf((value as { workspace_id: unknown }).workspace_id)
  }
  return null
}

function idsFromAllowlistRows(rows: unknown): string[] {
  const list = Array.isArray(rows) ? rows : rows != null ? [rows] : []
  const ids = new Set<string>()
  for (const row of list) {
    const id = workspaceIdOf(row)
    if (id) ids.add(id)
  }
  return [...ids]
}

function isMissingRelation(error: { message?: string; code?: string } | null | undefined): boolean {
  if (!error) return false
  const code = error.code ?? ''
  const message = (error.message ?? '').toLowerCase()
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    message.includes('does not exist') ||
    message.includes('schema cache')
  )
}

/**
 * ENG-956: this exact email is blocked from Mission Control allowlist access (exact row and
 * same-company inherit). Missing block table is treated as "not blocked" so staging keeps working
 * until the migration is applied.
 */
export async function isAllowlistEmailBlocked(
  client: SupabaseClient,
  email: string,
): Promise<{ ok: true; blocked: boolean } | { ok: false; error: string }> {
  const normalized = email.trim().toLowerCase()
  if (!normalized) return { ok: true, blocked: false }

  const { data, error } = await client
    .from('external_workspace_allowlist_block')
    .select('email')
    .eq('email', normalized)
    .maybeSingle()

  if (error) {
    if (isMissingRelation(error)) return { ok: true, blocked: false }
    return { ok: false, error: error.message ?? 'allowlist block lookup failed' }
  }
  return { ok: true, blocked: Boolean(data?.email) }
}

/**
 * Workspaces this confirmed email may review (ENG-885 / ENG-954 / ENG-956).
 *
 * Exact allowlist row first (`get_allowlisted_workspaces`). On a business domain, also every
 * workspace mapped to any other address on that same domain. Gmail and other public inboxes stay
 * exact-email-only.
 *
 * A blocked email gets nothing, even if a coworker is mapped. The inverse is not true: blocking or
 * disabling Anna does not hide her mapped client from Ben. Inherit reads allowlist rows as company
 * mappings, not as live logins — do not skip a source row because that person is blocked.
 */
export async function lookupAllowlistedWorkspaceIds(
  client: SupabaseClient,
  email: string,
): Promise<AllowlistLookupResult> {
  const blocked = await isAllowlistEmailBlocked(client, email)
  if (!blocked.ok) return { ok: false, error: blocked.error }
  if (blocked.blocked) return emptyAllowlist()

  const { data: exactRows, error: exactError } = await client.rpc('get_allowlisted_workspaces', {
    p_email: email,
  })
  if (exactError) {
    return { ok: false, error: exactError.message ?? 'allowlist RPC failed' }
  }

  const exactIds = idsFromAllowlistRows(exactRows)
  if (!canShareAllowlistByDomain(email)) {
    return { ok: true, workspaceIds: exactIds, exactIds, inheritedIds: [] }
  }

  const domain = allowlistEmailDomain(email)
  if (!domain) return { ok: true, workspaceIds: exactIds, exactIds, inheritedIds: [] }

  const { data: domainRows, error: domainError } = await client
    .from('external_workspace_allowlist')
    .select('workspace_id, email')
    .like('email', `%@${domain}`)

  if (domainError) {
    return { ok: false, error: domainError.message ?? 'allowlist domain lookup failed' }
  }

  const self = email.trim().toLowerCase()
  const exact = new Set(exactIds)
  const inheritedIds: string[] = []
  const ids = new Set(exactIds)
  for (const row of domainRows ?? []) {
    const rowEmail = typeof row.email === 'string' ? row.email.trim().toLowerCase() : ''
    if (allowlistEmailDomain(rowEmail) !== domain) continue
    const id = workspaceIdOf(row.workspace_id)
    if (!id) continue
    // Keep rows from a blocked or disabled mapped address. The block list only affects that login.
    ids.add(id)
    if (rowEmail === self) {
      exact.add(id)
      continue
    }
    if (!exact.has(id)) inheritedIds.push(id)
  }

  return { ok: true, workspaceIds: [...ids], exactIds: [...exact], inheritedIds }
}

export async function isEmailAllowlistedForWorkspace(
  client: SupabaseClient,
  email: string,
  workspaceId: string,
): Promise<{ ok: true; allowed: boolean } | { ok: false; error: string }> {
  const blocked = await isAllowlistEmailBlocked(client, email)
  if (!blocked.ok) return { ok: false, error: blocked.error }
  if (blocked.blocked) return { ok: true, allowed: false }

  const { data: exact, error: exactError } = await client.rpc('is_workspace_allowlisted', {
    p_email: email,
    p_workspace_id: workspaceId,
  })
  if (exactError) {
    return { ok: false, error: exactError.message ?? 'allowlist RPC failed' }
  }
  if (exact === true) return { ok: true, allowed: true }
  if (!canShareAllowlistByDomain(email)) return { ok: true, allowed: false }

  const domain = allowlistEmailDomain(email)
  if (!domain) return { ok: true, allowed: false }

  const { data: domainRows, error: domainError } = await client
    .from('external_workspace_allowlist')
    .select('workspace_id, email')
    .eq('workspace_id', workspaceId)
    .like('email', `%@${domain}`)

  if (domainError) {
    return { ok: false, error: domainError.message ?? 'allowlist domain lookup failed' }
  }

  const allowed = (domainRows ?? []).some((row) => allowlistEmailDomain(row.email ?? '') === domain)
  return { ok: true, allowed }
}
