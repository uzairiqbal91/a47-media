import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// ENG-1305: ai_videos and ai-generated-images are private. A stored /object/public/ link answers 400,
// so every outside service (and our own server fetch) must get a signed link instead.

const SUPABASE = 'https://project.supabase.co'
const PUBLIC_IMAGE = `${SUPABASE}/storage/v1/object/public/ai-generated-images/user-1/ref.png`
const SIGNED_IMAGE = `${SUPABASE}/storage/v1/object/sign/ai-generated-images/user-1/old.png?token=old`
const PUBLIC_VIDEO_UPLOAD = `${SUPABASE}/storage/v1/object/public/ai_videos/user-1/uploads/frame.png`
const PUBLIC_CLIP = `${SUPABASE}/storage/v1/object/public/ai_videos/user-1/clip.mp4`
const PUBLIC_NARRATION = `${SUPABASE}/storage/v1/object/public/ai_videos/user-1/agent-scene-narration/output-1-0.wav`

const signed = (url: string) => `${url.split('?')[0].replace('/object/public/', '/object/sign/')}?token=fresh`

const mocks = vi.hoisted(() => ({
  callOpenRouter: vi.fn(),
  callOpenRouterVision: vi.fn(),
  studioUrlForVendorFetch: vi.fn(),
}))

// ENG-2383: whose videos these are has its own tests (scene-ownership).
vi.mock('@/lib/agent/video/scene-ownership', () => ({ unusableScenes: vi.fn(async () => []), generationBelongs: () => true, unusableScenesMessage: () => '' }))
vi.mock('@/lib/storage/studio-signed-playback', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/storage/studio-signed-playback')>()),
  studioUrlForVendorFetch: mocks.studioUrlForVendorFetch,
  studioUrlForVendorFetchOptional: async (url: string | undefined) => (url ? mocks.studioUrlForVendorFetch(url) : url),
}))

vi.mock('@/lib/workspace/mc-capability-gates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/workspace/mc-capability-gates')>()),
  forbidIfExternal: vi.fn(async () => null),
  forbidExternalUser: vi.fn(async () => null),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: 'user-1' } } })) },
  })),
  createServiceClient: vi.fn(async () => ({ rpc: vi.fn(async () => ({ error: null })) })),
}))
vi.mock('@/lib/ops/report-refund-failure', () => ({ reportRefundFailure: vi.fn() }))
vi.mock('@/lib/ai/openrouter', () => ({
  callOpenRouter: mocks.callOpenRouter,
  callOpenRouterVision: mocks.callOpenRouterVision,
  GEMINI_FLASH_MODEL: 'google/gemini-flash-test',
}))
vi.mock('@/lib/ai/topic-classifier', () => ({ needsWebSearch: vi.fn(async () => false) }))
vi.mock('@/lib/ai/search-topic-context', () => ({ searchTopicContext: vi.fn() }))

import { POST as enhanceImagePrompt } from '@/app/api/ai-images/enhance-prompt/route'
import { POST as enhanceVideoPrompt } from '@/app/api/ai-videos/enhance-prompt/route'
import { postStitchJob } from '@/lib/agent/video/stitch'
import { prepareAutoImageReferenceThumbnails } from '@/lib/ai/ai-image-auto-references'
import type { StoryboardSection } from '@/lib/agent/video/build-storyboard'

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE)
  mocks.studioUrlForVendorFetch.mockImplementation(async (url: string) =>
    url.startsWith(`${SUPABASE}/storage/v1/object/`) ? signed(url) : url)
  mocks.callOpenRouter.mockResolvedValue('Enhanced prompt')
  mocks.callOpenRouterVision.mockResolvedValue('A red kettle')
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

/** ENG-2375: the run whose maker owns the clips below. */
const STITCH_OWNER = {
  serviceClient: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { publisher_id: 'user-1' }, error: null }) }) }) }) } as never,
  workspaceId: 'ws-1',
  runId: 'run-1',
}

