import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({ createServiceClient: vi.fn() }))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/workspace/resolve-workspace-actor')>()),
  resolveWorkspaceActor: vi.fn(),
  workspaceActorErrorResponse: vi.fn(
    () => new Response(JSON.stringify({ error: 'denied' }), { status: 403 }),
  ),
}))

import { createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { authorizeAutomationById } from '@/lib/automation/authorize-automation'

const USER = 'user-1'
const OWNER = 'owner-1'
const WS = 'ws-1'

/** Service-client double that returns a scripted automation row from the by-id fetch. */
function svcReturning(automation: Record<string, unknown> | null) {
  return {
    from: () => ({
      select: () => ({ eq: () => ({ single: async () => ({ data: automation }) }) }),
    }),
  }
}

beforeEach(() => vi.clearAllMocks())

describe('authorizeAutomationById (client-scoped)', () => {
  it('workspace row: authorizes via resolveWorkspaceActor and returns its client + owner', async () => {
    const svc = svcReturning({ id: 'a1', publisher_id: OWNER, client_workspace_id: WS })
    vi.mocked(createServiceClient).mockResolvedValue(svc as never)
    const actorClient = { tag: 'actor' }
    vi.mocked(resolveWorkspaceActor).mockResolvedValue(
      { ok: true, client: actorClient, workspaceId: WS } as never,
    )

    const res = await authorizeAutomationById('a1', USER)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.workspaceId).toBe(WS)
    expect(res.ownerUserId).toBe(OWNER)
    expect(res.client).toBe(actorClient)
    // A colleague (staff) who did NOT create the automation is authorized by the workspace, not
    // publisher_id — that is the whole client-scoping point.
    expect(resolveWorkspaceActor).toHaveBeenCalledWith(WS, USER, svc, undefined)
  })

  it('passes requireOnboarded through when asked (run-now path)', async () => {
    const svc = svcReturning({ id: 'a1', publisher_id: OWNER, client_workspace_id: WS })
    vi.mocked(createServiceClient).mockResolvedValue(svc as never)
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client: {}, workspaceId: WS } as never)

    await authorizeAutomationById('a1', USER, { requireOnboarded: true })
    expect(resolveWorkspaceActor).toHaveBeenCalledWith(WS, USER, svc, { requireOnboarded: true })
  })

  it('workspace row, unauthorized actor → the resolveWorkspaceActor error response', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(
      svcReturning({ id: 'a1', publisher_id: OWNER, client_workspace_id: WS }) as never,
    )
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' } as never)

    const res = await authorizeAutomationById('a1', USER)
    expect(res.ok).toBe(false)
    if (res.ok) return
    expect(res.response.status).toBe(403)
  })

  // ENG-914 — run-now, toggle, rename and delete all come through here. An external Mission Control
  // user on a workspace they are not allowlisted for must be refused, so this runs the REAL resolver
  // against a service client that says exactly that.
  it('an external user allowlisted for another workspace is refused like any stranger', async () => {
    const actual = await vi.importActual<typeof import('@/lib/workspace/resolve-workspace-actor')>(
      '@/lib/workspace/resolve-workspace-actor',
    )
    vi.mocked(resolveWorkspaceActor).mockImplementation(actual.resolveWorkspaceActor)
    vi.mocked(workspaceActorErrorResponse).mockImplementation(actual.workspaceActorErrorResponse)
    const workspaceRow = {
      id: WS, workspace_kind: 'standard', name: 'Client', slug: 'client', created_by: OWNER,
      lens_id: null, brand_kit_id: null, agent_config: null, archived_at: null,
      onboarding_status: 'onboarded', content_language: null, content_languages: null,
    }
    const svc = {
      from: (table: string) => {
        if (table === 'external_workspace_allowlist_block') {
          return {
            select: () => ({
              eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
            }),
          }
        }
        return {
          select: () => ({
            eq: () => ({
              single: async () => ({
                data: table === 'automations'
                  ? { id: 'a1', publisher_id: OWNER, client_workspace_id: WS }
                  : workspaceRow,
                error: null,
              }),
              is: () => ({ single: async () => ({ data: workspaceRow, error: null }) }),
            }),
          }),
        }
      },
      rpc: vi.fn(async (fn: string) => {
        if (fn === 'is_staff') return { data: false, error: null }
        if (fn === 'is_workspace_allowlisted') return { data: false, error: null }
        if (fn === 'get_allowlisted_workspaces') return { data: [{ workspace_id: 'other-ws' }], error: null }
        return { data: null, error: null }
      }),
      auth: { admin: { getUserById: async () => ({ data: { user: { email: 'client@example.com', email_confirmed_at: '2026-09-01T00:00:00Z' } }, error: null }) } },
    }
    vi.mocked(createServiceClient).mockResolvedValue(svc as never)

    for (const opts of [undefined, { requireOnboarded: true }]) {
      const res = await authorizeAutomationById('a1', USER, opts)
      expect(res.ok).toBe(false)
      if (res.ok) return
      expect(res.response.status).toBe(403)
      expect(await res.response.json()).toEqual({ error: 'Workspace not found or access denied' })
    }
  })

  it('legacy null-workspace row: the creator may access it', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(
      svcReturning({ id: 'a1', publisher_id: USER, client_workspace_id: null }) as never,
    )
    const res = await authorizeAutomationById('a1', USER)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.workspaceId).toBeNull()
    expect(res.ownerUserId).toBe(USER)
    expect(resolveWorkspaceActor).not.toHaveBeenCalled()
  })

  it('legacy null-workspace row: a non-creator gets 404 (ids stay unenumerable)', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(
      svcReturning({ id: 'a1', publisher_id: OWNER, client_workspace_id: null }) as never,
    )
    const res = await authorizeAutomationById('a1', USER)
    expect(res.ok).toBe(false)
    if (res.ok) return
    expect(res.response.status).toBe(404)
  })

  it('missing automation → 404', async () => {
    vi.mocked(createServiceClient).mockResolvedValue(svcReturning(null) as never)
    const res = await authorizeAutomationById('missing', USER)
    expect(res.ok).toBe(false)
    if (res.ok) return
    expect(res.response.status).toBe(404)
  })
})
