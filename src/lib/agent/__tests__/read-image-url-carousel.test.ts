/**
 * ENG-567 — an Instagram CAROUSEL pasted into `read_image_url` is read whole: the cover is re-hosted
 * as the reference (as before), the remaining image slides are fetched as bytes for this read only,
 * and ONE labelled vision call returns every slide's text in order. Still one credit.
 *
 * The slide shape is a RECORDING: five live carousels on 2026-09-07 all came back as `Sidecar` rows
 * whose `childPosts[]` held every slide, distinct, in order, cover first.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

// ENG-1144 — charges go to the workspace's billing account, never the acting human.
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
      throw new Error('unexpected live callOpenRouter from read-image-url-carousel.test.ts')
    },
  }
})
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/agent/tool-policy', async (orig) => {
  const actual = await orig<typeof import('@/lib/agent/tool-policy')>()
  return { ...actual, assertToolEnabled: vi.fn(async () => {}) }
})

import { executeAgentTool } from '@/lib/agent/agent-tools'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { GEMINI_FLASH_MODEL } from '@/lib/ai/openrouter'
import type { SupabaseClient } from '@supabase/supabase-js'

const WS = '11111111-1111-1111-1111-111111111111'
const USER = 'user-1'
const POST = 'https://www.instagram.com/p/Dc8TZ_hDmk8/'
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Buffer.alloc(32)])
const cdn = (n: number) => `https://scontent.cdninstagram.com/v/slide${n}.jpg`

const CAROUSEL = {
  imageUrl: cdn(1),
  caption: 'Five things the new visa rule changes.',
  authorHandle: '@a47news.ai',
  slides: [
    { index: 1, kind: 'image', url: cdn(1) },
    { index: 2, kind: 'image', url: cdn(2) },
    { index: 3, kind: 'video', durationSeconds: 12 },
    { index: 4, kind: 'image', url: cdn(4) },
  ],
}
const SINGLE = { imageUrl: cdn(1), authorHandle: '@a47news.ai', slides: [{ index: 1, kind: 'image', url: cdn(1) }] }

const MODEL_JSON = JSON.stringify({
  slides: [
    { index: 1, on_screen_text: 'FIVE THINGS THE NEW VISA RULE CHANGES', description: 'Cover, charcoal ground, rust headline.' },
    { index: 2, on_screen_text: '1. Fees drop to AED 100', description: 'Numbered card, same grid.' },
    { index: 4, on_screen_text: 'Follow @a47news.ai', description: 'Closing card with the handle.' },
  ],
  narrative: 'A rule change told as a countdown, closing on the handle.',
  style: 'Charcoal #1A1F29 ground, rust #B4532A accents, one bold serif headline per slide.',
})

let callLog: string[]
let client: SupabaseClient

function makeClient() {
  return {
    storage: {
      from: () => ({
        upload: async () => ({ error: null }),
        createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://projectref.supabase.co/storage/v1/object/sign/agent-chat-attachments/${path}?token=abc` }, error: null }),
      }),
    },
    rpc: async (fn: string) => {
      callLog.push(`rpc:${fn}`)
      return { data: null, error: null }
    },
  } as unknown as SupabaseClient
}

beforeEach(() => {
  vi.clearAllMocks()
  callLog = []
  client = makeClient()
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client, actorUserId: USER, workspaceId: WS, via: 'owner' } as never)
  // The cover re-host fetch (a real Response, because rehostExternalImage streams the body).
  safeFetchMock.mockResolvedValue(new Response(new Uint8Array(PNG), { status: 200 }))
  downloadMock.mockImplementation(async (url: string) => ({ base64: Buffer.from(url).toString('base64'), mime: 'image/jpeg' }))
  visionMock.mockResolvedValue(MODEL_JSON)
})

describe('a carousel is read whole, for one credit', () => {
  it('labels every shown slide before its image, reads on Gemini as JSON, and names the video slide', async () => {
    resolveMock.mockResolvedValueOnce(CAROUSEL)
    const res = await executeAgentTool('read_image_url', { url: POST }, WS, USER, client)
    expect(res.success).toBe(true)
    const data = res.data as Record<string, unknown>

    expect(callLog).toEqual(['rpc:deduct_credits']) // one read, one credit, no refund
    expect(visionMock).toHaveBeenCalledTimes(1)
    const [system, parts, userText, opts] = visionMock.mock.calls[0] as [string, Array<Record<string, unknown>>, string, Record<string, unknown>]
    expect(system).toMatch(/Slide k of N/)
    // Cover (re-hosted, signed) + slides 2 and 4 as bytes; the video slide 3 is not sent.
    expect(parts.map((p) => p.label)).toEqual(['Slide 1 of 4:', 'Slide 2 of 4:', 'Slide 4 of 4:'])
    expect(String(parts[0].url)).toMatch(/\/object\/sign\//)
    expect(parts[1].base64).toBe(Buffer.from(cdn(2)).toString('base64'))
    expect(userText).toMatch(/slides 3 are videos/)
    expect(opts.model).toBe(GEMINI_FLASH_MODEL)
    expect(opts.responseFormat).toEqual({ type: 'json_object' })
    expect(downloadMock).toHaveBeenCalledTimes(2) // slides 2 and 4; the cover went through the re-host

    expect(data.slide_count).toBe(4)
    expect(data.slides).toHaveLength(3)
    expect((data.slides as Array<{ on_screen_text: string }>)[1].on_screen_text).toBe('1. Fees drop to AED 100')
    expect(data.video_slides).toEqual([3])
    expect(data.unread_slides).toBeUndefined()
    expect(data.narrative).toMatch(/countdown/)
    expect(data.style).toMatch(/#1A1F29/)
    expect(data.caption).toBe('Five things the new visa rule changes.')
    expect(data.author).toBe('@a47news.ai')
    expect(data.resolved_from_post).toBe(POST)
    // The prose description is derived from the slides so a reader of `description` alone still sees them all.
    expect(String(data.description)).toMatch(/Slide 1:[\s\S]*Slide 2:[\s\S]*Slide 4:/)
    // Only the cover is re-hosted; the result never carries a CDN slide URL.
    expect(JSON.stringify(data)).not.toContain('cdninstagram.com')
  })

  it('a slide that will not download is NAMED as unread, never silently dropped', async () => {
    resolveMock.mockResolvedValueOnce(CAROUSEL)
    downloadMock.mockImplementation(async (url: string) => (url === cdn(4) ? null : { base64: 'AA==', mime: 'image/jpeg' }))
    const res = await executeAgentTool('read_image_url', { url: POST }, WS, USER, client)
    expect(res.success).toBe(true)
    const data = res.data as Record<string, unknown>
    expect(data.unread_slides).toEqual([4])
    const [, parts] = visionMock.mock.calls[0] as [string, Array<Record<string, unknown>>]
    expect(parts.map((p) => p.label)).toEqual(['Slide 1 of 4:', 'Slide 2 of 4:'])
  })

  it('a malformed model reply keeps the analysis as one description rather than failing the read', async () => {
    resolveMock.mockResolvedValueOnce(CAROUSEL)
    visionMock.mockResolvedValueOnce('The model rambled without JSON about three slides.')
    const res = await executeAgentTool('read_image_url', { url: POST }, WS, USER, client)
    expect(res.success).toBe(true)
    const data = res.data as Record<string, unknown>
    expect(data.slides).toHaveLength(1)
    expect(String(data.description)).toContain('rambled')
    expect(callLog).toEqual(['rpc:deduct_credits'])
  })

  it('a vision failure after the charge refunds', async () => {
    resolveMock.mockResolvedValueOnce(CAROUSEL)
    visionMock.mockRejectedValueOnce(new Error('upstream 502'))
    const res = await executeAgentTool('read_image_url', { url: POST }, WS, USER, client)
    expect(res.success).toBe(false)
    expect(callLog).toEqual(['rpc:deduct_credits', 'rpc:refund_credits'])
  })
})

describe('a single-image post is unchanged', () => {
  it('reads the cover alone, with no labels and the default vision model', async () => {
    resolveMock.mockResolvedValueOnce(SINGLE)
    visionMock.mockResolvedValueOnce('A cream editorial card with rust accents.')
    const res = await executeAgentTool('read_image_url', { url: POST }, WS, USER, client)
    expect(res.success).toBe(true)
    const data = res.data as Record<string, unknown>
    expect(data.slides).toBeUndefined()
    expect(data.slide_count).toBeUndefined()
    expect(data.description).toBe('A cream editorial card with rust accents.')
    const [, parts, , opts] = visionMock.mock.calls[0] as [string, Array<Record<string, unknown>>, string, Record<string, unknown> | undefined]
    expect(parts).toHaveLength(1)
    expect(parts[0].label).toBeUndefined()
    expect(opts?.model).toBeUndefined()
    expect(downloadMock).not.toHaveBeenCalled()
  })
})
