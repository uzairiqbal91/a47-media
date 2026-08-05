/**
 * Route-boundary tests for `POST /api/clients/[workspaceId]/master-lens/[lensId]/definitive` (U7).
 *
 * Helper behaviour is covered in `__tests__/lib/clients/master-lens-definitive.test.ts` and the
 * unlock behaviour in `__tests__/lib/clients/unlock-gate-moves-to-lens.test.ts`.
 *
 * What is covered HERE is the R17/AE6 refusal U9a added, which exists only at this boundary and
 * which no helper test can reach. `lensId` comes off the URL and the staff session is is_staff-WIDE:
 * it proves the caller may act on `workspaceId`, not that this lens has anything to do with it.
 * Since promotion now takes a workspace live, an unchecked pair would let a staff caller promote any
 * lens under any workspace's URL — and because the unlock derives its workspace from the LENS row,
 * the workspace that went live would not even be the one on screen.
 *
 * AE5 verbatim (Definitive on March 1 by Sarah; re-gen on April 15 creates new draft, prior
 * Definitive preserved, lens_id pointer updated) requires the Supabase test DB — tracked in
 * `schema.test.ts` under the `requires Supabase test DB` describe blocks.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}))
vi.mock('@/lib/workspace/staff-workspace-client', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/workspace/staff-workspace-client')
  >('@/lib/workspace/staff-workspace-client')
  return { ...actual, createStaffWorkspaceSession: vi.fn() }
})
vi.mock('@/lib/clients/master-lens-definitive', async () => {
  const actual = await vi.importActual<typeof import('@/lib/clients/master-lens-definitive')>(
    '@/lib/clients/master-lens-definitive',
  )
  return { ...actual, markMasterDefinitive: vi.fn() }
})

import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceSession } from '@/lib/workspace/staff-workspace-client'
import { markMasterDefinitive } from '@/lib/clients/master-lens-definitive'
import { POST } from '@/app/api/clients/[workspaceId]/master-lens/[lensId]/definitive/route'

const STAFF = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const WS = '11111111-1111-1111-1111-111111111111'
const OTHER_WS = '22222222-2222-2222-2222-222222222222'
const LENS = '33333333-3333-3333-3333-333333333333'
const VERSION = '44444444-4444-4444-4444-444444444444'

const getUser = vi.fn()

/** Records the filters the route applies to its `lenses` ownership lookup. */
type LensLookup = { eqs: Array<[string, unknown]>; is: Array<[string, unknown]> }

function makeSessionClient(
  lens: Record<string, unknown> | null,
  opts: { lensError?: string; lookup?: LensLookup } = {},
) {
  const lookup = opts.lookup ?? { eqs: [], is: [] }
  const from = vi.fn().mockImplementation((table: string) => {
    if (table !== 'lenses') throw new Error(`unexpected table ${table}`)
    const builder: Record<string, unknown> = {}
    builder.select = () => builder
    builder.eq = (col: string, val: unknown) => {
      lookup.eqs.push([col, val])
      return builder
    }
    builder.is = (col: string, val: unknown) => {
      lookup.is.push([col, val])
      return builder
    }
    builder.maybeSingle = () =>
      Promise.resolve({
        data: lens,
        error: opts.lensError ? { message: opts.lensError } : null,
      })
    return builder
  })
  return { from, lookup }
}

function req() {
  return new NextRequest('http://localhost/api/clients/x/master-lens/y/definitive', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirmed: true, target_version_id: VERSION }),
  })
}

const PARAMS = { params: Promise.resolve({ workspaceId: WS, lensId: LENS }) }

/** Wires a staff session whose `lenses` read returns `lens`. */
function arrange(lens: Record<string, unknown> | null, opts: { lensError?: string } = {}) {
  const client = makeSessionClient(lens, opts)
  vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
    ok: true,
    workspace: { id: WS } as never,
    client: client as never,
    workspaceId: WS,
  } as never)
  return client
}

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: STAFF } } })
  vi.mocked(createClient).mockImplementation(async () => ({ auth: { getUser } }) as never)
  vi.mocked(markMasterDefinitive).mockResolvedValue({
    status: 'ok',
    definitiveVersionId: VERSION,
    definitiveAt: '2026-08-05T00:00:00Z',
    amName: 'Andre',
    unlock: 'unlocked',
  })
})

