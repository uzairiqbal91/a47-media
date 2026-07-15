/**
 * POST /api/w/[workspaceId]/brand-kit
 *
 * The write-path for a CLIENT brand kit. The load-bearing behaviour this guards: a client kit is
 * workspace-scoped and must be created WITHOUT `publisher_id`. `brand_kits` still carries the legacy
 * `UNIQUE(publisher_id)` and 15+ routes read the per-user kit via `.eq('publisher_id', user.id).single()`;
 * stamping the operator's id here caused a duplicate-key 500 the instant they onboarded a first client,
 * and would have made those legacy `.single()` reads match two rows. If anyone re-adds `publisher_id`
 * to this insert, the assertion below fails.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(),
  workspaceActorErrorResponse: vi.fn(
    () => new Response(JSON.stringify({ error: 'denied' }), { status: 403 }),
  ),
}))

import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { POST } from '@/app/api/w/[workspaceId]/brand-kit/route'

const WS = 'ws-1'
const getUser = vi.fn()

/** A client whose brand_kits.insert payload is captured, and whose workspace has no kit yet. */
function actorClient(captured: { insert?: Record<string, unknown> }) {
  return {
    from(table: string) {
      if (table === 'client_workspaces') {
        const b: Record<string, unknown> = {}
        b.select = () => b
        b.eq = () => b
        b.single = () => Promise.resolve({ data: { brand_kit_id: null }, error: null })
        b.update = () => ({ eq: () => Promise.resolve({ data: null, error: null }) })
        return b
      }
      // brand_kits
      return {
        insert(payload: Record<string, unknown>) {
          captured.insert = payload
          return {
            select: () => ({
              single: () => Promise.resolve({ data: { id: 'kit-new', ...payload }, error: null }),
            }),
          }
        },
      }
    },
  }
}

function req() {
  return new NextRequest(`http://localhost/api/w/${WS}/brand-kit`, {
    method: 'POST',
    body: JSON.stringify({}),
    headers: { 'content-type': 'application/json' },
  })
}
const params = Promise.resolve({ workspaceId: WS })

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: 'operator-1' } } })
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
})

describe('POST workspace brand-kit', () => {
  it('401s an unauthenticated caller', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    const res = await POST(req(), { params })
    expect(res.status).toBe(401)
    expect(resolveWorkspaceActor).not.toHaveBeenCalled()
  })

  it('403s a caller who may not act in the workspace', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' } as never)
    const res = await POST(req(), { params })
    expect(res.status).toBe(403)
  })

  it('creates the client kit WITHOUT publisher_id, scoped to the workspace', async () => {
    const captured: { insert?: Record<string, unknown> } = {}
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client: actorClient(captured) } as never)

    const res = await POST(req(), { params })
    expect(res.status).toBe(200)

    expect(captured.insert).toBeDefined()
    // The client kit belongs to the workspace, not the operator.
    expect(captured.insert!.client_workspace_id).toBe(WS)
    // The mutation guard: a client kit must NOT carry publisher_id, or it collides with the
    // operator's personal kit and pollutes every legacy `.eq('publisher_id', user.id)` read.
    expect('publisher_id' in captured.insert!).toBe(false)
  })
})
