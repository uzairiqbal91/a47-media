/**
 * Route-boundary tests for `GET /api/clients/[workspaceId]/master-lens.md`.
 *
 * Cookie-authed (staff-session) sibling of the bearer-authed v1 route at
 * `/api/v1/clients/[workspaceId]/master-lens.md`. Covers:
 *   - Cookie auth + staff gate (createStaffWorkspaceSession discriminated result)
 *   - 404 body shape `{ error: 'not_found' }` (Fix #22 — was `no_definitive_lens`)
 *   - Filename built from `session.workspace.{slug,name}` via
 *     `buildMasterLensFilename` (Fixes #7 + #14)
 *   - Happy-path response (markdown body, Content-Type, version headers,
 *     RFC 5987-encoded Content-Disposition)
 *
 * Mocked:
 *   - `@/lib/supabase/server` → createClient, createServiceClient
 *   - `@/lib/workspace/staff-workspace-client` → createStaffWorkspaceSession
 *     (staffSessionErrorResponse stays real — pure mapping function)
 *
 * Real (not mocked):
 *   - `@/lib/clients/master-lens-filename` → buildMasterLensFilename
 *     (pure function — asserting against it locks Fix #14 in place)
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
  return {
    ...actual,
    createStaffWorkspaceSession: vi.fn(),
  }
})

import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceSession } from '@/lib/workspace/staff-workspace-client'
import { buildMasterLensFilename } from '@/lib/clients/master-lens-filename'
import { GET } from '@/app/api/clients/[workspaceId]/master-lens.md/route'

// ─── Constants ──────────────────────────────────────────────────────────────
const STAFF_USER_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const WORKSPACE_ID = '11111111-1111-1111-1111-111111111111'

// ─── Supabase chainable mock for the lens_versions read ─────────────────────
type Resolved = { data: unknown; error: unknown }

function makeChain(resolved: Resolved): Record<string, unknown> & {
  __resolved: Resolved
} {
  const chain: Record<string, unknown> & { __resolved: Resolved } = {
    __resolved: resolved,
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    is: vi.fn(() => chain),
    order: vi.fn(() => chain),
    limit: vi.fn(() => chain),
    maybeSingle: vi.fn(async () => chain.__resolved),
  }
  return chain
}

// ─── Helpers ────────────────────────────────────────────────────────────────
const getUser = vi.fn()

function makeRequest(): NextRequest {
  return {
    headers: {
      get() {
        return null
      },
    },
  } as unknown as NextRequest
}

const PARAMS = (workspaceId: string = WORKSPACE_ID) => ({
  params: Promise.resolve({ workspaceId }),
})

/**
 * Set the staff-session mock to OK with an embedded chainable Supabase
 * service client whose `from('lens_versions')` returns `lensResolved`.
 */
