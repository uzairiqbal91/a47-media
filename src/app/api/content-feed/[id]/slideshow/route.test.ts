// @vitest-environment node
/**
 * ENG-1178 — starting a slideshow: signed in, workspace access, never an external review-only user,
 * an APPROVED carousel with photos, and one slideshow per carousel at a time.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  user: { id: 'user-1' } as { id: string } | null,
  piece: null as Record<string, unknown> | null,
  existing: [] as unknown[],
  actorOk: true,
  external: false,
  dispatch: vi.fn(async () => ({ started: ['car-1'], failed: [] })),
}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: m.user } }) } }),
  createServiceClient: async () => ({
    from: () => {
      const chain: Record<string, unknown> = {}
      const self = () => chain
      for (const name of ['select', 'eq', 'neq', 'limit']) chain[name] = self
      chain.maybeSingle = async () => ({ data: m.piece, error: null })
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: m.existing, error: null })
      return chain
    },
  }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: async () => (m.actorOk ? { ok: true } : { ok: false, status: 404 }),
  workspaceActorErrorResponse: () => new Response(JSON.stringify({ error: 'Not found' }), { status: 404 }),
}))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({
  forbidIfExternal: async () => (m.external ? new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }) : null),
}))
vi.mock('@/lib/clip-reel/reel-dispatch', () => ({ dispatchSlideshow: m.dispatch }))

import { POST } from './route'

const CAROUSEL = { slides: [{ position: 1, content: { headline: 'H' }, kept_photo_url: 'https://img/a.jpg' }] }
const call = () => POST(new Request('http://x/api/content-feed/car-1/slideshow', { method: 'POST' }), { params: Promise.resolve({ id: 'car-1' }) })

beforeEach(() => {
  vi.clearAllMocks()
  m.user = { id: 'user-1' }
  m.piece = { id: 'car-1', client_workspace_id: 'ws-1', review_status: 'approved', carousel_copy: CAROUSEL, runs: { publisher_id: 'owner-1' } }
  m.existing = []
  m.actorOk = true
  m.external = false
})

describe('POST /api/content-feed/[id]/slideshow', () => {
  it('starts the slideshow for an approved carousel, made as the carousel\'s owner in its workspace', async () => {
    const res = await call()
    expect(res.status).toBe(202)
    expect(m.dispatch).toHaveBeenCalledWith('car-1', 'ws-1', 'owner-1')
  })

  it('refuses: signed out, no workspace access, an external review-only user', async () => {
    m.user = null
    expect((await call()).status).toBe(401)
    m.user = { id: 'user-1' }
    m.actorOk = false
    expect((await call()).status).toBe(404)
    m.actorOk = true
    m.external = true
    expect((await call()).status).toBe(403)
    expect(m.dispatch).not.toHaveBeenCalled()
  })

  it('refuses: not approved, no photos, or a slideshow of it already in the feed', async () => {
    m.piece = { ...m.piece!, review_status: 'pending_review' }
    expect((await call()).status).toBe(409)
    m.piece = { ...m.piece!, review_status: 'approved', carousel_copy: { slides: [{ content: { headline: 'H' } }] } }
    expect((await call()).status).toBe(409)
    m.piece = { ...m.piece!, carousel_copy: CAROUSEL }
    m.existing = [{ id: 'slideshow-1' }]
    const res = await call()
    expect(res.status).toBe(409)
    expect(((await res.json()) as { error: string }).error).toMatch(/already has a slideshow/)
    expect(m.dispatch).not.toHaveBeenCalled()
  })
})
