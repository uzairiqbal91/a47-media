import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizeAllowlistAddress } from './allowlist-email'
import { isAllowlistEmailBlocked } from './allowlist-lookup'

export type AllowlistEntry = { email: string; createdAt: string | null }

export type AllowlistWriteOk = { ok: true; emails: AllowlistEntry[] }
export type AllowlistWriteFail = { ok: false; error: string; status: number }
export type AllowlistWriteResult = AllowlistWriteOk | AllowlistWriteFail

function isUniqueViolation(error: { code?: string } | null | undefined): boolean {
  return error?.code === '23505'
}

function entriesFrom(rows: Array<{ email?: string | null; created_at?: string | null }> | null): AllowlistEntry[] {
  return (rows ?? [])
    .map((row) => ({
      email: typeof row.email === 'string' ? row.email : '',
      createdAt: typeof row.created_at === 'string' ? row.created_at : null,
    }))
    .filter((row) => row.email.length > 0)
}

export async function listWorkspaceAllowlist(
  client: SupabaseClient,
  workspaceId: string,
): Promise<AllowlistWriteResult> {
  const { data, error } = await client
    .from('external_workspace_allowlist')
    .select('email, created_at')
    .eq('workspace_id', workspaceId)
    .order('email', { ascending: true })

  if (error) return { ok: false, error: 'Could not load the allowlist — try again.', status: 500 }
  return { ok: true, emails: entriesFrom(data) }
}

/**
 * Staff CRUD for this workspace's Mission Control allowlist (ENG-1255).
 * Blocked addresses (ENG-956) are refused. A unique row is idempotent.
 */
export async function addWorkspaceAllowlistEmails(
  client: SupabaseClient,
  workspaceId: string,
  rawEmails: unknown[],
  createdBy: string,
): Promise<AllowlistWriteResult> {
  if (rawEmails.length === 0) {
    return { ok: false, error: 'Add at least one email.', status: 400 }
  }

  const unique: string[] = []
  const seen = new Set<string>()
  for (const raw of rawEmails) {
    const email = normalizeAllowlistAddress(raw)
    if (!email) {
      const shown = typeof raw === 'string' && raw.trim() ? raw.trim() : 'That value'
      return { ok: false, error: `${shown} is not a valid email.`, status: 400 }
    }
    if (seen.has(email)) continue
    seen.add(email)
    unique.push(email)
  }

  for (const email of unique) {
    const blocked = await isAllowlistEmailBlocked(client, email)
    if (!blocked.ok) return { ok: false, error: 'Could not check the block list — try again.', status: 500 }
    if (blocked.blocked) {
      return {
        ok: false,
        error: `${email} is blocked from Mission Control and cannot be allowlisted.`,
        status: 400,
      }
    }
  }

  for (const email of unique) {
    const { error } = await client.from('external_workspace_allowlist').insert({
      email,
      workspace_id: workspaceId,
      created_by: createdBy,
    })
    if (error && !isUniqueViolation(error)) {
      return { ok: false, error: 'Could not save the allowlist — try again.', status: 500 }
    }
  }

  return listWorkspaceAllowlist(client, workspaceId)
}

export async function removeWorkspaceAllowlistEmail(
  client: SupabaseClient,
  workspaceId: string,
  rawEmail: unknown,
): Promise<AllowlistWriteResult> {
  const email = normalizeAllowlistAddress(rawEmail)
  if (!email) return { ok: false, error: 'Not a valid email.', status: 400 }

  const { error } = await client
    .from('external_workspace_allowlist')
    .delete()
    .eq('workspace_id', workspaceId)
    .eq('email', email)

  if (error) return { ok: false, error: 'Could not remove that email — try again.', status: 500 }
  return listWorkspaceAllowlist(client, workspaceId)
}
