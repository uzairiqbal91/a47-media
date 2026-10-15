import { beforeEach, describe, expect, it, vi } from 'vitest'

// ENG-925: the external (review-only) gate is tested in __tests__/security/external-review-only.test.ts.
// Here the caller is a regular creator, so the gate lets them through without touching the stubs.
vi.mock('@/lib/workspace/mc-capability-gates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/workspace/mc-capability-gates')>()),
  forbidIfExternal: vi.fn(async () => null),
  forbidExternalUser: vi.fn(async () => null),
}))
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => {
  const query: Record<string, ReturnType<typeof vi.fn>> = {}
  query.select = vi.fn(() => query)
  query.eq = vi.fn(() => query)
  query.order = vi.fn(async () => ({ data: [], error: null }))
  query.insert = vi.fn(() => query)
  query.single = vi.fn(async () => ({ data: null, error: null }))
  return {
    getUser: vi.fn(),
    from: vi.fn(() => query),
    query,
  }
})

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mocks.getUser },
    from: mocks.from,
  })),
}))

import { GET, POST } from './route'
import { DEFAULT_GRAPH_STATE } from '@/lib/power-studio/graph-state'
import { UGC_AD_GRAPH_STATE, UGC_AD_TEMPLATE_ID } from '@/lib/power-studio/templates'
import { EXTEND_TEMPLATE_ID } from '@/lib/power-studio/extend-graph'

