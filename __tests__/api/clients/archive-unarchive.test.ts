/**
 * Route-boundary tests for the archive + unarchive routes (PR #229):
 *   - `POST /api/clients/[workspaceId]/archive`
 *   - `POST /api/clients/[workspaceId]/unarchive`
 *
 * Lib behaviour (`archiveWorkspace` / `unarchiveWorkspace`) is covered in
 * `__tests__/lib/clients/archive-workspace.test.ts`. These tests focus on the
 * route's wiring: auth, inline staff-gate, discriminator-to-HTTP mapping, and
 * specifically lock in three regressions caught in the prior review-fix commit
 * (5ceca464):
 *
 *   - Fix #5  (staff_check_failed): publishers query `error` returns 500, not 403
 *   - Fix #24 (already_archived):   archiveWorkspace race surfaces as 409
 *   - Fix #23 (mirror body shape):  unarchive happy-path body includes unarchivedAt
 *
 * Unlike the master-lens / sample-lens save routes, these routes do NOT use
 * `createStaffWorkspaceSession` — they do an inline
 * `.from('publishers').select('is_staff').eq('id', user.id).single()` check
 * and then call the lib helper with a service client. So the supabase chain
 * is mocked directly (no staff-session helper), and the lib helpers are
 * mocked at the module level (no actual DB chain to assemble).
 *
 * Real (not mocked):
 *   - nothing — routes are thin wrappers around the lib.
 *
 * Mocked:
 *   - `@/lib/supabase/server` → createClient (auth.getUser + publishers query),
 *     createServiceClient (sentinel; lib helpers are mocked so the client is
 *     never actually used).
 *   - `@/lib/clients/archive-workspace` → archiveWorkspace, unarchiveWorkspace.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}))

vi.mock('@/lib/clients/archive-workspace', () => ({
  archiveWorkspace: vi.fn(),
  unarchiveWorkspace: vi.fn(),
}))

import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  archiveWorkspace,
  unarchiveWorkspace,
} from '@/lib/clients/archive-workspace'
import { POST as archivePOST } from '@/app/api/clients/[workspaceId]/archive/route'
import { POST as unarchivePOST } from '@/app/api/clients/[workspaceId]/unarchive/route'

// ─── Constants ──────────────────────────────────────────────────────────────
const STAFF_USER_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const WORKSPACE_ID = '11111111-1111-1111-1111-111111111111'
const ARCHIVED_AT = '2026-05-13T10:00:00.000Z'
const UNARCHIVED_AT = '2026-05-13T11:00:00.000Z'

// ─── Helpers ────────────────────────────────────────────────────────────────
const getUser = vi.fn()
const publishersSingle = vi.fn()

/**
 * Build a minimal Supabase mock that supports BOTH:
 *   - `auth.getUser()` (called once at the top of each route)
 *   - `from('publishers').select(...).eq(...).single()` (inline staff gate)
 *
 * The `.single()` resolver is shared (`publishersSingle`) so tests can tune
 * the staff-gate outcome per case.
 */
function makeChain() {
  const single = publishersSingle
  const eq = vi.fn().mockReturnValue({ single })
  const select = vi.fn().mockReturnValue({ eq })
  const from = vi.fn().mockReturnValue({ select })
  return {
    auth: { getUser },
    from,
  } as never
}

function makeRequest(path: string): NextRequest {
  return new NextRequest(`http://localhost${path}`, { method: 'POST' })
}

const PARAMS = {
  params: Promise.resolve({ workspaceId: WORKSPACE_ID }),
}

