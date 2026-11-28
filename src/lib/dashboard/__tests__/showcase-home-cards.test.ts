import { beforeEach, describe, expect, it, vi } from 'vitest'

// ENG-1316 Part B: Home's card list, the light card files and the backfill.

const { createServiceClient, makeShowcaseCardFiles, revalidatePath, revalidateTag, cacheAge } = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  makeShowcaseCardFiles: vi.fn(),
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  // How old the "cached" entry is, to stand in for a stale entry unstable_cache hands back.
  cacheAge: { ms: 0 },
}))
vi.mock('next/cache', () => ({
  unstable_cache: <A extends unknown[], R extends { signedAt: number }>(fn: (...args: A) => Promise<R>) =>
    async (...args: A) => {
      const entry = await fn(...args)
      return { ...entry, signedAt: entry.signedAt - cacheAge.ms }
    },
  revalidatePath,
  revalidateTag,
}))
vi.mock('@/lib/supabase/server', () => ({ createServiceClient }))
vi.mock('@/lib/ai/image-storage', () => ({ uploadImageToStorage: vi.fn() }))
vi.mock('@/lib/net/safe-fetch', () => ({ assertUrlSafeToFetch: vi.fn() }))
vi.mock('@/lib/storage/upload-video', () => ({ downloadAndUploadVideo: vi.fn() }))
vi.mock('@/lib/dashboard/showcase-logo-exec', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/dashboard/showcase-logo-exec')>(),
  makeShowcaseCardFiles,
}))

import { SHOWCASE_CARDS_PAGE_SIZE, loadPublishedShowcasePage } from '../showcase-intake-store'
import { backfillOneShowcaseCard, readShowcaseCardMedia, storeShowcaseCardMedia, withShowcaseCardMedia } from '../showcase-card-media'
import { SHOWCASE_CARDS_TAG } from '../showcase-card-cache'
import { showcaseCardPosterArgs, showcaseCardVideoArgs } from '../showcase-logo-exec'

const ORIGIN = 'https://proj.supabase.co'
const OBJECT = `${ORIGIN}/storage/v1/object/public`

type Row = Record<string, unknown>

function publishedRow(index: number, extra: Row = {}): Row {
  return {
    id: `post-${index}`,
    title: `Post ${index}`,
    prompt: 'A slow push-in on a serum bottle',
    model_key: 'seedance-2-5',
    settings: { width: 1920, height: 1080, aspectRatio: '16:9', generateAudio: true },
    owned_poster_path: `${OBJECT}/ai_videos/showcase/post-${index}-poster.jpg`,
    owned_video_url: `${OBJECT}/ai_videos/showcase/post-${index}.mp4`,
    final_video_url: `${OBJECT}/ai_videos/showcase/post-${index}-final.mp4`,
    source_published_at: '2026-11-20T00:00:00.000Z',
    reference_image_url: null,
    use_case: null,
    ...extra,
  }
}

function fakeService(rows: Row[]) {
  const signCalls: { bucket: string; paths: string[] }[] = []
  const ranges: [number, number][] = []
  const service = {
    from() {
      const api = {
        select() { return api },
        eq() { return api },
        order() { return api },
        range(from: number, to: number) { ranges.push([from, to]); return Promise.resolve({ data: rows.slice(from, to + 1), error: null }) },
      }
      return api
    },
    storage: {
      from(bucket: string) {
        return {
          async createSignedUrls(paths: string[]) {
            signCalls.push({ bucket, paths })
            return { data: paths.map((path) => ({ path, signedUrl: `https://signed/${bucket}/${path}`, error: null })), error: null }
          },
        }
      },
    },
  }
  return { service, signCalls, ranges }
}

beforeEach(() => {
  vi.clearAllMocks()
  cacheAge.ms = 0
  process.env.NEXT_PUBLIC_SUPABASE_URL = ORIGIN
})

