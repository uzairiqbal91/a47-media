import { beforeEach, describe, expect, it, vi } from 'vitest'

// ENG-925: the external (review-only) gate is tested in __tests__/security/external-review-only.test.ts.
// Here the caller is a regular creator, so the gate lets them through without touching the stubs.
vi.mock('@/lib/workspace/mc-capability-gates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/workspace/mc-capability-gates')>()),
  forbidIfExternal: vi.fn(async () => null),
  forbidExternalUser: vi.fn(async () => null),
}))
import { NextRequest } from 'next/server'
import { DEFAULT_GRAPH_STATE, GRAPH_STATE_MAX_BYTES } from '@/lib/power-studio/graph-state'

const PROJECT_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const OTHER_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  from: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: mocks.getUser },
    from: mocks.from,
  })),
}))

import { DELETE, GET, PATCH } from './route'

function getReq() {
  return new NextRequest(`http://localhost/api/power-studio/projects/${PROJECT_ID}`)
}

function patchReq(body: unknown) {
  return new NextRequest(`http://localhost/api/power-studio/projects/${PROJECT_ID}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('/api/power-studio/projects/[id]', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('GET returns 401 when unauthenticated', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } })
    const res = await GET(getReq(), { params: Promise.resolve({ id: PROJECT_ID }) })
    expect(res.status).toBe(401)
    expect(mocks.from).not.toHaveBeenCalled()
  })

  it('GET returns 400 for non-uuid ids', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
    const res = await GET(getReq(), { params: Promise.resolve({ id: 'not-a-uuid' }) })
    expect(res.status).toBe(400)
  })

  it('GET scopes by publisher_id and returns 404 when missing', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
    const eqId = vi.fn()
    const eqPub = vi.fn()
    const maybeSingle = vi.fn(async () => ({ data: null, error: null }))
    eqPub.mockReturnValue({ maybeSingle })
    eqId.mockReturnValue({ eq: eqPub })
    mocks.from.mockReturnValue({
      select: vi.fn(() => ({ eq: eqId })),
    })

    const res = await GET(getReq(), { params: Promise.resolve({ id: PROJECT_ID }) })
    expect(res.status).toBe(404)
    expect(eqId).toHaveBeenCalledWith('id', PROJECT_ID)
    expect(eqPub).toHaveBeenCalledWith('publisher_id', 'pub-1')
  })

  it('GET returns the owned project', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
    mocks.from.mockReturnValue({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          eq: vi.fn(() => ({
            maybeSingle: vi.fn(async () => ({
              data: {
                id: PROJECT_ID,
                name: 'Mine',
                template_id: null,
                graph_state: DEFAULT_GRAPH_STATE,
                created_at: '2026-09-26T00:00:00Z',
                updated_at: '2026-09-26T00:00:00Z',
              },
              error: null,
            })),
          })),
        })),
      })),
    })

    const res = await GET(getReq(), { params: Promise.resolve({ id: PROJECT_ID }) })
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.project.id).toBe(PROJECT_ID)
    expect(body.project.graphState.nodes).toHaveLength(3)
  })

  it('PATCH returns 401 when unauthenticated', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } })
    const res = await PATCH(patchReq({ name: 'x' }), { params: Promise.resolve({ id: PROJECT_ID }) })
    expect(res.status).toBe(401)
  })

  it('PATCH scopes update by publisher_id', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
    const eqId = vi.fn()
    const eqPub = vi.fn()
    const maybeSingle = vi.fn(async () => ({
      data: {
        id: PROJECT_ID,
        name: 'Renamed',
        template_id: null,
        graph_state: DEFAULT_GRAPH_STATE,
        created_at: '2026-09-26T00:00:00Z',
        updated_at: '2026-09-26T02:00:00Z',
      },
      error: null,
    }))
    eqPub.mockReturnValue({ select: vi.fn(() => ({ maybeSingle })) })
    eqId.mockReturnValue({ eq: eqPub })
    mocks.from.mockReturnValue({
      update: vi.fn(() => ({ eq: eqId })),
    })

    const res = await PATCH(patchReq({ name: 'Renamed' }), {
      params: Promise.resolve({ id: PROJECT_ID }),
    })
    expect(res.status).toBe(200)
    expect(eqId).toHaveBeenCalledWith('id', PROJECT_ID)
    expect(eqPub).toHaveBeenCalledWith('publisher_id', 'pub-1')
  })

  it('PATCH returns 404 when another publisher owns the row', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-2' } } })
    mocks.from.mockReturnValue({
      update: vi.fn(() => ({
        eq: vi.fn(() => ({
          eq: vi.fn(() => ({
            select: vi.fn(() => ({
              maybeSingle: vi.fn(async () => ({ data: null, error: null })),
            })),
          })),
        })),
      })),
    })

    const res = await PATCH(patchReq({ name: 'Hack' }), {
      params: Promise.resolve({ id: OTHER_ID }),
    })
    expect(res.status).toBe(404)
  })

  it('PATCH rejects oversized graph_state with 413', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
    const huge = {
      version: 1,
      nodes: [
        {
          id: 'prompt-1',
          type: 'prompt',
          position: { x: 0, y: 0 },
          data: {
            kind: 'prompt',
            label: 'Prompt',
            text: 'x'.repeat(GRAPH_STATE_MAX_BYTES),
            status: 'idle',
            previewUrl: null,
          },
        },
      ],
      edges: [],
    }

    const res = await PATCH(patchReq({ graphState: huge }), {
      params: Promise.resolve({ id: PROJECT_ID }),
    })
    expect(res.status).toBe(413)
    expect(mocks.from).not.toHaveBeenCalled()
  })

  it('DELETE scopes by publisher_id', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
    const eqId = vi.fn()
    const eqPub = vi.fn()
    const maybeSingle = vi.fn(async () => ({ data: { id: PROJECT_ID }, error: null }))
    eqPub.mockReturnValue({ select: vi.fn(() => ({ maybeSingle })) })
    eqId.mockReturnValue({ eq: eqPub })
    mocks.from.mockReturnValue({
      delete: vi.fn(() => ({ eq: eqId })),
    })

    const res = await DELETE(getReq(), { params: Promise.resolve({ id: PROJECT_ID }) })
    expect(res.status).toBe(200)
    expect(eqId).toHaveBeenCalledWith('id', PROJECT_ID)
    expect(eqPub).toHaveBeenCalledWith('publisher_id', 'pub-1')
  })

  it('DELETE returns 404 when missing', async () => {
    mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-2' } } })
    mocks.from.mockReturnValue({
      delete: vi.fn(() => ({
        eq: vi.fn(() => ({
          eq: vi.fn(() => ({
            select: vi.fn(() => ({
              maybeSingle: vi.fn(async () => ({ data: null, error: null })),
            })),
          })),
        })),
      })),
    })

    const res = await DELETE(getReq(), { params: Promise.resolve({ id: OTHER_ID }) })
    expect(res.status).toBe(404)
  })
})
