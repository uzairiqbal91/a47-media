import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/service', () => ({ createServiceClient: vi.fn() }))

import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

/**
 * ENG-1144 — picking a client's account to PAY for a workspace grants that account nothing.
 * Access stays `created_by = actor OR is_staff(actor)` plus the external allowlist.
 */
const WORKSPACE = 'ws-1'
const BILLING_ACCOUNT = 'client-billing-1'

function clientFor(row: Record<string, unknown>) {
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    is: vi.fn(() => query),
    single: vi.fn(async () => ({ data: row, error: null })),
  }
  return {
    from: vi.fn(() => query),
    rpc: vi.fn(async (name: string) => (name === 'is_staff' ? { data: false, error: null } : { data: false, error: null })),
    // An unconfirmed email: no allowlist arm either.
    auth: { admin: { getUserById: vi.fn(async () => ({ data: { user: { email: 'client@example.com', email_confirmed_at: null } }, error: null })) } },
    query,
  }
}

describe('a billing account gets no workspace access', () => {
  it('the account that pays is still not_authorized on the workspace', async () => {
    const client = clientFor({
      id: WORKSPACE,
      workspace_kind: 'standard',
      created_by: 'staff-owner',
      billing_publisher_id: BILLING_ACCOUNT,
      archived_at: null,
      onboarding_status: 'onboarded',
    })

    const result = await resolveWorkspaceActor(WORKSPACE, BILLING_ACCOUNT, client as never)

    expect(result).toEqual({ ok: false, reason: 'not_authorized' })
  })

  it('the access check never even reads the billing column', () => {
    const source = readFileSync(join(process.cwd(), 'src/lib/workspace/resolve-workspace-actor.ts'), 'utf8')
    expect(source).not.toMatch(/billing_publisher_id/)
    const allowlist = readFileSync(join(process.cwd(), 'src/lib/workspace/allowlist-lookup.ts'), 'utf8')
    expect(allowlist).not.toMatch(/billing_publisher_id/)
  })

  it('the billing columns are server-managed: the owner-writable RLS path cannot set them', () => {
    const migration = readFileSync(
      join(process.cwd(), 'supabase/migrations/20261008_01_workspace_billing_account.sql'),
      'utf8',
    )
    expect(migration).toMatch(/NEW\.billing_publisher_id IS DISTINCT FROM OLD\.billing_publisher_id/)
    expect(migration).toMatch(/NEW\.billing_publisher_id IS NOT NULL/)
    expect(migration).toMatch(/REVOKE ALL ON FUNCTION public\.staff_find_accounts_by_email\(text, integer\) FROM PUBLIC, anon, authenticated/)
    expect(migration).toMatch(/REVOKE ALL ON TABLE public\.workspace_usage_events FROM PUBLIC, anon, authenticated/)
  })
})
