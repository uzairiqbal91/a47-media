import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { createServiceClient } from '@/lib/supabase/server'
import { GET } from '@/app/api/v1/workspaces/[id]/content/route'
import {
  VALID_TOKEN,
  WORKSPACE_ID,
  bearerHeaders,
  makeChain,
  makeRequest,
  type Resolved,
} from '../../test-helpers'

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))

function setTables(routes: { workspace: Resolved; content: Resolved }) {
  const workspace = makeChain(routes.workspace)
  const content = makeChain(routes.content)
  vi.mocked(createServiceClient).mockImplementation(async () => ({
    from: vi.fn((table: string) => {
      if (table === 'client_workspaces') return workspace
      if (table === 'content_outputs') return content
      throw new Error(`unexpected table ${table}`)
    }),
  }) as never)
  return { workspace, content }
}

const PARAMS = (id: string) => ({ params: Promise.resolve({ id }) })
const OUTPUT_ID = '44444444-4444-4444-8444-444444444444'

beforeEach(() => {
  vi.clearAllMocks()
  process.env.MASTER_LENS_EXPORT_TOKEN = VALID_TOKEN
})

afterEach(() => {
  delete process.env.MASTER_LENS_EXPORT_TOKEN
})

describe('GET /api/v1/workspaces/:id/content', () => {
  it('returns 401 when Bearer is missing', async () => {
    const res = await GET(makeRequest(), PARAMS(WORKSPACE_ID))
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
  })

  it('returns current content_outputs including published and Infographic spec_name', async () => {
    setTables({
      workspace: {
        data: {
          id: WORKSPACE_ID,
          name: 'Acme',
          slug: 'acme',
          onboarding_status: 'onboarded',
        },
        error: null,
      },
      content: {
        data: [
          {
            id: OUTPUT_ID,
            review_status: 'published',
            created_at: '2026-09-20T12:00:00Z',
            runs: {
              format_specs: { spec_name: 'Infographic' },
              news: { title: 'Daily brief' },
            },
          },
        ],
        error: null,
      },
    })

    const res = await GET(makeRequest(bearerHeaders()), PARAMS(WORKSPACE_ID))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      items: [
        {
          id: OUTPUT_ID,
          review_status: 'published',
          spec_name: 'Infographic',
          created_at: '2026-09-20T12:00:00Z',
          title: 'Daily brief',
        },
      ],
    })
  })

  it('returns the same 404 body when the workspace is missing', async () => {
    setTables({
      workspace: { data: null, error: null },
      content: { data: [], error: null },
    })

    const res = await GET(makeRequest(bearerHeaders()), PARAMS(WORKSPACE_ID))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
  })
})
