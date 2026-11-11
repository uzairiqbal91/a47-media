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

  // ENG-1985 — a save from a tab that loaded an older copy must not overwrite a newer save.
  describe('PATCH with expectedUpdatedAt', () => {
    const SEEN = '2026-11-09T07:00:00.123456+00:00'
    const row = {
      id: PROJECT_ID,
      name: 'Canvas',
      template_id: null,
      graph_state: DEFAULT_GRAPH_STATE,
      created_at: '2026-11-01T00:00:00Z',
      updated_at: '2026-11-09T07:01:00.000001+00:00',
    }

    /** update().eq()…select().maybeSingle(), then (on a miss) select().eq().eq().maybeSingle(). */
    function stubDb(updated: unknown, current: unknown) {
      const updateEq = vi.fn()
      const updateChain = {
        eq: updateEq,
        select: vi.fn(() => ({ maybeSingle: vi.fn(async () => ({ data: updated, error: null })) })),
      }
      updateEq.mockReturnValue(updateChain)
      const update = vi.fn(() => updateChain)
      const selectChain = { eq: vi.fn(), maybeSingle: vi.fn(async () => ({ data: current, error: null })) }
      selectChain.eq.mockReturnValue(selectChain)
      mocks.from.mockReturnValue({ update, select: vi.fn(() => selectChain) })
      return { update, updateEq }
    }

    it('only updates the row the tab last saw', async () => {
      mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
      const { update, updateEq } = stubDb(row, null)
      const res = await PATCH(patchReq({ graphState: DEFAULT_GRAPH_STATE, expectedUpdatedAt: SEEN }), {
        params: Promise.resolve({ id: PROJECT_ID }),
      })
      expect(res.status).toBe(200)
      expect(updateEq).toHaveBeenCalledWith('id', PROJECT_ID)
      expect(updateEq).toHaveBeenCalledWith('publisher_id', 'pub-1')
      expect(updateEq).toHaveBeenCalledWith('updated_at', SEEN)
      expect(update).toHaveBeenCalledWith({ graph_state: DEFAULT_GRAPH_STATE })
      expect((await res.json()).project.updatedAt).toBe(row.updated_at)
    })

    it('answers 409 when another tab saved since', async () => {
      mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
      stubDb(null, { updated_at: row.updated_at })
      const res = await PATCH(patchReq({ name: 'Old tab', expectedUpdatedAt: SEEN }), {
        params: Promise.resolve({ id: PROJECT_ID }),
      })
      expect(res.status).toBe(409)
      expect(await res.json()).toMatchObject({ code: 'project_changed', updatedAt: row.updated_at })
    })

    it('still answers 404 when the project is gone', async () => {
      mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
      stubDb(null, null)
      const res = await PATCH(patchReq({ name: 'Gone', expectedUpdatedAt: SEEN }), {
        params: Promise.resolve({ id: PROJECT_ID }),
      })
      expect(res.status).toBe(404)
    })

    it('answers 400 when expectedUpdatedAt is not a timestamp', async () => {
      mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
      const res = await PATCH(patchReq({ name: 'Canvas', expectedUpdatedAt: 'nope' }), {
        params: Promise.resolve({ id: PROJECT_ID }),
      })
      expect(res.status).toBe(400)
      expect(mocks.from).not.toHaveBeenCalled()
    })

    it('without it, saves as before (no updated_at filter)', async () => {
      mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
      const { updateEq } = stubDb(row, null)
      const res = await PATCH(patchReq({ name: 'Canvas' }), { params: Promise.resolve({ id: PROJECT_ID }) })
      expect(res.status).toBe(200)
      expect(updateEq).not.toHaveBeenCalledWith('updated_at', expect.anything())
    })

    it('still stores durable pointers, never a signed link (ENG-691)', async () => {
      const previousSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
      process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
      try {
        mocks.getUser.mockResolvedValue({ data: { user: { id: 'pub-1' } } })
        const { update } = stubDb(row, null)
        const signed = 'https://proj.supabase.co/storage/v1/object/sign/ai_videos/user-1/out.mp4?token=fresh'
        const graphState = {
          ...DEFAULT_GRAPH_STATE,
          nodes: DEFAULT_GRAPH_STATE.nodes.map(node =>
            node.id === 'videoGen-1'
              ? { ...node, data: { ...node.data, previewUrl: signed, status: 'exploded' } }
              : node,
          ),
        }
        const res = await PATCH(patchReq({ graphState, expectedUpdatedAt: SEEN }), {
          params: Promise.resolve({ id: PROJECT_ID }),
        })
        expect(res.status).toBe(200)
        const written = JSON.stringify((update.mock.calls as unknown[][])[0]?.[0])
        expect(written).toContain('/object/public/ai_videos/user-1/out.mp4')
        expect(written).not.toContain('token=')
      } finally {
        if (previousSupabaseUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
        else process.env.NEXT_PUBLIC_SUPABASE_URL = previousSupabaseUrl
      }
    })
  })
})
