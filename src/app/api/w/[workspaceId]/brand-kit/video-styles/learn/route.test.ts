import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  start: vi.fn(),
  enqueue: vi.fn(),
  failLearning: vi.fn(),
  learnLinks: vi.fn(),
  after: vi.fn(),
}))

vi.mock('next/server', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/server')>()), after: m.after }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) } }) }))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: async () => ({ ok: true, client: { tag: 'client' } }),
  workspaceActorErrorResponse: () => new Response(null, { status: 403 }),
}))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ forbidIfExternal: async () => null }))
vi.mock('@/lib/api/rate-limit', () => ({ checkRateLimit: () => ({ allowed: true }) }))
vi.mock('@/lib/clip-reel/video-kit-store', () => ({ startLearningVideoKit: m.start, saveLearnedVideoKit: vi.fn() }))
vi.mock('@/lib/clip-reel/video-kit-learn-links', () => ({
  VIDEO_STYLE_EXAMPLES_MIN: 2,
  VIDEO_STYLE_EXAMPLES_MAX: 6,
  VIDEO_STYLE_LEARN_OPERATION: 'video_style_learn',
  failReelLearning: m.failLearning,
  learnVideoKitFromLinks: m.learnLinks,
}))
vi.mock('@/lib/workflow/enqueue', () => ({ enqueueWorkflowRun: m.enqueue }))
vi.mock('@/workflows/learn-reel-look', () => ({ learnReelLookWorkflow: { workflowId: 'learn-reel-look' } }))

import { POST } from './route'

const post = (body: unknown) => POST(
  new NextRequest('http://localhost/api/w/ws/brand-kit/video-styles/learn', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  { params: Promise.resolve({ workspaceId: 'ws' }) },
)

beforeEach(() => {
  vi.clearAllMocks()
  m.start.mockResolvedValue({ ok: true, styleId: 'st1' })
  m.enqueue.mockResolvedValue({ started: true, runId: 'r1' })
})

describe('learn a look from links (ENG-2018)', () => {
  it('copies a reel from ONE link, in a durable job', async () => {
    const res = await post({ format: 'reel', links: ['https://www.instagram.com/reel/A/'] })
    expect(res.status).toBe(202)
    expect(m.start).toHaveBeenCalledWith({ tag: 'client' }, 'ws', { name: 'Reel from your example', format: 'reel', links: ['https://www.instagram.com/reel/A/'] })
    expect(m.enqueue.mock.calls[0][1]).toEqual({ styleId: 'st1', workspaceId: 'ws', actorUserId: 'u1' })
    expect(m.after).not.toHaveBeenCalled()
  })

  it('refuses several reels: a look is never a blend of examples', async () => {
    const res = await post({ format: 'reel', links: ['https://www.instagram.com/reel/A/', 'https://www.instagram.com/reel/B/'] })
    expect(res.status).toBe(422)
    expect((await res.json()).error).toMatch(/Paste one reel/)
    expect(m.start).not.toHaveBeenCalled()
  })

  it('treats the same reel pasted twice as one link', async () => {
    const res = await post({ format: 'reel', links: ['https://www.instagram.com/reel/A/', 'https://instagram.com/reel/A'] })
    expect(res.status).toBe(202)
  })

  it('marks the style failed when the job does not start, never "Learning…" for good', async () => {
    m.enqueue.mockResolvedValue({ started: false })
    const res = await post({ format: 'reel', links: ['https://www.instagram.com/reel/A/'] })
    expect(res.status).toBe(503)
    expect(m.failLearning).toHaveBeenCalledWith({ tag: 'client' }, 'st1', 'The job did not start. Try again.')
  })

  it('still learns a carousel from 2 to 6 posts in the background', async () => {
    const res = await post({ format: 'carousel', links: ['https://www.instagram.com/p/A/', 'https://www.instagram.com/p/B/'] })
    expect(res.status).toBe(202)
    expect(m.after).toHaveBeenCalledTimes(1)
    expect(m.enqueue).not.toHaveBeenCalled()
    expect((await post({ format: 'carousel', links: ['https://www.instagram.com/p/A/'] })).status).toBe(422)
  })
})