describe('loadPublishedShowcasePage', () => {
  it('signs every link of a page in one call per bucket and never probes the files', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const { service, signCalls } = fakeService([publishedRow(1), publishedRow(2)])
    createServiceClient.mockResolvedValue(service)

    const page = await loadPublishedShowcasePage(0)

    expect(page.cards.map((card) => card.id)).toEqual(['showcase-post-1', 'showcase-post-2'])
    expect(signCalls).toHaveLength(1)
    expect(signCalls[0].bucket).toBe('ai_videos')
    expect(fetchSpy).not.toHaveBeenCalled()
    // Our logo copy plays, not the final cut without the logo.
    expect(page.cards[0].type === 'video' && page.cards[0].previewSrc).toBe('https://signed/ai_videos/showcase/post-1.mp4')
    vi.unstubAllGlobals()
  })

  it('gives a card its light files and real shape when the post has them', async () => {
    const card = {
      video: `${OBJECT}/ai_videos/showcase/post-1-card.mp4`,
      poster: `${OBJECT}/ai_videos/showcase/post-1-card.webp`,
      width: 1080,
      height: 1920,
    }
    const { service } = fakeService([publishedRow(1, { settings: { width: 1920, height: 1080, card } })])
    createServiceClient.mockResolvedValue(service)

    const [first] = (await loadPublishedShowcasePage(0)).cards

    expect(first).toMatchObject({
      cardVideoSrc: 'https://signed/ai_videos/showcase/post-1-card.mp4',
      cardPosterSrc: 'https://signed/ai_videos/showcase/post-1-card.webp',
      previewSrc: 'https://signed/ai_videos/showcase/post-1.mp4',
      width: 1080,
      height: 1920,
    })
  })

  it('signs the links again when the cache hands back an entry older than 30 minutes', async () => {
    const { service, signCalls } = fakeService([publishedRow(1)])
    createServiceClient.mockResolvedValue(service)

    cacheAge.ms = 29 * 60 * 1000
    await loadPublishedShowcasePage(0)
    expect(signCalls).toHaveLength(1)

    signCalls.length = 0
    // Stale entries come back while the cache refreshes in the background, with links near or past expiry.
    cacheAge.ms = 3 * 60 * 60 * 1000
    const page = await loadPublishedShowcasePage(0)
    expect(signCalls).toHaveLength(2)
    expect(page.cards.map((card) => card.id)).toEqual(['showcase-post-1'])
  })

  it('reads 16 cards a page and says when another page exists', async () => {
    const rows = Array.from({ length: SHOWCASE_CARDS_PAGE_SIZE + 3 }, (_, index) => publishedRow(index))
    const { service, ranges } = fakeService(rows)
    createServiceClient.mockResolvedValue(service)

    const first = await loadPublishedShowcasePage(0)
    expect(first.cards).toHaveLength(16)
    expect(first.hasMore).toBe(true)
    expect(ranges[0]).toEqual([0, 16])

    const second = await loadPublishedShowcasePage(1)
    expect(second.cards).toHaveLength(3)
    expect(second.hasMore).toBe(false)
    expect(second.cards[0].rank).toBe(16)
  })
})

describe('readShowcaseCardMedia', () => {
  it('reads only our own files with a real size', () => {
    const card = { video: `${OBJECT}/ai_videos/showcase/a-card.mp4`, poster: `${OBJECT}/ai_videos/showcase/a-card.webp`, width: 720, height: 1280 }
    expect(readShowcaseCardMedia({ card })).toEqual(card)
    expect(readShowcaseCardMedia({ card: { ...card, video: 'https://evil.example/a.mp4' } })).toBeNull()
    expect(readShowcaseCardMedia({ card: { ...card, width: 0 } })).toBeNull()
    expect(readShowcaseCardMedia({})).toBeNull()
    expect(readShowcaseCardMedia(null)).toBeNull()
  })
})

describe('withShowcaseCardMedia', () => {
  const old = { video: `${OBJECT}/ai_videos/showcase/a-card.mp4`, poster: `${OBJECT}/ai_videos/showcase/a-card.webp`, width: 1920, height: 1080 }

  it('drops an older video\'s card files when this publish made none', () => {
    // Run Again or an unpublish keeps settings; the republished video must not play the old card.
    expect(withShowcaseCardMedia({ aspectRatio: '16:9', card: old, cardError: 'x' }, null)).toEqual({ aspectRatio: '16:9' })
  })

  it('replaces the card files with this publish\'s', () => {
    const card = { ...old, width: 1080, height: 1920 }
    expect(withShowcaseCardMedia({ aspectRatio: '9:16', card: old }, card)).toEqual({ aspectRatio: '9:16', card })
  })
})

function storageWith(upload = vi.fn(async () => ({ error: null }))) {
  return {
    upload,
    download: vi.fn(async () => ({ data: new Blob([new Uint8Array([1, 2, 3])]), error: null })),
  }
}

