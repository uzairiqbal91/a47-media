/**
 * U7 (#382) — route-level auth/gate tests for POST reorder (review-gated, full-permutation only).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

let currentUser: { id: string } | null = { id: 'human-1' }
let requestBody: unknown = {}
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: currentUser } }) } }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})

import { POST } from './route'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const WS = 'ws-1'
const CO = 'co-1'

function makeClient(co: Record<string, unknown> | null) {
  const updates: Array<Record<string, unknown>> = []
  const b: Record<string, unknown> = {}
  b.from = () => b
  b.select = () => b
  b.eq = () => b
  b.maybeSingle = async () => ({ data: co, error: null })
  b.update = (vals: Record<string, unknown>) => { updates.push(vals); return b }
  b.then = (res: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(res)
  return { client: b as never, updates }
}

function co(reviewStatus = 'pending_review', n = 3) {
  const sections = Array.from({ length: n }, (_, i) => ({ title: `S${i}`, duration: 5, narration: '', image_prompt: `p${i}` }))
  return { id: CO, review_status: reviewStatus, runs: { id: 'run-1', storyboard: { sections } } }
}

function authorize(client: never) {
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client, actorUserId: 'human-1', workspaceId: WS } as never)
}

const req = () => ({ json: async () => requestBody }) as never
const ctx = { params: Promise.resolve({ workspaceId: WS, id: CO }) }

beforeEach(() => {
  vi.clearAllMocks()
  currentUser = { id: 'human-1' }
  requestBody = { order: [2, 0, 1] }
})

describe('POST reorder', () => {
  it('401 when unauthenticated', async () => {
    currentUser = null
    expect((await POST(req(), ctx)).status).toBe(401)
  })

  it('403 when not authorized', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' } as never)
    expect((await POST(req(), ctx)).status).toBe(403)
  })

  it('400 when order is not an array', async () => {
    requestBody = { order: 'nope' }
    const { client } = makeClient(co())
    authorize(client)
    expect((await POST(req(), ctx)).status).toBe(400)
  })

  it('409 when already approved (order locked)', async () => {
    const { client } = makeClient(co('approved'))
    authorize(client)
    expect((await POST(req(), ctx)).status).toBe(409)
  })

  it('400 when the order is not a full permutation (subset)', async () => {
    requestBody = { order: [0, 1] } // missing index 2
    const { client } = makeClient(co('pending_review', 3))
    authorize(client)
    expect((await POST(req(), ctx)).status).toBe(400)
  })

  it('400 when the order has duplicates', async () => {
    requestBody = { order: [0, 0, 1] }
    const { client } = makeClient(co('pending_review', 3))
    authorize(client)
    expect((await POST(req(), ctx)).status).toBe(400)
  })

  it('200 on a valid full permutation and rewrites the sections in the new order', async () => {
    requestBody = { order: [2, 0, 1] }
    const { client, updates } = makeClient(co('pending_review', 3))
    authorize(client)
    const res = await POST(req(), ctx)
    expect(res.status).toBe(200)
    const written = updates[0].storyboard as { sections: Array<{ image_prompt: string }> }
    expect(written.sections.map((s) => s.image_prompt)).toEqual(['p2', 'p0', 'p1'])
  })
})