function setStaffSessionOk(opts: {
  workspace?: { id?: string; name?: string; slug?: string }
  lens: Resolved
}) {
  const ws = {
    id: opts.workspace?.id ?? WORKSPACE_ID,
    name: opts.workspace?.name ?? 'Acme',
    slug: opts.workspace?.slug ?? 'acme',
  }
  vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
    ok: true,
    workspace: ws as never,
    client: {
      from: vi.fn((table: string) => {
        if (table === 'lens_versions') return makeChain(opts.lens)
        throw new Error(`unexpected table ${table}`)
      }),
    } as never,
    workspaceId: ws.id,
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(createClient).mockImplementation(
    async () => ({ auth: { getUser } }) as never,
  )
  getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('GET /api/clients/[workspaceId]/master-lens.md', () => {
  describe('auth + staff gate', () => {
    it('401 when not authenticated', async () => {
      getUser.mockResolvedValue({ data: { user: null } })

      const res = await GET(makeRequest(), PARAMS())

      expect(res.status).toBe(401)
      expect(await res.json()).toEqual({ error: 'Unauthorized' })
      expect(createStaffWorkspaceSession).not.toHaveBeenCalled()
    })

    it('403 when caller is not staff (via staffSessionErrorResponse)', async () => {
      vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
        ok: false,
        reason: 'not_staff',
      })

      const res = await GET(makeRequest(), PARAMS())

      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({
        error: 'Workspace not found or staff access denied',
      })
    })

    it('403 when workspace is missing/archived (same envelope as not_staff)', async () => {
      vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
        ok: false,
        reason: 'workspace_not_found',
      })

      const res = await GET(makeRequest(), PARAMS())

      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({
        error: 'Workspace not found or staff access denied',
      })
    })
  })

  // ──────────────────────────────────────────────────────────────────────────
  describe('lookup branches', () => {
    it('404 with `{ error: "not_found" }` when no Definitive lens row exists (fix #22)', async () => {
      // Fix #22: the 404 body intentionally says `not_found`, NOT
      // `no_definitive_lens`. A regression that reverts this rename fails here.
      setStaffSessionOk({ lens: { data: null, error: null } })

      const res = await GET(makeRequest(), PARAMS())

      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ error: 'not_found' })
    })

    it('500 when the lens lookup errors', async () => {
      setStaffSessionOk({
        lens: {
          data: null,
          error: { message: 'connection terminated', code: '08006' },
        },
      })

      const res = await GET(makeRequest(), PARAMS())

      expect(res.status).toBe(500)
      expect(await res.json()).toEqual({ error: 'server_error' })
    })

    it('500 when the Definitive row exists but `master_lens_md` payload is missing', async () => {
      setStaffSessionOk({
        lens: {
          data: {
            version_number: 4,
            created_at: '2026-05-10T12:00:00Z',
            // json_payload is present but does not contain master_lens_md
            json_payload: { something_else: 'foo' },
            lens_id: 'lens-1',
            lenses: { client_workspace_id: WORKSPACE_ID, archived_at: null },
          },
          error: null,
        },
      })

      const res = await GET(makeRequest(), PARAMS())

      expect(res.status).toBe(500)
      expect(await res.json()).toEqual({ error: 'server_error' })
    })
  })

  // ──────────────────────────────────────────────────────────────────────────
  describe('happy path', () => {
    it('200 returns markdown body + Content-Type + Content-Disposition using session.workspace slug/name (fixes #7 + #14)', async () => {
      // Fix #7: the route reads `session.workspace.slug` and
      // `session.workspace.name` directly (no inline cast). Fix #14: the
      // filename is built by `buildMasterLensFilename`, the shared helper.
      // Asserting Content-Disposition against the real helper's output locks
      // both fixes in place.
      const MD = '# Acme Daily\n## Brand Voice & Personality\nOperator-grade.'
      setStaffSessionOk({
        workspace: { id: WORKSPACE_ID, name: 'Acme', slug: 'acme' },
        lens: {
          data: {
            version_number: 7,
            created_at: '2026-05-10T12:34:56Z',
            json_payload: { master_lens_md: MD },
            lens_id: 'lens-1',
            lenses: { client_workspace_id: WORKSPACE_ID, archived_at: null },
          },
          error: null,
        },
      })

      const res = await GET(makeRequest(), PARAMS())

      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe(
        'text/markdown; charset=utf-8',
      )
      expect(await res.text()).toBe(MD)

      // Filename must equal what the real helper produces for this workspace
      // + version — no drift, no hardcoded string.
      const expectedFilename = buildMasterLensFilename(
        { id: WORKSPACE_ID, slug: 'acme', name: 'Acme' },
        7,
      )
      expect(expectedFilename).toBe('acme-master-lens-v7.md')
      const disposition = res.headers.get('content-disposition') ?? ''
      expect(disposition).toContain(`filename="${expectedFilename}"`)
      expect(disposition).toContain(
        `filename*=UTF-8''${encodeURIComponent(expectedFilename)}`,
      )
    })

    it('200 exposes X-Lens-Version, X-Lens-Updated, Last-Modified-style cache headers', async () => {
      setStaffSessionOk({
        workspace: { id: WORKSPACE_ID, name: 'Beta Publication', slug: 'beta' },
        lens: {
          data: {
            version_number: 12,
            created_at: '2026-05-10T12:34:56Z',
            json_payload: { master_lens_md: '# Beta' },
            lens_id: 'lens-2',
            lenses: { client_workspace_id: WORKSPACE_ID, archived_at: null },
          },
          error: null,
        },
      })

      const res = await GET(makeRequest(), PARAMS())

      expect(res.status).toBe(200)
      expect(res.headers.get('x-lens-version')).toBe('12')
      expect(res.headers.get('x-lens-updated')).toBe('2026-05-10T12:34:56.000Z')
      expect(res.headers.get('cache-control')).toBe('private, no-cache')
    })

    it('200 falls back to the name-derived slug when workspace.slug is empty (fix #7 — both fields read live)', async () => {
      // Reinforces fix #7: the route reads both `slug` and `name` from
      // `session.workspace`, so an empty slug still produces a usable
      // filename via the helper's name-fallback path.
      setStaffSessionOk({
        workspace: { id: WORKSPACE_ID, name: 'Brand New Client', slug: '' },
        lens: {
          data: {
            version_number: 1,
            created_at: '2026-05-10T12:34:56Z',
            json_payload: { master_lens_md: '# v1' },
            lens_id: 'lens-3',
            lenses: { client_workspace_id: WORKSPACE_ID, archived_at: null },
          },
          error: null,
        },
      })

      const res = await GET(makeRequest(), PARAMS())

      expect(res.status).toBe(200)
      const expectedFilename = buildMasterLensFilename(
        { id: WORKSPACE_ID, slug: '', name: 'Brand New Client' },
        1,
      )
      expect(expectedFilename).toBe('brand-new-client-master-lens-v1.md')
      expect(res.headers.get('content-disposition') ?? '').toContain(
        `filename="${expectedFilename}"`,
      )
    })
  })
})