describe('storeShowcaseCardMedia', () => {
  it('stores the preview and still next to the post and returns their size', async () => {
    makeShowcaseCardFiles.mockResolvedValue({ video: Buffer.from('v'), poster: Buffer.from('p'), posterType: 'image/webp', width: 1080, height: 1920 })
    const bucket = storageWith()
    const service = { storage: { from: () => bucket } }

    const card = await storeShowcaseCardMedia(service as never, 'post-9', Buffer.from('video'), '/bin/ffmpeg')

    expect(card).toEqual({
      video: `${OBJECT}/ai_videos/showcase/post-9-card.mp4`,
      poster: `${OBJECT}/ai_videos/showcase/post-9-card.webp`,
      width: 1080,
      height: 1920,
    })
    expect(bucket.upload).toHaveBeenCalledWith('showcase/post-9-card.mp4', expect.any(Buffer), expect.objectContaining({ contentType: 'video/mp4', upsert: true }))
  })

  it('returns null instead of failing the publish when ffmpeg fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    makeShowcaseCardFiles.mockRejectedValue(new Error('ffmpeg failed'))
    const service = { storage: { from: () => storageWith() } }
    await expect(storeShowcaseCardMedia(service as never, 'post-9', Buffer.from('video'))).resolves.toBeNull()
  })
})

describe('backfillOneShowcaseCard', () => {
  function backfillService(row: Row | null) {
    const updates: Row[] = []
    const filters: string[] = []
    const bucket = storageWith()
    const service = {
      from() {
        const api = {
          select() { return api },
          eq(column: string, value: unknown) { filters.push(`${column}=${String(value)}`); return api },
          is(column: string) { filters.push(`${column} is null`); return api },
          order() { return api },
          limit() { return Promise.resolve({ data: row ? [row] : [], error: null }) },
          update(patch: Row) { updates.push(patch); return api },
          then(resolve: (value: unknown) => void) { return Promise.resolve({ error: null }).then(resolve) },
        }
        return api
      },
      storage: { from: () => bucket },
    }
    return { service, updates, filters, bucket }
  }

  it('makes the files for the newest post without them and clears the Home cache', async () => {
    makeShowcaseCardFiles.mockResolvedValue({ video: Buffer.from('v'), poster: Buffer.from('p'), posterType: 'image/webp', width: 1920, height: 1080 })
    const { service, updates, filters, bucket } = backfillService(publishedRow(3, { settings: { aspectRatio: '16:9' } }))

    const result = await backfillOneShowcaseCard(service as never, '/bin/ffmpeg')

    expect(result).toEqual({ id: 'post-3', outcome: 'made' })
    expect(filters).toEqual(expect.arrayContaining(['status=published', 'settings->card is null', 'settings->cardError is null']))
    expect(bucket.download).toHaveBeenCalledWith('showcase/post-3.mp4')
    expect(updates[0]).toEqual({ settings: expect.objectContaining({ aspectRatio: '16:9', card: expect.objectContaining({ width: 1920, height: 1080 }) }) })
    expect(revalidateTag).toHaveBeenCalledWith(SHOWCASE_CARDS_TAG, { expire: 0 })
  })

  it('marks a post it could not make files for, so the next run moves on', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    makeShowcaseCardFiles.mockRejectedValue(new Error('broken file'))
    const { service, updates } = backfillService(publishedRow(4))

    expect(await backfillOneShowcaseCard(service as never, '/bin/ffmpeg')).toEqual({ id: 'post-4', outcome: 'failed' })
    expect(updates[0]).toEqual({ settings: expect.objectContaining({ cardError: 'Card files could not be made' }) })
    expect(revalidateTag).not.toHaveBeenCalled()
  })

  it('does nothing when every post has its files', async () => {
    const { service, updates } = backfillService(null)
    expect(await backfillOneShowcaseCard(service as never, '/bin/ffmpeg')).toBeNull()
    expect(updates).toHaveLength(0)
  })
})

describe('card file commands', () => {
  it('cuts a silent 4 s preview at 480 on the short side', () => {
    const args = showcaseCardVideoArgs('in.mp4', 'out.mp4')
    expect(args).toEqual(expect.arrayContaining(['-t', '4', '-an', '-c:v', 'libx264', '-movflags', '+faststart']))
    expect(args[args.indexOf('-vf') + 1]).toContain("scale='if(gt(iw,ih),-2,480)':'if(gt(iw,ih),480,-2)'")
  })

  it('writes a WebP still, or a JPEG when WebP is missing', () => {
    expect(showcaseCardPosterArgs('in.mp4', 'p.webp', 'webp')).toEqual(expect.arrayContaining(['-frames:v', '1', '-c:v', 'libwebp']))
    expect(showcaseCardPosterArgs('in.mp4', 'p.jpg', 'jpg')).not.toContain('libwebp')
  })
})
