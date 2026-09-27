/**
 * ENG-848 (A1) — the cited sources' photos are resolved while the pipeline writes its angles, stored
 * per page URL, and read back by the render; a page not stored is resolved by the render exactly
 * as before. One prefetch per carousel run, bounded, never thrown.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/net/safe-fetch', () => ({ safeFetch: vi.fn() }))
vi.mock('@/lib/content/source-photo-validation', () => ({ isUsableSourcePhoto: vi.fn() }))

import { safeFetch } from '@/lib/net/safe-fetch'
import { isUsableSourcePhoto } from '@/lib/content/source-photo-validation'
import { __setRenderPrepStoreForTests, type RenderPrepStore } from '@/lib/ai/render-prep-cache'
import { prefetchSourcePhotos, resolveSourceImageUrls } from '@/lib/content/source-image'
import {
  prefetchCarouselSourcePhotosForRun,
  runSearchesCarouselPhotos,
} from '@/lib/content/source-photo-prefetch'

const mockedFetch = vi.mocked(safeFetch)
const mockedUsable = vi.mocked(isUsableSourcePhoto)

function htmlResponse(html: string) {
  const bytes = new TextEncoder().encode(html)
  let sent = false
  return {
    ok: true,
    status: 200,
    url: 'https://example.com/article',
    headers: { get: (k: string) => (k.toLowerCase() === 'content-type' ? 'text/html' : null) },
    body: {
      getReader: () => ({
        read: async () => (sent ? { done: true, value: undefined } : ((sent = true), { done: false, value: bytes })),
        cancel: async () => {},
      }),
    },
  } as unknown as Response
}
const og = (url: string) => htmlResponse(`<meta property="og:image" content="${url}">`)

function memoryStore() {
  const rows = new Map<string, { value: unknown; createdAt: number }>()
  const store: RenderPrepStore = {
    get: async (kind, key, version) => rows.get(`${kind}|${key}|${version}`),
    put: async (kind, key, version, value) => { rows.set(`${kind}|${key}|${version}`, { value, createdAt: Date.now() }) },
  }
  return { store, rows }
}

const SOURCES = [
  { url: 'https://one.com/story', source_name: 'One' },
  { url: 'https://two.com/story', source_name: 'Two' },
  { url: 'https://three.com/story', source_name: 'Three' },
]

beforeEach(() => {
  mockedFetch.mockReset()
  mockedUsable.mockReset()
  mockedUsable.mockResolvedValue(true)
})
afterEach(() => __setRenderPrepStoreForTests(undefined))

describe('prefetchSourcePhotos + resolveSourceImageUrls({ reusePrefetched })', () => {
  it('the render reads the prefetched answers back — no page fetched again — and returns exactly what it would have resolved', async () => {
    const { store, rows } = memoryStore()
    __setRenderPrepStoreForTests(store)
    mockedFetch.mockImplementation(async (url: unknown) => {
      const page = String(url)
      if (page.startsWith('https://two.com')) return htmlResponse('<html>no share photo</html>')
      return og(`${page.replace('/story', '')}/photo.jpg`)
    })
    const direct = await resolveSourceImageUrls(SOURCES, 3)

    expect(await prefetchSourcePhotos(SOURCES)).toBe(3)
    await vi.waitFor(() => expect(rows.size).toBe(3))
    mockedFetch.mockClear()
    mockedUsable.mockClear()

    const reused = await resolveSourceImageUrls(SOURCES, 3, { reusePrefetched: true })
    expect(mockedFetch).not.toHaveBeenCalled()
    expect(mockedUsable).not.toHaveBeenCalled()
    expect(reused).toEqual(direct)
    expect(reused.map((row) => row.sourceUrl)).toEqual(['https://one.com/story', 'https://three.com/story'])
  })

  it('a page not prefetched is resolved by the render as before; the slide count still caps the set', async () => {
    const { store } = memoryStore()
    __setRenderPrepStoreForTests(store)
    mockedFetch.mockImplementation(async (url: unknown) => og(`${String(url)}/photo.jpg`))
    await prefetchSourcePhotos(SOURCES.slice(0, 1))
    await new Promise((resolve) => setTimeout(resolve, 0))
    mockedFetch.mockClear()

    const reused = await resolveSourceImageUrls(SOURCES, 2, { reusePrefetched: true })
    expect(mockedFetch.mock.calls.map((call) => String(call[0])).filter((url) => url.endsWith('/story')))
      .toEqual(['https://two.com/story', 'https://three.com/story'])
    expect(reused.map((row) => row.sourceUrl)).toEqual(['https://one.com/story', 'https://two.com/story'])
  })

  it('without the flag nothing is read back (every other caller is unchanged)', async () => {
    const { store } = memoryStore()
    __setRenderPrepStoreForTests(store)
    mockedFetch.mockImplementation(async (url: unknown) => og(`${String(url)}/photo.jpg`))
    await prefetchSourcePhotos(SOURCES)
    await new Promise((resolve) => setTimeout(resolve, 0))
    mockedFetch.mockClear()
    await resolveSourceImageUrls(SOURCES, 3)
    expect(mockedFetch.mock.calls.filter((call) => String(call[0]).endsWith('/story'))).toHaveLength(3)
  })
})

function runClient(row: unknown): SupabaseClient {
  const chain = { select: () => chain, eq: () => chain, single: async () => ({ data: row, error: row ? null : { message: 'nope' } }) }
  return { from: () => chain } as unknown as SupabaseClient
}

describe('prefetchCarouselSourcePhotosForRun — one bounded prefetch per carousel run', () => {
  const intent = { modality: 'carousel', description: 'A carousel about the budget.' }
  const carouselRun = {
    metadata: { format_intent: intent },
    format_specs: { spec_name: 'Blog Post' },
    news: { sources: SOURCES },
  }

  it('decides "carousel" the way the pipeline does — the agent\'s modality first, else the spec name; a Graphic searches no photos', () => {
    expect(runSearchesCarouselPhotos(carouselRun)).toBe(true)
    expect(runSearchesCarouselPhotos({ metadata: { format_intent: { ...intent, modality: 'image' } } })).toBe(false)
    expect(runSearchesCarouselPhotos({ metadata: { format_intent: { ...intent, modality: 'text' } }, format_specs: { spec_name: 'Carousel 5' } })).toBe(false)
    expect(runSearchesCarouselPhotos({ metadata: {}, format_specs: { spec_name: 'Carousel 7' } })).toBe(true)
    expect(runSearchesCarouselPhotos({ metadata: {}, format_specs: { spec_name: 'Graphic' } })).toBe(false)
    expect(runSearchesCarouselPhotos({ metadata: {}, format_specs: [{ spec_name: 'Blog Post' }] })).toBe(false)
  })

  it('skips a run that is not a carousel, without fetching anything', async () => {
    const prefetch = vi.fn(async () => 0)
    const outcome = await prefetchCarouselSourcePhotosForRun('run-1', runClient({ ...carouselRun, metadata: {} }), { prefetch })
    expect(outcome).toEqual({ status: 'skipped', reason: 'not_carousel' })
    expect(prefetch).not.toHaveBeenCalled()
  })

  it('prefetches a carousel run\'s cited sources, once', async () => {
    const prefetch = vi.fn(async (sources: unknown[]) => sources.length)
    const outcome = await prefetchCarouselSourcePhotosForRun('run-1', runClient(carouselRun), { prefetch })
    expect(outcome).toMatchObject({ status: 'stored', pages: 3 })
    expect(prefetch).toHaveBeenCalledTimes(1)
    expect(prefetch).toHaveBeenCalledWith([
      expect.objectContaining({ url: 'https://one.com/story' }),
      expect.objectContaining({ url: 'https://two.com/story' }),
      expect.objectContaining({ url: 'https://three.com/story' }),
    ])
  })

  it('stops waiting at its deadline — the render resolves whatever was not stored', async () => {
    const prefetch = vi.fn(() => new Promise<number>(() => {}))
    const outcome = await prefetchCarouselSourcePhotosForRun('run-1', runClient(carouselRun), { prefetch, deadlineMs: 10 })
    expect(outcome.status).toBe('timed_out')
  })

  it('never throws: an unreadable run or a failing prefetch is a render that resolves its own photos', async () => {
    expect(await prefetchCarouselSourcePhotosForRun('run-1', runClient(null))).toEqual({ status: 'skipped', reason: 'run_unreadable' })
    const exploding = { from: () => { throw new Error('db down') } } as unknown as SupabaseClient
    expect(await prefetchCarouselSourcePhotosForRun('run-1', exploding)).toMatchObject({ status: 'failed' })
  })
})
