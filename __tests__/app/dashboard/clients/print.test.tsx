/**
 * Tests for the per-version print routes under
 * `/dashboard/clients/[workspaceId]/{sample|qa|master}-lens/print` (U12).
 *
 * Server Component testing is awkward — most of the heavy lifting
 * (`fetchLensForPrint` + staff gating) is unit-tested by the helpers it
 * composes (`lens-persistence`, the staff SQL helper, `is_staff` route
 * tests). Here we assert the gates each page owns:
 *
 *   1. No authenticated user → redirect to `/auth/login`
 *   2. Authenticated but not staff → redirect to `/dashboard`
 *   3. Workspace missing or archived → `notFound()` (Next throws NEXT_NOT_FOUND)
 *
 * The "lens missing", "version garbage", and "renders for staff" branches
 * are left as `it.todo` because they'd require standing up a richer
 * service-client query mock (multiple `.from` builders chained for
 * publishers/workspace/lenses/lens_versions). The presentational layer is
 * covered by `PrintableLensView.test.tsx`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}))

vi.mock('@/lib/clients/fetch-lens-for-print', () => ({
  fetchLensForPrint: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  redirect: vi.fn((path: string) => {
    throw new Error(`__REDIRECT__:${path}`)
  }),
  notFound: vi.fn(() => {
    throw new Error('__NOT_FOUND__')
  }),
}))

// Avoid pulling the real client component into the JSDOM tree — we only
// care about the gate / fetch behavior, not the rendered markup.
vi.mock('@/components/clients/PrintableLensView', () => ({
  PrintableLensView: () => null,
}))

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { fetchLensForPrint } from '@/lib/clients/fetch-lens-for-print'
import { redirect, notFound } from 'next/navigation'

import SampleLensPrintPage from '@/app/dashboard/clients/[workspaceId]/sample-lens/print/page'
import QaLensPrintPage from '@/app/dashboard/clients/[workspaceId]/qa-lens/print/page'
import MasterLensPrintPage from '@/app/dashboard/clients/[workspaceId]/master-lens/print/page'

const getUser = vi.fn()
const publishersSingle = vi.fn()
const workspaceSingle = vi.fn()

// Auth client — `from('publishers').select('is_staff').eq('id', uid).single()`.
const authFromBuilder = {
  select: () => authFromBuilder,
  eq: () => authFromBuilder,
  single: () => publishersSingle(),
}
const supabaseAuthClient = {
  auth: { getUser },
  from: () => authFromBuilder,
}

// Service client — `from('client_workspaces').select(...).eq(...).is(...).single()`.
const workspaceFromBuilder = {
  select: () => workspaceFromBuilder,
  eq: vi.fn(() => workspaceFromBuilder),
  is: () => workspaceFromBuilder,
  single: () => workspaceSingle(),
}
const serviceClient = {
  from: () => workspaceFromBuilder,
}

const PARAMS = {
  params: Promise.resolve({ workspaceId: 'workspace-1' }),
  searchParams: Promise.resolve({}),
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(createClient).mockResolvedValue(supabaseAuthClient as never)
  vi.mocked(createServiceClient).mockResolvedValue(serviceClient as never)
  vi.mocked(fetchLensForPrint).mockResolvedValue(null)
})

// Run the same three gates against each of the three pages — they share
// the staff-gate + workspace-lookup boilerplate (the only difference is the
// `lensType` arg passed to `fetchLensForPrint`).
const PAGES = [
  {
    name: 'sample-lens/print',
    Page: SampleLensPrintPage,
    expectedLensType: 'sample',
  },
  {
    name: 'qa-lens/print',
    Page: QaLensPrintPage,
    expectedLensType: 'qa',
  },
  {
    name: 'master-lens/print',
    Page: MasterLensPrintPage,
    expectedLensType: 'master',
  },
] as const

for (const { name, Page, expectedLensType } of PAGES) {
  describe(`/dashboard/clients/[workspaceId]/${name}`, () => {
    it('source-filters preview workspaces before loading printable lens content', async () => {
      getUser.mockResolvedValue({ data: { user: { id: 'staff-user' } } })
      publishersSingle.mockResolvedValue({ data: { is_staff: true }, error: null })
      workspaceSingle.mockResolvedValue({ data: null, error: null })
      await expect(Page(PARAMS)).rejects.toThrow('__NOT_FOUND__')
      expect(workspaceFromBuilder.eq).toHaveBeenCalledWith('workspace_kind', 'standard')
      expect(fetchLensForPrint).not.toHaveBeenCalled()
    })
    it('redirects to /auth/login when there is no authenticated user', async () => {
      getUser.mockResolvedValue({ data: { user: null } })

      await expect(Page(PARAMS)).rejects.toThrow('__REDIRECT__:/auth/login')
      expect(redirect).toHaveBeenCalledWith('/auth/login')
      expect(fetchLensForPrint).not.toHaveBeenCalled()
    })

    it('redirects to /dashboard when the user is authenticated but not staff', async () => {
      getUser.mockResolvedValue({
        data: { user: { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' } },
      })
      publishersSingle.mockResolvedValue({
        data: { is_staff: false },
        error: null,
      })

      await expect(Page(PARAMS)).rejects.toThrow('__REDIRECT__:/dashboard')
      expect(redirect).toHaveBeenCalledWith('/dashboard')
      expect(fetchLensForPrint).not.toHaveBeenCalled()
    })

    it('redirects to /dashboard when the publisher row is missing entirely', async () => {
      getUser.mockResolvedValue({
        data: { user: { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' } },
      })
      publishersSingle.mockResolvedValue({ data: null, error: null })

      await expect(Page(PARAMS)).rejects.toThrow('__REDIRECT__:/dashboard')
      expect(redirect).toHaveBeenCalledWith('/dashboard')
      expect(fetchLensForPrint).not.toHaveBeenCalled()
    })

    it('calls notFound() when the workspace row does not exist (or is archived)', async () => {
      getUser.mockResolvedValue({
        data: { user: { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' } },
      })
      publishersSingle.mockResolvedValue({
        data: { is_staff: true },
        error: null,
      })
      workspaceSingle.mockResolvedValue({ data: null, error: null })

      await expect(Page(PARAMS)).rejects.toThrow('__NOT_FOUND__')
      expect(notFound).toHaveBeenCalled()
      expect(fetchLensForPrint).not.toHaveBeenCalled()
    })

    it(`calls notFound() when fetchLensForPrint returns null (passes lensType="${expectedLensType}")`, async () => {
      getUser.mockResolvedValue({
        data: { user: { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' } },
      })
      publishersSingle.mockResolvedValue({
        data: { is_staff: true },
        error: null,
      })
      workspaceSingle.mockResolvedValue({
        data: { id: 'workspace-1', name: 'Acme News' },
        error: null,
      })
      vi.mocked(fetchLensForPrint).mockResolvedValue(null)

      await expect(Page(PARAMS)).rejects.toThrow('__NOT_FOUND__')
      expect(notFound).toHaveBeenCalled()
      expect(fetchLensForPrint).toHaveBeenCalledOnce()
      expect(vi.mocked(fetchLensForPrint).mock.calls[0]?.[1]).toMatchObject({
        workspaceId: 'workspace-1',
        lensType: expectedLensType,
      })
    })

    it.todo('renders <PrintableLensView> for staff with a found lens version')
    it.todo('passes autoPrint=true when ?print=1 is in the URL')
    it.todo('passes the parsed version_number through to fetchLensForPrint')
  })
}
