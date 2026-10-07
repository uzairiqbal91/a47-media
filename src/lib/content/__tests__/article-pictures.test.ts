/**
 * ENG-859 — the background picture job: it paints and saves the cover, a failure ends as a visible
 * `failed`, a second run never paints twice, and the sweep settles a job that died.
 *
 * The database is a small in-memory fake that EVALUATES the compare-and-set filters the job relies
 * on (`hero_image->>status`, `->>paint_claim`, `is null`), because a fake that ignored them would
 * let every idempotency test pass whatever the code did.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/content/hero-image', () => ({
  SOURCE_HERO_MODEL: 'source-photo',
  renderSourceHeroBytes: vi.fn(async () => null),
  renderHeroImageBytes: vi.fn(async () => ({ bytes: new Uint8Array([7, 7]), mimeType: 'image/png' as const, model: 'gpt-image-2.5-flare' })),
  applyHeroWatermark: vi.fn(async () => new Uint8Array([9, 9])),
}))
vi.mock('@/lib/content/source-image', () => ({ resolveSourceImageUrl: vi.fn(async () => null) }))
vi.mock('@/lib/content/body-images', () => ({ generateBodyImages: vi.fn(async () => ({ updated: true, bodyImageCount: 2 })) }))
vi.mock('@/lib/brand/brand-identity', () => ({
  loadBrandIdentity: vi.fn(async () => ({ name: 'Torchlight 10', visualIdentity: null })),
}))
vi.mock('@/lib/brand/watermark-settings', () => ({ loadWatermarkOverrides: vi.fn(async () => undefined) }))

import {
  claimArticlePictures,
  markArticlePicturesNotStarted,
  paintArticleBodyImages,
  paintArticleCover,
  sweepStuckArticlePictures,
  COVER_TIMED_OUT_ERROR,
  type ArticlePicturesJob,
} from '../article-pictures'
import { applyHeroWatermark, renderHeroImageBytes, renderSourceHeroBytes } from '@/lib/content/hero-image'
import { generateBodyImages } from '@/lib/content/body-images'
import { articlePicturesPending } from '../article-pictures-state'

type Row = Record<string, unknown>

const CO_ID = '11111111-1111-4111-8111-111111111111'
const RUN_ID = '22222222-2222-4222-8222-222222222222'
const TOKEN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const OTHER_TOKEN = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

function fieldOf(row: Row, column: string): unknown {
  if (column.includes('->>')) {
    const [col, key] = column.split('->>')
    const obj = row[col] as Record<string, unknown> | null | undefined
    const value = obj && typeof obj === 'object' ? obj[key] : undefined
    return value == null ? null : String(value)
  }
  return row[column]
}

function makeDb(initial: { content_outputs: Row[]; runs?: Row[] }) {
  const tables: Record<string, Row[]> = {
    content_outputs: initial.content_outputs.map((r) => ({ ...r })),
    runs: (initial.runs ?? []).map((r) => ({ ...r })),
  }
  const uploads: Array<{ path: string; bytes: Uint8Array; upsert: boolean }> = []
  let uploadError: string | null = null

  function builder(table: string) {
    const filters: Array<(row: Row) => boolean> = []
    let updatePayload: Row | null = null
    let limit = Infinity
    const matching = () => tables[table].filter((row) => filters.every((f) => f(row)))
    const run = async () => {
      const rows = matching().slice(0, limit)
      if (updatePayload) {
        for (const row of rows) Object.assign(row, JSON.parse(JSON.stringify(updatePayload)))
        return { data: rows.map((r) => ({ id: r.id })), error: null }
      }
      return { data: rows.map((r) => ({ ...r })), error: null }
    }
    const b = {
      select: () => b,
      update: (payload: Row) => { updatePayload = payload; return b },
      eq: (column: string, value: unknown) => { filters.push((row) => fieldOf(row, column) === value); return b },
      is: (column: string) => { filters.push((row) => fieldOf(row, column) == null); return b },
      lt: (column: string, value: string) => { filters.push((row) => String(fieldOf(row, column)) < value); return b },
      order: () => b,
      limit: (n: number) => { limit = n; return b },
      maybeSingle: async () => {
        const rows = matching()
        return { data: rows[0] ? { ...rows[0] } : null, error: null }
      },
      then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) => run().then(resolve, reject),
    }
    return b
  }

  const client = {
    from: (table: string) => builder(table),
    storage: {
      from: () => ({
        upload: async (path: string, bytes: Uint8Array, opts: { upsert: boolean }) => {
          uploads.push({ path, bytes, upsert: opts.upsert })
          return { error: uploadError ? { message: uploadError } : null }
        },
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn.example/hero-images/${path}` } }),
      }),
    },
  }
  return {
    client: client as never,
    row: (id = CO_ID) => tables.content_outputs.find((r) => r.id === id) as Row,
    uploads,
    failUploads: (message: string) => { uploadError = message },
  }
}

function articleRow(hero: Row, extra: Row = {}): Row {
  return {
    id: CO_ID,
    run_id: RUN_ID,
    content: { title: 'AirAsia adds routes', body: 'Body.', tags: ['aviation'] },
    hero_image: hero,
    client_workspace_id: 'ws-1',
    sources: [{ url: 'https://example.com/a', title: 'A' }],
    created_at: '2026-09-27T10:00:00.000Z',
    ...extra,
  }
}

const RUNS = [{ id: RUN_ID, news: { title: 'AirAsia adds routes', summary: 'Routes.', image_scrape_url: null, sources: [] } }]
const job = (overrides: Partial<ArticlePicturesJob> = {}): ArticlePicturesJob => ({
  contentOutputId: CO_ID,
  claimToken: TOKEN,
  bodyImages: true,
  ...overrides,
})

beforeEach(() => {
  vi.clearAllMocks()
})

describe('claim — one owner per piece', () => {
  it('claims a cover that is still coming, and a retry of the same claim still owns it', async () => {
    const db = makeDb({ content_outputs: [articleRow({ status: 'generating' })] })
    expect(await claimArticlePictures(db.client, job())).toEqual({ owned: true })
    expect((db.row().hero_image as Row).paint_claim).toBe(TOKEN)
    expect(await claimArticlePictures(db.client, job())).toEqual({ owned: true })
  })

  it('refuses a second job for the same piece', async () => {
    const db = makeDb({ content_outputs: [articleRow({ status: 'generating' })] })
    await claimArticlePictures(db.client, job())
    expect(await claimArticlePictures(db.client, job({ claimToken: OTHER_TOKEN }))).toEqual({ owned: false, reason: 'taken' })
  })

  it('never takes a cover that is already finished', async () => {
    const db = makeDb({ content_outputs: [articleRow({ status: 'completed', image_url: 'https://x/hero.png' })] })
    expect(await claimArticlePictures(db.client, job())).toEqual({ owned: false, reason: 'settled' })
    expect(db.row().hero_image).toEqual({ status: 'completed', image_url: 'https://x/hero.png' })
  })
})

describe('paintArticleCover', () => {
  it('paints, watermarks, uploads and saves the cover, and holds approval for the in-body pictures', async () => {
    const db = makeDb({ content_outputs: [articleRow({ status: 'generating' })], runs: RUNS })
    await claimArticlePictures(db.client, job())

    expect(await paintArticleCover(db.client, job())).toEqual({ status: 'completed', source: 'ai' })

    expect(renderHeroImageBytes).toHaveBeenCalledTimes(1)
    expect(applyHeroWatermark).toHaveBeenCalledTimes(1)
    expect(db.uploads).toEqual([{ path: `${RUN_ID}/hero-v1.png`, bytes: new Uint8Array([9, 9]), upsert: false }])
    const hero = db.row().hero_image as Row
    expect(hero).toMatchObject({
      status: 'completed',
      image_url: `https://cdn.example/hero-images/${RUN_ID}/hero-v1.png`,
      storage_path: `${RUN_ID}/hero-v1.png`,
      model: 'gpt-image-2.5-flare',
      body_images: 'pending',
      paint_claim: TOKEN,
    })
    expect(typeof hero.prompt_used).toBe('string')
    // The in-body pictures are still to come, so approval and publishing still wait.
    expect(articlePicturesPending(hero)).toBe(true)
  })

  it('prefers the real source photo and records where it came from (ENG-96)', async () => {
    vi.mocked(renderSourceHeroBytes).mockResolvedValueOnce({ bytes: new Uint8Array([3]), mimeType: 'image/png' })
    const runs = [{ id: RUN_ID, news: { title: 'T', summary: 'S', image_scrape_url: 'https://news.example/photo.jpg', sources: [] } }]
    const db = makeDb({ content_outputs: [articleRow({ status: 'generating' })], runs })
    await claimArticlePictures(db.client, job())

    expect(await paintArticleCover(db.client, job({ bodyImages: false }))).toEqual({ status: 'completed', source: 'source-photo' })

    expect(renderHeroImageBytes).not.toHaveBeenCalled()
    const hero = db.row().hero_image as Row
    expect(hero).toMatchObject({ status: 'completed', source_url: 'https://news.example/photo.jpg', model: 'source-photo' })
    expect(hero.body_images).toBeUndefined()
    expect(articlePicturesPending(hero)).toBe(false)
  })

  it('ends as a visible `failed` when the picture cannot be made', async () => {
    vi.mocked(renderHeroImageBytes).mockRejectedValueOnce(new Error('every image model refused'))
    const db = makeDb({ content_outputs: [articleRow({ status: 'generating' })], runs: RUNS })
    await claimArticlePictures(db.client, job({ bodyImages: false }))

    expect(await paintArticleCover(db.client, job({ bodyImages: false }))).toEqual({
      status: 'failed',
      error: 'every image model refused',
    })
    const hero = db.row().hero_image as Row
    expect(hero).toMatchObject({ status: 'failed', error: 'every image model refused' })
    expect(articlePicturesPending(hero)).toBe(false)
  })

  it('ends as `failed` when the upload fails', async () => {
    const db = makeDb({ content_outputs: [articleRow({ status: 'generating' })], runs: RUNS })
    db.failUploads('bucket unavailable')
    await claimArticlePictures(db.client, job({ bodyImages: false }))

    const outcome = await paintArticleCover(db.client, job({ bodyImages: false }))

    expect(outcome.status).toBe('failed')
    expect((db.row().hero_image as Row).status).toBe('failed')
  })

  it('never paints twice when the step is run a second time', async () => {
    const db = makeDb({ content_outputs: [articleRow({ status: 'generating' })], runs: RUNS })
    await claimArticlePictures(db.client, job())
    // A first attempt that stamped its start and then died mid-paint.
    const hero = db.row().hero_image as Row
    db.row().hero_image = { ...hero, paint_started_at: '2026-09-27T10:00:05.000Z' }

    expect(await paintArticleCover(db.client, job())).toEqual({ status: 'skipped', reason: 'interrupted' })
    expect(renderHeroImageBytes).not.toHaveBeenCalled()
    expect(db.uploads).toHaveLength(0)
  })

  it('a completed run of the step followed by a replay paints exactly once', async () => {
    const db = makeDb({ content_outputs: [articleRow({ status: 'generating' })], runs: RUNS })
    await claimArticlePictures(db.client, job())

    await paintArticleCover(db.client, job())
    const replay = await paintArticleCover(db.client, job())

    expect(replay).toEqual({ status: 'skipped', reason: 'settled' })
    expect(renderHeroImageBytes).toHaveBeenCalledTimes(1)
    expect(db.uploads).toHaveLength(1)
  })

  it('does not paint for a job that does not own the cover', async () => {
    const db = makeDb({ content_outputs: [articleRow({ status: 'generating' })], runs: RUNS })
    await claimArticlePictures(db.client, job())

    expect(await paintArticleCover(db.client, job({ claimToken: OTHER_TOKEN }))).toEqual({ status: 'skipped', reason: 'settled' })
    expect(renderHeroImageBytes).not.toHaveBeenCalled()
  })

  it('never overwrites a cover the sweep settled while it was painting', async () => {
    const db = makeDb({ content_outputs: [articleRow({ status: 'generating' })], runs: RUNS })
    await claimArticlePictures(db.client, job())
    vi.mocked(renderHeroImageBytes).mockImplementationOnce(async () => {
      // The sweep lands mid-paint.
      db.row().hero_image = { ...(db.row().hero_image as Row), status: 'failed', error: COVER_TIMED_OUT_ERROR }
      return { bytes: new Uint8Array([1]), mimeType: 'image/png', model: 'gpt-image-2.5-flare' }
    })

    expect(await paintArticleCover(db.client, job())).toEqual({ status: 'skipped', reason: 'superseded' })
    expect((db.row().hero_image as Row).status).toBe('failed')
  })
})

describe('paintArticleBodyImages', () => {
  async function coverDone(db: ReturnType<typeof makeDb>) {
    await claimArticlePictures(db.client, job())
    await paintArticleCover(db.client, job())
  }

  it('threads the in-body pictures from the CITED set and releases approval', async () => {
    const db = makeDb({ content_outputs: [articleRow({ status: 'generating' })], runs: RUNS })
    await coverDone(db)

    expect(await paintArticleBodyImages(db.client, job())).toEqual({ status: 'done', count: 2 })

    expect(generateBodyImages).toHaveBeenCalledTimes(1)
    const args = vi.mocked(generateBodyImages).mock.calls[0][0]
    expect(args.rowId).toBe(CO_ID)
    expect(args.runId).toBe(RUN_ID)
    expect(args.sources).toEqual([expect.objectContaining({ url: 'https://example.com/a' })])
    expect(args.heroImageUrl).toBeNull() // an AI cover: no source photo to keep out of the body
    const hero = db.row().hero_image as Row
    expect(hero).toMatchObject({ status: 'completed', body_images: 'done', body_image_count: 2 })
    expect(articlePicturesPending(hero)).toBe(false)
  })

  it('never runs the in-body pass twice', async () => {
    const db = makeDb({ content_outputs: [articleRow({ status: 'generating' })], runs: RUNS })
    await coverDone(db)
    db.row().hero_image = { ...(db.row().hero_image as Row), body_images_started_at: '2026-09-27T10:01:00.000Z' }

    expect(await paintArticleBodyImages(db.client, job())).toEqual({ status: 'skipped', reason: 'interrupted' })
    expect(generateBodyImages).not.toHaveBeenCalled()
  })

  it('records a thrown pass as `failed`, which does not hold approval', async () => {
    vi.mocked(generateBodyImages).mockRejectedValueOnce(new Error('embeddings down'))
    const db = makeDb({ content_outputs: [articleRow({ status: 'generating' })], runs: RUNS })
    await coverDone(db)

    expect(await paintArticleBodyImages(db.client, job())).toEqual({ status: 'failed', error: 'embeddings down' })
    expect(articlePicturesPending(db.row().hero_image)).toBe(false)
  })
})

describe('markArticlePicturesNotStarted', () => {
  it('marks an unclaimed cover failed, visibly', async () => {
    const db = makeDb({ content_outputs: [articleRow({ status: 'generating' })] })
    await markArticlePicturesNotStarted(db.client, CO_ID)
    expect(db.row().hero_image).toEqual({
      status: 'failed',
      error: 'The cover picture could not be started. The article is complete without it.',
    })
  })

  it('leaves a cover some job already owns', async () => {
    const db = makeDb({ content_outputs: [articleRow({ status: 'generating', paint_claim: TOKEN })] })
    await markArticlePicturesNotStarted(db.client, CO_ID)
    expect((db.row().hero_image as Row).status).toBe('generating')
  })
})

describe('sweepStuckArticlePictures', () => {
  const NOW = new Date('2026-09-27T12:00:00.000Z')

  it('fails a cover stuck on `generating` past the limit, and leaves a fresh one alone', async () => {
    const db = makeDb({
      content_outputs: [
        articleRow({ status: 'generating', paint_claim: TOKEN }, { id: 'stuck', created_at: '2026-09-27T11:40:00.000Z' }),
        articleRow({ status: 'generating' }, { id: 'fresh', created_at: '2026-09-27T11:55:00.000Z' }),
        articleRow({ status: 'completed', image_url: 'https://x/h.png' }, { id: 'done', created_at: '2026-01-01T00:00:00.000Z' }),
      ],
    })

    const summary = await sweepStuckArticlePictures(db.client, NOW)

    expect(summary).toMatchObject({ coversScanned: 1, coversFailed: 1 })
    expect(db.row('stuck').hero_image).toMatchObject({ status: 'failed', error: COVER_TIMED_OUT_ERROR, paint_claim: TOKEN })
    expect(articlePicturesPending(db.row('stuck').hero_image)).toBe(false)
    expect((db.row('fresh').hero_image as Row).status).toBe('generating')
    expect(db.row('done').hero_image).toEqual({ status: 'completed', image_url: 'https://x/h.png' })
  })

  it('fails in-body pictures stuck on `pending`, keeping the finished cover', async () => {
    const db = makeDb({
      content_outputs: [
        articleRow(
          { status: 'completed', image_url: 'https://x/h.png', body_images: 'pending' },
          { id: 'body-stuck', created_at: '2026-09-27T11:30:00.000Z' },
        ),
      ],
    })

    const summary = await sweepStuckArticlePictures(db.client, NOW)

    expect(summary).toMatchObject({ bodiesScanned: 1, bodiesFailed: 1 })
    expect(db.row('body-stuck').hero_image).toMatchObject({
      status: 'completed',
      image_url: 'https://x/h.png',
      body_images: 'failed',
    })
    expect(articlePicturesPending(db.row('body-stuck').hero_image)).toBe(false)
  })
})
