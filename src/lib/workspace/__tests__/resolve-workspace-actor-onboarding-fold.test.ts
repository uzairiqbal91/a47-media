/**
 * U10 (#361) — the folded onboarding gate on resolveWorkspaceActor + its error-response mapping, and the
 * standalone requireOnboarded staying intact for existing callers.
 */
import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  resolveWorkspaceActor,
  requireOnboarded,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'

const OWNER = 'owner-1'

function clientFor(workspace: Record<string, unknown> | null): SupabaseClient {
  const b: Record<string, unknown> = {}
  b.from = () => b
  b.select = () => b
  b.eq = () => b
  b.is = () => b
  b.single = async () => (workspace ? { data: workspace, error: null } : { data: null, error: { code: 'PGRST116' } })
  return b as unknown as SupabaseClient
}

function workspace(onboardingStatus: string): Record<string, unknown> {
  return { id: 'ws-1', workspace_kind: 'standard', name: 'W', slug: 'w', created_by: OWNER, lens_id: null, brand_kit_id: null, agent_config: {}, archived_at: null, onboarding_status: onboardingStatus, content_language: 'en' }
}

describe('resolveWorkspaceActor — folded onboarding gate (#361)', () => {
  it('with { requireOnboarded }, a not-yet-onboarded workspace resolves to not_onboarded (carrying the workspace)', async () => {
    const res = await resolveWorkspaceActor('ws-1', OWNER, clientFor(workspace('in_progress')), { requireOnboarded: true })
    expect(res.ok).toBe(false)
    if (res.ok) throw new Error('expected failure')
    expect(res.reason).toBe('not_onboarded')
    expect((res as { workspace: { id: string } }).workspace.id).toBe('ws-1')
  })

  it('with { requireOnboarded }, an onboarded workspace resolves ok', async () => {
    const res = await resolveWorkspaceActor('ws-1', OWNER, clientFor(workspace('onboarded')), { requireOnboarded: true })
    expect(res.ok).toBe(true)
  })

  it('WITHOUT the option, a not-onboarded workspace still resolves ok (backward compatible)', async () => {
    const res = await resolveWorkspaceActor('ws-1', OWNER, clientFor(workspace('in_progress')))
    expect(res.ok).toBe(true)
  })

  it('an unauthorized actor is not_authorized regardless of onboarding state (never told about it)', async () => {
    const res = await resolveWorkspaceActor('ws-1', 'someone-else', {
      from: () => ({ select: () => ({ eq: () => ({ is: () => ({ single: async () => ({ data: workspace('in_progress'), error: null }) }) }) }) }),
      rpc: async () => ({ data: false, error: null }),
      auth: { admin: { getUserById: async () => ({ data: { user: null }, error: null }) } },
    } as unknown as SupabaseClient, { requireOnboarded: true })
    expect(res.ok).toBe(false)
    if (res.ok) throw new Error('expected failure')
    expect(res.reason).toBe('not_authorized')
  })
})

describe('workspaceActorErrorResponse — not_onboarded mapping', () => {
  it('maps not_onboarded to the same 403 body as the standalone requireOnboarded (which stays exported for existing callers)', () => {
    const res = workspaceActorErrorResponse({ ok: false, reason: 'not_onboarded', workspace: workspace('in_progress') as never })
    expect(res.status).toBe(403)
    // Sanity: the standalone export the folded path reuses is still present + unchanged.
    expect(requireOnboarded({ onboarding_status: 'onboarded' } as never)).toBeNull()
  })
})