describe('private-bucket links sent to outside services are signed', () => {
  it('AI image Enhance: the vision model gets signed links, and a signed upload link is accepted', async () => {
    const response = await enhanceImagePrompt(new NextRequest('http://localhost/api/ai-images/enhance-prompt', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'A kettle', model: 'seedream', referenceImageUrls: [PUBLIC_IMAGE, SIGNED_IMAGE] }),
    }))

    expect(response.status).toBe(200)
    expect(mocks.callOpenRouterVision.mock.calls[0][1]).toEqual([
      { url: signed(PUBLIC_IMAGE) },
      { url: signed(SIGNED_IMAGE) },
    ])
  })

  it('AI image Enhance: still refuses another user\'s picture', async () => {
    const response = await enhanceImagePrompt(new NextRequest('http://localhost/api/ai-images/enhance-prompt', {
      method: 'POST',
      body: JSON.stringify({
        prompt: 'A kettle',
        referenceImageUrls: [`${SUPABASE}/storage/v1/object/public/ai-generated-images/user-2/ref.png`],
      }),
    }))

    expect(response.status).toBe(400)
    expect(mocks.callOpenRouterVision).not.toHaveBeenCalled()
  })

  it('AI video Enhance: a saved public upload link reaches the vision model signed', async () => {
    const response = await enhanceVideoPrompt(new NextRequest('http://localhost/api/ai-videos/enhance-prompt', {
      method: 'POST',
      body: JSON.stringify({
        prompt: 'A baker opens the shop',
        model: 'minimax-h3-max',
        duration: 5,
        references: [{ type: 'image', role: 'reference_image', url: PUBLIC_VIDEO_UPLOAD }],
      }),
    }))

    expect(response.status).toBe(200)
    expect(mocks.callOpenRouterVision.mock.calls[0][1]).toEqual([{ url: signed(PUBLIC_VIDEO_UPLOAD) }])
  })

  it('agent video stitch: the worker gets signed clip and narration links', async () => {
    vi.stubEnv('VIDEO_STITCH_WORKER_URL', 'https://stitch.example.test/')
    vi.stubEnv('VIDEO_STITCH_WORKER_SECRET', 'secret')
    const fetchMock = vi.fn(async () => new Response('{}', { status: 202 }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await postStitchJob({
      ...STITCH_OWNER,
      contentOutputId: 'output-1',
      aspectRatio: '9:16',
      sections: [
        { render_status: 'completed', clip_url: PUBLIC_CLIP, narration_url: PUBLIC_NARRATION },
        { render_status: 'completed', clip_url: PUBLIC_CLIP, narration_url: null },
      ] as unknown as StoryboardSection[],
    })

    expect(result).toEqual({ triggered: true })
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body))
    expect(body.scenes).toEqual([
      { clipUrl: signed(PUBLIC_CLIP), narrationUrl: signed(PUBLIC_NARRATION) },
      { clipUrl: signed(PUBLIC_CLIP), narrationUrl: null },
    ])
  })

  it('agent video stitch: a signing failure is reported, not sent with a dead link', async () => {
    vi.stubEnv('VIDEO_STITCH_WORKER_URL', 'https://stitch.example.test')
    vi.stubEnv('VIDEO_STITCH_WORKER_SECRET', 'secret')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    mocks.studioUrlForVendorFetch.mockRejectedValueOnce(new Error('Failed to sign ai_videos/user-1/clip.mp4'))

    const result = await postStitchJob({
      ...STITCH_OWNER,
      contentOutputId: 'output-1',
      aspectRatio: '9:16',
      sections: [{ render_status: 'completed', clip_url: PUBLIC_CLIP, narration_url: null }] as unknown as StoryboardSection[],
    })

    expect(result).toEqual({ triggered: false, reason: 'Failed to sign ai_videos/user-1/clip.mp4' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('Auto image references: our server downloads the signed link, not the public one', async () => {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    )
    const fetchMock = vi.fn(async () => new Response(png, { status: 200, headers: { 'content-type': 'image/png' } }))
    vi.stubGlobal('fetch', fetchMock)

    const result = await prepareAutoImageReferenceThumbnails([PUBLIC_IMAGE], 'user-1')

    expect(result.ok).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe(signed(PUBLIC_IMAGE))
  })
})