/** Set the staff-gate publishers query to a passing (is_staff=true) result. */
function setStaffOk() {
  publishersSingle.mockResolvedValue({
    data: { is_staff: true },
    error: null,
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  // createClient is the one used for auth + publishers query.
  vi.mocked(createClient).mockImplementation(async () => makeChain())
  // createServiceClient just returns a sentinel — the lib helpers are mocked,
  // so the client never gets used for real queries.
  vi.mocked(createServiceClient).mockImplementation(
    async () => ({ __sentinel: 'service-client' }) as never,
  )
  getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('POST /api/clients/[workspaceId]/archive', () => {
  describe('auth + staff gate', () => {
    it('401 when not authenticated', async () => {
      getUser.mockResolvedValue({ data: { user: null } })

      const res = await archivePOST(
        makeRequest(`/api/clients/${WORKSPACE_ID}/archive`),
        PARAMS,
      )

      expect(res.status).toBe(401)
      expect(await res.json()).toEqual({ error: 'Unauthorized' })
      expect(archiveWorkspace).not.toHaveBeenCalled()
    })

    it('403 not_staff when publishers.is_staff is false', async () => {
      publishersSingle.mockResolvedValue({
        data: { is_staff: false },
        error: null,
      })

      const res = await archivePOST(
        makeRequest(`/api/clients/${WORKSPACE_ID}/archive`),
        PARAMS,
      )

      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({ error: 'Forbidden' })
      expect(archiveWorkspace).not.toHaveBeenCalled()
    })

    it('403 not_staff when publishers row is missing (data null, no error)', async () => {
      // The PGRST116-equivalent: no row but no error either. Should still
      // 403, NOT 500 — only an actual error escalates to staff_check_failed.
      publishersSingle.mockResolvedValue({ data: null, error: null })

      const res = await archivePOST(
        makeRequest(`/api/clients/${WORKSPACE_ID}/archive`),
        PARAMS,
      )

      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({ error: 'Forbidden' })
      expect(archiveWorkspace).not.toHaveBeenCalled()
    })

    // Fix #5 from review: publishers query error → 500, not silent 403.
    it('500 staff_check_failed when publishers query returns a DB error (fix #5)', async () => {
      publishersSingle.mockResolvedValue({
        data: null,
        error: { message: 'connection reset' },
      })

      const res = await archivePOST(
        makeRequest(`/api/clients/${WORKSPACE_ID}/archive`),
        PARAMS,
      )

      expect(res.status).toBe(500)
      expect(await res.json()).toEqual({ error: 'staff_check_failed' })
      expect(archiveWorkspace).not.toHaveBeenCalled()
    })
  })

  // ──────────────────────────────────────────────────────────────────────────
  describe('lib result mapping', () => {
    beforeEach(() => {
      setStaffOk()
    })

    it('404 not_found when archiveWorkspace returns not_found', async () => {
      vi.mocked(archiveWorkspace).mockResolvedValue({ status: 'not_found' })

      const res = await archivePOST(
        makeRequest(`/api/clients/${WORKSPACE_ID}/archive`),
        PARAMS,
      )

      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ error: 'not_found' })
    })

    // Fix #24 from review: race / already-archived → 409, not 200.
    it('409 already_archived when archiveWorkspace returns already_archived (fix #24)', async () => {
      vi.mocked(archiveWorkspace).mockResolvedValue({
        status: 'already_archived',
      })

      const res = await archivePOST(
        makeRequest(`/api/clients/${WORKSPACE_ID}/archive`),
        PARAMS,
      )

      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({ error: 'already_archived' })
    })

    it('200 happy path returns { workspaceId, archivedAt }', async () => {
      vi.mocked(archiveWorkspace).mockResolvedValue({
        status: 'ok',
        workspaceId: WORKSPACE_ID,
        archivedAt: ARCHIVED_AT,
      })

      const res = await archivePOST(
        makeRequest(`/api/clients/${WORKSPACE_ID}/archive`),
        PARAMS,
      )

      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({
        workspaceId: WORKSPACE_ID,
        archivedAt: ARCHIVED_AT,
      })

      // Sanity-check that the route forwarded the actor id from the auth
      // step, not from the URL or body.
      expect(archiveWorkspace).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          workspaceId: WORKSPACE_ID,
          actorUserId: STAFF_USER_ID,
        }),
      )
    })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('POST /api/clients/[workspaceId]/unarchive', () => {
  describe('auth + staff gate', () => {
    it('401 when not authenticated', async () => {
      getUser.mockResolvedValue({ data: { user: null } })

      const res = await unarchivePOST(
        makeRequest(`/api/clients/${WORKSPACE_ID}/unarchive`),
        PARAMS,
      )

      expect(res.status).toBe(401)
      expect(await res.json()).toEqual({ error: 'Unauthorized' })
      expect(unarchiveWorkspace).not.toHaveBeenCalled()
    })

    it('403 not_staff when publishers.is_staff is false', async () => {
      publishersSingle.mockResolvedValue({
        data: { is_staff: false },
        error: null,
      })

      const res = await unarchivePOST(
        makeRequest(`/api/clients/${WORKSPACE_ID}/unarchive`),
        PARAMS,
      )

      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({ error: 'Forbidden' })
      expect(unarchiveWorkspace).not.toHaveBeenCalled()
    })

    // Fix #5 from review: publishers query error → 500, not silent 403.
    it('500 staff_check_failed when publishers query returns a DB error (fix #5)', async () => {
      publishersSingle.mockResolvedValue({
        data: null,
        error: { message: 'connection reset' },
      })

      const res = await unarchivePOST(
        makeRequest(`/api/clients/${WORKSPACE_ID}/unarchive`),
        PARAMS,
      )

      expect(res.status).toBe(500)
      expect(await res.json()).toEqual({ error: 'staff_check_failed' })
      expect(unarchiveWorkspace).not.toHaveBeenCalled()
    })
  })

  // ──────────────────────────────────────────────────────────────────────────
  describe('lib result mapping', () => {
    beforeEach(() => {
      setStaffOk()
    })

    it('404 not_found when unarchiveWorkspace returns not_found', async () => {
      vi.mocked(unarchiveWorkspace).mockResolvedValue({ status: 'not_found' })

      const res = await unarchivePOST(
        makeRequest(`/api/clients/${WORKSPACE_ID}/unarchive`),
        PARAMS,
      )

      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ error: 'not_found' })
    })

    it('409 not_archived when unarchiveWorkspace returns not_archived', async () => {
      vi.mocked(unarchiveWorkspace).mockResolvedValue({
        status: 'not_archived',
      })

      const res = await unarchivePOST(
        makeRequest(`/api/clients/${WORKSPACE_ID}/unarchive`),
        PARAMS,
      )

      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({ error: 'not_archived' })
    })

    // Fix #23 from review: unarchive happy-path body mirrors archive
    // ({ workspaceId, unarchivedAt }) — previously was missing the timestamp.
    it('200 happy path returns { workspaceId, unarchivedAt } (fix #23 — mirror body shape)', async () => {
      vi.mocked(unarchiveWorkspace).mockResolvedValue({
        status: 'ok',
        workspaceId: WORKSPACE_ID,
        unarchivedAt: UNARCHIVED_AT,
      })

      const res = await unarchivePOST(
        makeRequest(`/api/clients/${WORKSPACE_ID}/unarchive`),
        PARAMS,
      )

      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body).toEqual({
        workspaceId: WORKSPACE_ID,
        unarchivedAt: UNARCHIVED_AT,
      })
      // Explicit assertion that the timestamp is present (fix #23): the
      // earlier broken shape omitted it entirely.
      expect(body.unarchivedAt).toBe(UNARCHIVED_AT)

      expect(unarchiveWorkspace).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          workspaceId: WORKSPACE_ID,
          actorUserId: STAFF_USER_ID,
        }),
      )
    })
  })
})