describe('R17/AE6 — the lens must belong to THIS workspace', () => {
  it('403s when the lens belongs to a different workspace, and never promotes', async () => {
    // AE6 exactly: a staff caller pastes someone else's lens id under this workspace's URL.
    arrange({ id: LENS, client_workspace_id: OTHER_WS, lens_type: 'master' })

    const res = await POST(req(), PARAMS)

    expect(res.status).toBe(403)
    await expect(res.json()).resolves.toMatchObject({ code: 'lens_workspace_mismatch' })
    // The refusal has to happen BEFORE the promotion, or the workspace is already live by the time
    // the route decides it should not have been.
    expect(vi.mocked(markMasterDefinitive)).not.toHaveBeenCalled()
  })

  it('403s when the lens is not a master lens, and never promotes', async () => {
    // Production holds 50 Definitive `qa` versions on legacy operator lenses. None may promote here.
    arrange({ id: LENS, client_workspace_id: WS, lens_type: 'qa' })

    const res = await POST(req(), PARAMS)

    expect(res.status).toBe(403)
    await expect(res.json()).resolves.toMatchObject({ code: 'lens_workspace_mismatch' })
    expect(vi.mocked(markMasterDefinitive)).not.toHaveBeenCalled()
  })

  it('403s when the lens does not exist, and never promotes', async () => {
    arrange(null)

    const res = await POST(req(), PARAMS)

    expect(res.status).toBe(403)
    expect(vi.mocked(markMasterDefinitive)).not.toHaveBeenCalled()
  })

  it('500s — not 403, and not a promotion — when the ownership lookup itself fails', async () => {
    // A failed read is not "the lens does not belong here". Answering 403 would be a guess; letting
    // it fall through to the promotion would be worse.
    arrange(null, { lensError: 'connection reset' })

    const res = await POST(req(), PARAMS)

    expect(res.status).toBe(500)
    expect(vi.mocked(markMasterDefinitive)).not.toHaveBeenCalled()
  })

  it('excludes archived lenses from the ownership lookup', async () => {
    // CLAUDE.md: "**Lenses**: always `.is('archived_at', null)`." Without it a retired lens still
    // passes this check and can be promoted — which now also takes the workspace live.
    const client = arrange({ id: LENS, client_workspace_id: WS, lens_type: 'master' })

    await POST(req(), PARAMS)

    expect(client.lookup.is).toContainEqual(['archived_at', null])
    expect(client.lookup.eqs).toContainEqual(['id', LENS])
  })

  it('promotes and reports the unlock outcome when the lens legitimately belongs here', async () => {
    arrange({ id: LENS, client_workspace_id: WS, lens_type: 'master' })

    const res = await POST(req(), PARAMS)

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({
      definitive_version_id: VERSION,
      am_name: 'Andre',
      // R32: the caller must be able to tell a promotion that went live from one that did not.
      unlock: 'unlocked',
    })
    expect(vi.mocked(markMasterDefinitive)).toHaveBeenCalledTimes(1)
  })

  it('carries a FAILED unlock through on the 200, so the client can tell the operator', async () => {
    // The promotion committed; the workspace did not go live. The route must not hide that behind a
    // bare 200 — `DefinitiveConfirmDialog` branches on this field.
    arrange({ id: LENS, client_workspace_id: WS, lens_type: 'master' })
    vi.mocked(markMasterDefinitive).mockResolvedValue({
      status: 'ok',
      definitiveVersionId: VERSION,
      definitiveAt: '2026-08-05T00:00:00Z',
      amName: 'Andre',
      unlock: 'failed',
    })

    const res = await POST(req(), PARAMS)

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ unlock: 'failed' })
  })

  it('carries the unlock outcome on the already_definitive arm — the retry path', async () => {
    // R32's retry lands here: the RPC returns early without touching the workspace, so this arm
    // carrying a real unlock outcome is what makes the retry a recovery rather than a no-op.
    arrange({ id: LENS, client_workspace_id: WS, lens_type: 'master' })
    vi.mocked(markMasterDefinitive).mockResolvedValue({
      status: 'already_definitive',
      definitiveVersionId: VERSION,
      amName: 'Andre',
      unlock: 'unlocked',
    })

    const res = await POST(req(), PARAMS)

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({
      already_definitive: true,
      unlock: 'unlocked',
    })
  })
})

describe('POST /api/clients/[workspaceId]/master-lens/[lensId]/definitive', () => {
  it.todo('401 when not authenticated')
  it.todo('403 when caller is not staff')
  it.todo('400 when body confirmed !== true')
  it.todo('400 when target_version_id missing')
  it.todo('400 when the workspace has am_user_id IS NULL (U6 AM-required gate)')
  it.todo('404 when the target version does not exist')
  it.todo('409 when the target version is not the current draft (stale)')
  it.todo('writes one client_workspace_audit_log row with field=definitive_transition')
  it.todo('updates client_workspaces.lens_id to point at this lens row')
})
