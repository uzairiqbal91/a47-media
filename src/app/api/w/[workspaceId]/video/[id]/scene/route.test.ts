/**
 * U7 (#382) — route-level auth/gate tests for POST scene (per-scene edit, review-gated).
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

function co(reviewStatus = 'pending_review', sections: unknown[] = [{ title: 'S1', duration: 5, narration: 'a', image_prompt: 'p' }]) {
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
  requestBody = { index: 0, narration: 'new narration' }
})

describe('POST scene', () => {
  it('401 when unauthenticated', async () => {
    currentUser = null
    expect((await POST(req(), ctx)).status).toBe(401)
  })

  it('403 when not authorized', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' } as never)
    expect((await POST(req(), ctx)).status).toBe(403)
  })

  it('400 when index is missing/invalid', async () => {
    requestBody = { narration: 'x' }
    const { client } = makeClient(co())
    authorize(client)
    expect((await POST(req(), ctx)).status).toBe(400)
  })

  it('400 when nothing to update', async () => {
    requestBody = { index: 0 }
    const { client } = makeClient(co())
    authorize(client)
    expect((await POST(req(), ctx)).status).toBe(400)
  })

  it('409 when the storyboard is already approved (edits locked)', async () => {
    const { client } = makeClient(co('approved'))
    authorize(client)
    expect((await POST(req(), ctx)).status).toBe(409)
  })

  it('409 when published', async () => {
    const { client } = makeClient(co('published'))
    authorize(client)
    expect((await POST(req(), ctx)).status).toBe(409)
  })

  it('400 when the scene index is out of range', async () => {
    requestBody = { index: 9, narration: 'x' }
    const { client } = makeClient(co())
    authorize(client)
    expect((await POST(req(), ctx)).status).toBe(400)
  })

  it('400 when image_prompt is empty/whitespace', async () => {
    requestBody = { index: 0, image_prompt: '   ' }
    const { client } = makeClient(co())
    authorize(client)
    expect((await POST(req(), ctx)).status).toBe(400)
  })

  it('200 mutation on a draft/pending_review storyboard', async () => {
    requestBody = { index: 0, narration: 'updated line' }
    const { client, updates } = makeClient(co('draft'))
    authorize(client)
    const res = await POST(req(), ctx)
    expect(res.status).toBe(200)
    const written = updates[0].storyboard as { sections: Array<{ narration: string }> }
    expect(written.sections[0].narration).toBe('updated line')
  })
})
