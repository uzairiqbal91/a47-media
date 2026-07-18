/**
 * U7 — the stitch trigger: gated on config, sends only completed scenes, marks `stitching`, and falls
 * back to `rendered` (never throws) when unconfigured or the worker rejects.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { triggerStitch } from '@/lib/agent/video/stitch'
import type { StoryboardSection } from '@/lib/agent/video/build-storyboard'

/** Chainable-thenable stub that records every content_outputs update. */
function fakeClient() {
  const updates: Array<Record<string, unknown>> = []
  const obj: Record<string, unknown> = {}
  obj.from = () => obj
  obj.update = (vals: Record<string, unknown>) => { updates.push(vals); return obj }
  obj.eq = () => obj
  obj.then = (res: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(res)
  return { client: obj as never, updates }
}

function sections(): StoryboardSection[] {
  return [
    { title: 'S1', duration: 6, narration: 'one', image_prompt: 'p1', render_status: 'completed', clip_url: 'https://perm/1.mp4', narration_url: 'https://perm/1.wav' },
    { title: 'S2', duration: 6, narration: '', image_prompt: 'p2', render_status: 'failed', clip_url: null }, // moderation-failed → excluded
    { title: 'S3', duration: 6, narration: 'three', image_prompt: 'p3', render_status: 'completed', clip_url: 'https://perm/3.mp4', narration_url: null },
  ]
}

const BASE = { workspaceId: 'ws-1', contentOutputId: 'co-1', aspectRatio: '9:16' }

beforeEach(() => {
  process.env.VIDEO_STITCH_WORKER_URL = 'https://worker.example'
  process.env.VIDEO_STITCH_WORKER_SECRET = 'sekret'
})
afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.VIDEO_STITCH_WORKER_URL
  delete process.env.VIDEO_STITCH_WORKER_SECRET
})

describe('triggerStitch', () => {
  it('does nothing (no DB write) when the worker is unconfigured', async () => {
    delete process.env.VIDEO_STITCH_WORKER_URL
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const { client, updates } = fakeClient()
    const res = await triggerStitch({ serviceClient: client, ...BASE, sections: sections() })
    expect(res.triggered).toBe(false)
    expect(res.reason).toMatch(/not configured/)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(updates).toHaveLength(0)
  })

  it('POSTs only the COMPLETED scenes and marks the item stitching', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 202 }))
    vi.stubGlobal('fetch', fetchMock)
    const { client, updates } = fakeClient()
    const res = await triggerStitch({ serviceClient: client, ...BASE, sections: sections() })
    expect(res.triggered).toBe(true)
    // marked stitching before the POST
    expect(updates[0]).toMatchObject({ video_status: 'stitching' })
    // body carries the two completed scenes (the failed one is dropped), in order
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://worker.example/stitch')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sekret')
    const body = JSON.parse(init.body as string)
    expect(body.contentOutputId).toBe('co-1')
    expect(body.scenes).toEqual([
      { clipUrl: 'https://perm/1.mp4', narrationUrl: 'https://perm/1.wav' },
      { clipUrl: 'https://perm/3.mp4', narrationUrl: null },
    ])
  })

  it('does not trigger when there are no completed scenes', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const { client, updates } = fakeClient()
    const allFailed = sections().map((s) => ({ ...s, render_status: 'failed' as const, clip_url: null }))
    const res = await triggerStitch({ serviceClient: client, ...BASE, sections: allFailed })
    expect(res.triggered).toBe(false)
    expect(res.reason).toMatch(/no completed scenes/)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(updates).toHaveLength(0)
  })

  it('reverts the item to rendered (never throws) when the worker rejects', async () => {
    const fetchMock = vi.fn(async () => new Response('nope', { status: 500 }))
    vi.stubGlobal('fetch', fetchMock)
    const { client, updates } = fakeClient()
    const res = await triggerStitch({ serviceClient: client, ...BASE, sections: sections() })
    expect(res.triggered).toBe(false)
    expect(res.reason).toMatch(/500/)
    // stitching (attempt) then rolled back to rendered
    expect(updates[0]).toMatchObject({ video_status: 'stitching' })
    expect(updates[updates.length - 1]).toMatchObject({ video_status: 'rendered' })
  })

  it('reverts to rendered when the fetch itself throws (network error)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('ECONNREFUSED') }))
    const { client, updates } = fakeClient()
    const res = await triggerStitch({ serviceClient: client, ...BASE, sections: sections() })
    expect(res.triggered).toBe(false)
    expect(res.reason).toMatch(/ECONNREFUSED/)
    expect(updates[updates.length - 1]).toMatchObject({ video_status: 'rendered' })
  })
})
