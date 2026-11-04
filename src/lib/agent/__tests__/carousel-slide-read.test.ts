/**
 * ENG-777 — the slide read is shared by read_image_url and the research post reader. These pin the
 * parts it builds and the parse it applies, so the two callers cannot drift.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const downloadMock = vi.fn()
vi.mock('@/lib/net/safe-fetch', async (orig) => {
  const actual = await orig<typeof import('@/lib/net/safe-fetch')>()
  return { ...actual, downloadImageAsBase64: (...a: unknown[]) => downloadMock(...a) }
})
const visionMock = vi.fn()
vi.mock('@/lib/ai/openrouter', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/openrouter')>()
  return { ...actual, callOpenRouterVision: (...a: unknown[]) => visionMock(...a) }
})

import { downloadSlideParts, parseCarouselRead, readCarouselSlides, MAX_CAROUSEL_BASE64_BYTES } from '@/lib/agent/carousel-slide-read'
import { GEMINI_FLASH_MODEL } from '@/lib/ai/openrouter'

beforeEach(() => {
  vi.clearAllMocks()
  downloadMock.mockImplementation(async (url: string) => (url.includes('missing') ? null : { base64: 'QUJD', mime: 'image/jpeg' }))
})

describe('downloadSlideParts', () => {
  it('downloads image slides as labelled bytes, names video slides and slides that would not download', async () => {
    const out = await downloadSlideParts([
      { index: 1, kind: 'image', url: 'https://cdn/1.jpg' },
      { index: 2, kind: 'video', posterUrl: 'https://cdn/2.jpg' },
      { index: 3, kind: 'image', url: 'https://cdn/missing.jpg' },
      { index: 4, kind: 'image', url: 'https://cdn/4.jpg' },
    ], 4)
    expect(out.parts.map((p) => p.label)).toEqual(['Slide 1 of 4:', 'Slide 4 of 4:'])
    expect(out.videoSlides).toEqual([2])
    expect(out.unreadSlides).toEqual([3])
  })

  it('stops adding slides once the body budget is spent and names the rest as unread', async () => {
    downloadMock.mockResolvedValue({ base64: 'x'.repeat(MAX_CAROUSEL_BASE64_BYTES - 10), mime: 'image/jpeg' })
    const out = await downloadSlideParts([
      { index: 1, kind: 'image', url: 'https://cdn/1.jpg' },
      { index: 2, kind: 'image', url: 'https://cdn/2.jpg' },
    ], 2)
    expect(out.parts).toHaveLength(1)
    expect(out.unreadSlides).toEqual([2])
  })
})

describe('readCarouselSlides', () => {
  it('makes ONE labelled vision call, Vertex first with AI Studio as fallback, wide token cap, and parses the JSON', async () => {
    visionMock.mockResolvedValueOnce(JSON.stringify({ slides: [{ index: 1, on_screen_text: 'Hello', description: 'd' }], narrative: 'n' }))
    const read = await readCarouselSlides([{ base64: 'QUJD', label: 'Slide 1 of 1:' }], 1)
    expect(read.slides[0].on_screen_text).toBe('Hello')
    expect(read.narrative).toBe('n')
    const [, , userText, opts] = visionMock.mock.calls[0] as [string, unknown, string, Record<string, unknown>]
    expect(userText).toContain('Read all 1 slides shown (of 1 in the carousel)')
    expect(opts.model).toBe(GEMINI_FLASH_MODEL)
    expect(opts.maxTokens).toBe(16_384)
    // ENG-1890 — Vertex is tried first (100 MB body cap); a busy Vertex (429) falls back to AI Studio.
    expect(opts.provider).toEqual({
      only: ['google-vertex', 'google-ai-studio'],
      order: ['google-vertex', 'google-ai-studio'],
      allow_fallbacks: true,
    })
  })

  it('names the video slides the model was not shown', async () => {
    visionMock.mockResolvedValueOnce(JSON.stringify({ slides: [{ index: 1, on_screen_text: '', description: 'd' }] }))
    await readCarouselSlides([{ base64: 'QUJD', label: 'Slide 1 of 3:' }], 3, { videoSlides: [2, 3] })
    expect(String(visionMock.mock.calls[0][2])).toContain('slides 2, 3 are videos and were not shown')
  })
})

describe('parseCarouselRead', () => {
  it('a malformed reply keeps the raw text as one description rather than losing the read', () => {
    const read = parseCarouselRead('not json at all', 3)
    expect(read.slides).toEqual([{ index: 1, on_screen_text: '', description: 'not json at all' }])
  })
  it('drops slide indexes outside the carousel and caps the count', () => {
    const read = parseCarouselRead(JSON.stringify({ slides: [{ index: 1, on_screen_text: 'a', description: '' }, { index: 9, on_screen_text: 'b', description: '' }] }), 2)
    expect(read.slides.map((s) => s.index)).toEqual([1])
  })
})
