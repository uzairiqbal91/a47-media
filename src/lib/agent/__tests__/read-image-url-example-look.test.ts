/**
 * ENG-1893 — "make a carousel in the style of <Instagram carousel>": read_image_url saves the carousel
 * it has just read as a one-off style set (no second read of the post) when the operator's OWN words
 * give that link as the look, and returns its id for generate_full_pipeline. Any other read is as before.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/usage/workspace-payer', async (importOriginal) =>
  (await import('@/lib/usage/__tests__/payer-test-double')).clientPaysDouble(await importOriginal()))

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
})

const safeFetchMock = vi.fn()
const downloadMock = vi.fn()
vi.mock('@/lib/net/safe-fetch', () => ({
  safeFetch: (...a: unknown[]) => safeFetchMock(...a),
  downloadImageAsBase64: (...a: unknown[]) => downloadMock(...a),
}))
const resolveMock = vi.fn()
vi.mock('@/lib/ingest/social-post-media', async (orig) => {
  const actual = await orig<typeof import('@/lib/ingest/social-post-media')>()
  return { ...actual, resolveSocialPostMedia: (...a: unknown[]) => resolveMock(...a) }
})
const visionMock = vi.fn()
vi.mock('@/lib/ai/openrouter', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/openrouter')>()
  return {
    ...actual,
    callOpenRouterVision: (...a: unknown[]) => visionMock(...a),
    callOpenRouter: () => {
      throw new Error('unexpected live callOpenRouter')
    },
  }
})
const readTurnMessage = vi.fn()
vi.mock('@/lib/agent/make-reel-tool', async (orig) => ({
  ...(await orig<typeof import('@/lib/agent/make-reel-tool')>()),
  readTurnMessage: (...a: unknown[]) => readTurnMessage(...a),
}))
const saveExampleLookFromPost = vi.fn()
vi.mock('@/lib/brand/instagram-post-set', async (orig) => ({
  ...(await orig<typeof import('@/lib/brand/instagram-post-set')>()),
  saveExampleLookFromPost: (...a: unknown[]) => saveExampleLookFromPost(...a),
}))

import { executeReadImageUrl, exampleLookForRead } from '@/lib/agent/agent-tools'
import type { SupabaseClient } from '@supabase/supabase-js'

const WS = '11111111-1111-1111-1111-111111111111'
const TASK = '22222222-2222-4222-8222-222222222222'
const SET = '33333333-3333-4333-8333-333333333333'
const POST = 'https://www.instagram.com/p/Dc8TZ_hDmk8/'
const VIDEO = 'https://www.youtube.com/watch?v=abc123XYZ'
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Buffer.alloc(32)])
const cdn = (n: number) => `https://scontent.cdninstagram.com/v/slide${n}.jpg`
const CAROUSEL = {
  imageUrl: cdn(1),
  authorHandle: '@creator',
  slides: [
    { index: 1, kind: 'image', url: cdn(1) },
    { index: 2, kind: 'image', url: cdn(2) },
    { index: 3, kind: 'image', url: cdn(3) },
  ],
}
const MODEL_JSON = JSON.stringify({
  slides: [1, 2, 3].map((index) => ({ index, on_screen_text: `Panel ${index}`, description: 'Three stacked photo panels.' })),
  style: 'Three stacked photo panels on cream.',
})
const ASK = `break down ${VIDEO} into a graphic carousel in the style of ${POST}`

function makeClient(): SupabaseClient {
  return {
    storage: {
      from: () => ({
        upload: async () => ({ error: null }),
        createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://projectref.supabase.co/storage/v1/object/sign/agent-chat-attachments/${path}?token=abc` }, error: null }),
      }),
    },
    rpc: async () => ({ data: null, error: null }),
  } as unknown as SupabaseClient
}

beforeEach(() => {
  vi.clearAllMocks()
  safeFetchMock.mockResolvedValue(new Response(new Uint8Array(PNG), { status: 200 }))
  downloadMock.mockImplementation(async (url: string) => ({ base64: Buffer.from(url).toString('base64'), mime: 'image/jpeg' }))
  visionMock.mockResolvedValue(MODEL_JSON)
  saveExampleLookFromPost.mockResolvedValue({ ok: true, created: true, set: { id: SET, name: '@creator · example from chat' } })
})

describe('read_image_url — a carousel given as the look becomes a one-off style set', () => {
  it('returns style_set_id and tells the agent to pass it instead of reference_images; the post is not read twice', async () => {
    resolveMock.mockResolvedValueOnce(CAROUSEL)
    readTurnMessage.mockResolvedValue({ message: ASK, createdAt: null, readFailed: false })
    const client = makeClient()
    const res = await executeReadImageUrl({ url: POST }, { workspaceId: WS, actorUserId: 'user-1' }, client, 'idem-1', { agentTaskId: TASK })
    expect(res.success).toBe(true)
    const data = res.data as Record<string, unknown>
    expect(data.style_set_id).toBe(SET)
    expect(data.note).toMatch(/style_example_set_id[\s\S]*no other id[\s\S]*no reference_images/)
    // ENG-1893 (staging, 4 Nov) — the cover's file id is not offered beside the look's id.
    expect(data.path).toBeUndefined()
    expect(data.url).toBeUndefined()
    expect(data.slide_count).toBe(3)
    expect(resolveMock).toHaveBeenCalledTimes(1)
    // The slides already resolved are handed over, never fetched again.
    expect(saveExampleLookFromPost).toHaveBeenCalledWith(client, { workspaceId: WS, postUrl: POST, media: CAROUSEL })
  })

  it('a carousel read for what it SAYS (no style words) stays a plain read with the reference path', async () => {
    resolveMock.mockResolvedValueOnce(CAROUSEL)
    readTurnMessage.mockResolvedValue({ message: `what does this carousel say? ${POST}`, createdAt: null, readFailed: false })
    const res = await executeReadImageUrl({ url: POST }, { workspaceId: WS, actorUserId: 'user-1' }, makeClient(), 'idem-2', { agentTaskId: TASK })
    const data = res.data as Record<string, unknown>
    expect(data.style_set_id).toBeUndefined()
    expect(data.note).toMatch(/as reference_images/)
    expect(typeof data.path).toBe('string')
    expect(saveExampleLookFromPost).not.toHaveBeenCalled()
  })

  it('a look that cannot be saved never fails the read', async () => {
    resolveMock.mockResolvedValueOnce(CAROUSEL)
    readTurnMessage.mockResolvedValue({ message: ASK, createdAt: null, readFailed: false })
    saveExampleLookFromPost.mockRejectedValueOnce(new Error('storage down'))
    const res = await executeReadImageUrl({ url: POST }, { workspaceId: WS, actorUserId: 'user-1' }, makeClient(), 'idem-3', { agentTaskId: TASK })
    expect(res.success).toBe(true)
    expect((res.data as Record<string, unknown>).style_set_id).toBeUndefined()
  })
})

describe('read_image_url — ENG-1910: a single-image post given as the look becomes a one-off style set too', () => {
  const SINGLE = { kind: 'image', imageUrl: cdn(1), authorHandle: '@khaleejtimes', slides: [{ index: 1, kind: 'image', url: cdn(1) }] }

  it('saves it from the slide already resolved and returns style_set_id, and keeps the picture for a piece that is not a carousel', async () => {
    resolveMock.mockResolvedValueOnce(SINGLE)
    visionMock.mockResolvedValueOnce('A news photo filling the top two thirds, headline below.')
    readTurnMessage.mockResolvedValue({ message: `make a 5-slide carousel about Dubai's Christmas markets in the style of ${POST}`, createdAt: null, readFailed: false })
    const client = makeClient()
    const res = await executeReadImageUrl({ url: POST }, { workspaceId: WS, actorUserId: 'user-1' }, client, 'idem-s1', { agentTaskId: TASK })
    expect(res.success).toBe(true)
    const data = res.data as Record<string, unknown>
    expect(data.style_set_id).toBe(SET)
    expect(data.note).toMatch(/this picture as the LOOK[\s\S]*For a CAROUSEL, pass style_example_set_id[\s\S]*any other kind of piece, pass `path` as reference_images/)
    // A look is for carousels only (checkExampleStyleSet): an image piece still takes the picture.
    expect(typeof data.path).toBe('string')
    expect(saveExampleLookFromPost).toHaveBeenCalledWith(client, { workspaceId: WS, postUrl: POST, media: SINGLE })
  })

  it('a single image read for what it shows (no style words) stays a plain read', async () => {
    resolveMock.mockResolvedValueOnce(SINGLE)
    visionMock.mockResolvedValueOnce('A news photo.')
    readTurnMessage.mockResolvedValue({ message: `what is in this post? ${POST}`, createdAt: null, readFailed: false })
    const res = await executeReadImageUrl({ url: POST }, { workspaceId: WS, actorUserId: 'user-1' }, makeClient(), 'idem-s2', { agentTaskId: TASK })
    expect((res.data as Record<string, unknown>).style_set_id).toBeUndefined()
    expect(saveExampleLookFromPost).not.toHaveBeenCalled()
  })
})

describe('exampleLookForRead — never a video post, nor a post a set cannot be made from', () => {
  it('a single Instagram video post given as the look is no look (a video is not a style)', async () => {
    readTurnMessage.mockResolvedValue({ message: ASK, createdAt: null, readFailed: false })
    const video = { kind: 'video', imageUrl: cdn(1), slides: [{ index: 1, kind: 'image', url: cdn(1) }] } as never
    await expect(exampleLookForRead(makeClient(), { workspaceId: WS, url: POST, media: video, agentTaskId: TASK })).resolves.toBeNull()
    expect(saveExampleLookFromPost).not.toHaveBeenCalled()
  })

  it('a Facebook or Threads photo is not read for style words at all', async () => {
    const photo = { kind: 'image', imageUrl: cdn(1), slides: [{ index: 1, kind: 'image', url: cdn(1) }] } as never
    await expect(exampleLookForRead(makeClient(), { workspaceId: WS, url: 'https://www.facebook.com/page/posts/123', media: photo, agentTaskId: TASK })).resolves.toBeNull()
    expect(readTurnMessage).not.toHaveBeenCalled()
  })
})

describe('exampleLookForRead — only the operator\'s own words make a link the look', () => {
  const media = CAROUSEL as never
  it('needs a turn, a picture and style words before the link', async () => {
    readTurnMessage.mockResolvedValue({ message: ASK, createdAt: null, readFailed: false })
    await expect(exampleLookForRead(makeClient(), { workspaceId: WS, url: POST, media, agentTaskId: TASK })).resolves.toEqual({ setId: SET, name: '@creator · example from chat', created: true })
    await expect(exampleLookForRead(makeClient(), { workspaceId: WS, url: POST, media, agentTaskId: null })).resolves.toBeNull()

    readTurnMessage.mockResolvedValue({ message: '', createdAt: null, readFailed: true })
    await expect(exampleLookForRead(makeClient(), { workspaceId: WS, url: POST, media, agentTaskId: TASK })).resolves.toBeNull()
    // The model calling a link a style is not enough: a link the operator gave as footage is not one.
    readTurnMessage.mockResolvedValue({ message: `make a carousel about ${POST}`, createdAt: null, readFailed: false })
    await expect(exampleLookForRead(makeClient(), { workspaceId: WS, url: POST, media, agentTaskId: TASK })).resolves.toBeNull()
    expect(saveExampleLookFromPost).toHaveBeenCalledTimes(1)
  })
})