describe('/api/power-studio/projects', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.query.select.mockReturnValue(mocks.query)
    mocks.query.eq.mockReturnValue(mocks.query)
    mocks.query.order.mockResolvedValue({ data: [], error: null })
    mocks.query.insert.mockReturnValue(mocks.query)
    mocks.query.single.mockResolvedValue({ data: null, error: null })
    mocks.from.mockReturnValue(mocks.query)
  })

  it('GET returns 401 when unauthenticated', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } })
    const res = await GET()
    expect(res.status).toBe(401)
    expect(mocks.from).not.toHaveBeenCalled()
  })

  it('GET lists only via publisher_id scope', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
    mocks.query.order.mockResolvedValue({
      data: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          name: 'Demo',
          template_id: null,
          graph_state: {
            version: 1,
            nodes: [
              {
                id: 'imageGen-1',
                type: 'power',
                position: { x: 0, y: 0 },
                data: {
                  kind: 'imageGen',
                  previewUrl: 'https://cdn/demo.png',
                  outputVersions: [{ generationId: 'g1', url: 'https://cdn/demo.png' }],
                },
              },
            ],
            edges: [],
          },
          created_at: '2026-09-26T00:00:00Z',
          updated_at: '2026-09-26T01:00:00Z',
        },
      ],
      error: null,
    })

    const res = await GET()
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(mocks.from).toHaveBeenCalledWith('power_studio_projects')
    expect(mocks.query.eq).toHaveBeenCalledWith('publisher_id', 'pub-1')
    expect(mocks.query.select).toHaveBeenCalledWith(
      'id, name, template_id, graph_state, created_at, updated_at',
    )
    expect(body.projects).toEqual([
      {
        id: '11111111-1111-4111-8111-111111111111',
        name: 'Demo',
        templateId: null,
        createdAt: '2026-09-26T00:00:00Z',
        updatedAt: '2026-09-26T01:00:00Z',
        preview: {
          nodes: [
            {
              id: 'imageGen-1',
              kind: 'imageGen',
              label: 'Cube',
              text: '',
              x: 0,
              y: 0,
              previewUrl: 'https://cdn/demo.png',
              previewKind: 'image',
            },
          ],
          edges: [],
          cubeCount: 1,
        },
        coverUrls: ['https://cdn/demo.png'],
      },
    ])
  })

  it('POST returns 401 when unauthenticated', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } })
    const res = await POST(
      new NextRequest('http://localhost/api/power-studio/projects', {
        method: 'POST',
        body: JSON.stringify({ name: 'x' }),
      }),
    )
    expect(res.status).toBe(401)
  })

  it('POST creates a project scoped to the caller', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
    // count query: select + eq then resolves with count via head — our mock chain returns query;
    // the route awaits `{ count }` from the chained call. Make the last eq resolve with count.
    mocks.query.eq.mockImplementation(() => {
      const thenable = Object.assign(mocks.query, {
        then: undefined as unknown,
      })
      return thenable
    })
    // First from() usage is count — make the chain thenable for count
    let call = 0
    mocks.from.mockImplementation(() => {
      call += 1
      if (call === 1) {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(async () => ({ count: 0, error: null })),
          })),
        }
      }
      return {
        insert: vi.fn(() => ({
          select: vi.fn(() => ({
            single: vi.fn(async () => ({
              data: {
                id: '22222222-2222-4222-8222-222222222222',
                name: 'Untitled project',
                template_id: null,
                graph_state: DEFAULT_GRAPH_STATE,
                created_at: '2026-09-26T00:00:00Z',
                updated_at: '2026-09-26T00:00:00Z',
              },
              error: null,
            })),
          })),
        })),
      }
    })

    const res = await POST(
      new NextRequest('http://localhost/api/power-studio/projects', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      }),
    )
    const body = await res.json()

    expect(res.status).toBe(201)
    expect(body.project.id).toBe('22222222-2222-4222-8222-222222222222')
    expect(body.project.name).toBe('Untitled project')
    expect(body.project.graphState.version).toBe(1)
  })

  it('POST seeds ugc_ad template graph when templateId is set', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
    let inserted: Record<string, unknown> | null = null
    let call = 0
    mocks.from.mockImplementation(() => {
      call += 1
      if (call === 1) {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(async () => ({ count: 0, error: null })),
          })),
        }
      }
      return {
        insert: vi.fn((row: Record<string, unknown>) => {
          inserted = row
          return {
            select: vi.fn(() => ({
              single: vi.fn(async () => ({
                data: {
                  id: '33333333-3333-4333-8333-333333333333',
                  name: row.name,
                  template_id: row.template_id,
                  graph_state: row.graph_state,
                  created_at: '2026-09-26T00:00:00Z',
                  updated_at: '2026-09-26T00:00:00Z',
                },
                error: null,
              })),
            })),
          }
        }),
      }
    })

    const res = await POST(
      new NextRequest('http://localhost/api/power-studio/projects', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ templateId: UGC_AD_TEMPLATE_ID }),
      }),
    )
    const body = await res.json()

    expect(res.status).toBe(201)
    expect(body.project.name).toBe('UGC Ad')
    expect(body.project.templateId).toBe(UGC_AD_TEMPLATE_ID)
    expect(body.project.graphState.nodes).toHaveLength(UGC_AD_GRAPH_STATE.nodes.length)
    expect(inserted).toMatchObject({
      publisher_id: 'pub-1',
      template_id: UGC_AD_TEMPLATE_ID,
      name: 'UGC Ad',
    })
  })

  it('POST seeds the extend board when templateId is extend', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
    let inserted: Record<string, unknown> | null = null
    let call = 0
    mocks.from.mockImplementation(() => {
      call += 1
      if (call === 1) {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(async () => ({ count: 0, error: null })),
          })),
        }
      }
      return {
        insert: vi.fn((row: Record<string, unknown>) => {
          inserted = row
          return {
            select: vi.fn(() => ({
              single: vi.fn(async () => ({
                data: {
                  id: '44444444-4444-4444-8444-444444444444',
                  name: row.name,
                  template_id: row.template_id,
                  graph_state: row.graph_state,
                  created_at: '2026-09-26T00:00:00Z',
                  updated_at: '2026-09-26T00:00:00Z',
                },
                error: null,
              })),
            })),
          }
        }),
      }
    })

    const res = await POST(
      new NextRequest('http://localhost/api/power-studio/projects', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ templateId: EXTEND_TEMPLATE_ID }),
      }),
    )
    const body = await res.json()

    expect(res.status).toBe(201)
    expect(body.project.name).toBe('Extend +5')
    expect(body.project.templateId).toBe('extend')
    expect(body.project.graphState.nodes.map((node: { id: string }) => node.id)).toEqual([
      'prompt-1',
      'upload-1',
      'video-1',
    ])
    expect(inserted).toMatchObject({
      publisher_id: 'pub-1',
      template_id: 'extend',
      name: 'Extend +5',
    })
  })

  it('POST rejects unknown templateId', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
    const res = await POST(
      new NextRequest('http://localhost/api/power-studio/projects', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ templateId: 'not-a-real-template' }),
      }),
    )
    expect(res.status).toBe(400)
    expect(mocks.from).not.toHaveBeenCalled()
  })
})
