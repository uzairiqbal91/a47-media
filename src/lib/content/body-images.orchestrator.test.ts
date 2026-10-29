import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * Beta test of the full `generateBodyImages` orchestrator — the piece the pure-function unit tests
 * don't touch. Only the IO boundaries are mocked (embeddings, source-photo download, AI render,
 * watermark, storage/DB); the real splitting, ranking-consumption, source-once dedup, AI fallback,
 * markdown assembly, and content write-back all run.
 */

vi.mock('@/lib/ai/embeddings', () => ({ generateEmbeddings: vi.fn() }))
vi.mock('@/lib/content/source-image', () => ({ extractSourceImageUrl: vi.fn() }))
vi.mock('@/lib/content/source-photo-validation', () => ({ fetchUsableSourcePhoto: vi.fn() }))
vi.mock('@/lib/content/hero-image', () => ({
  SOURCE_HERO_MODEL: 'source-photo',
  cropSourceBufferToHero: vi.fn(async () => new Uint8Array([1, 2, 3])),
  // Must mirror the REAL return shape — `renderHeroImageBytes` resolves `{ bytes, mimeType, model }`.
  // Omitting `model` is a type error the repo-wide `next build` check fails on, and a mock that has
  // drifted from its subject proves nothing about production.
  renderHeroImageBytes: vi.fn(async () => ({
    bytes: new Uint8Array([9, 9, 9]),
    mimeType: 'image/png' as const,
    model: 'seedream' as const,
  })),
  applyHeroWatermark: vi.fn(async (b: Uint8Array) => b),
}))

import { generateEmbeddings } from '@/lib/ai/embeddings'
import { extractSourceImageUrl } from '@/lib/content/source-image'
import { fetchUsableSourcePhoto } from '@/lib/content/source-photo-validation'
import { renderHeroImageBytes } from '@/lib/content/hero-image'
import { generateBodyImages } from './body-images'
import type { Source } from './sources'
import type { WatermarkConfig } from '@/lib/brand/watermark-defaults'

const mockedEmbed = vi.mocked(generateEmbeddings)
const mockedExtract = vi.mocked(extractSourceImageUrl)
const mockedFetchUsable = vi.mocked(fetchUsableSourcePhoto)
const mockedRenderAI = vi.mocked(renderHeroImageBytes)

const WATERMARK: WatermarkConfig = {
  enabled: true,
  text: 'A47 Test',
  barColor: '#FFFFFF',
  barOpacity: 0.85,
  textColor: '#626060',
}

/** A paragraph of exactly 100 words, tagged so we can locate it in the rebuilt body. */
const para = (tag: string) => Array.from({ length: 100 }, (_, i) => `${tag}${i}`).join(' ')

/** 5×100-word paragraphs → splits into 3 chunks (p0+p1, p2+p3, p4) → hero + 2 body images. */
const FIVE_PARA = ['p0_', 'p1_', 'p2_', 'p3_', 'p4_'].map(para).join('\n\n')

const SOURCES: Source[] = [
  { url: 'https://a.com/article', title: 'Alpha story', source_name: 'Alpha' },
  { url: 'https://b.com/article', title: 'Bravo story', source_name: 'Bravo' },
]

/**
 * A fake Supabase client capturing the storage uploads and the content update.
 *
 * `opts` exists so the double can FAIL: a test double that always succeeds cannot exercise the
 * failure handling it is supposed to cover (see
 * `docs/solutions/conventions/a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md`).
 * `stored` is what the pre-write CAS re-read observes — pass a DIFFERENT body than the one handed to
 * `generateBodyImages` to simulate a concurrent operator edit landing mid-pass.
 */
function makeClient(
  /** What the row holds when the pre-write CAS re-read runs — normally the same content passed in. */
  stored: unknown,
  opts: {
    uploadError?: string
    updateError?: string
    isCurrent?: boolean
    /** Simulate an UPDATE that matched no row: PostgREST reports that as `error: null`. */
    updateMatchesNoRow?: boolean
  } = {},
) {
  const uploads: string[] = []
  let updatedContent: unknown = undefined
  const client = {
    storage: {
      from: () => ({
        upload: vi.fn(async (path: string) => {
          if (opts.uploadError) return { error: { message: opts.uploadError } }
          uploads.push(path)
          return { error: null }
        }),
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn/${path}` } }),
      }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: vi.fn(async () => ({
            data: { content: stored, is_current: opts.isCurrent ?? true },
            error: null,
          })),
        }),
      }),
      update: (obj: { content: unknown }) => ({
        eq: () => ({
          eq: () => ({
            select: vi.fn(async () => {
              if (opts.updateError) return { data: null, error: { message: opts.updateError } }
              if (opts.updateMatchesNoRow) return { data: [], error: null }
              updatedContent = obj.content
              return { data: [{ id: 'row-1' }], error: null }
            }),
          }),
        }),
      }),
    }),
  }
  return { client: client as never, uploads, getUpdated: () => updatedContent }
}

beforeEach(() => {
  mockedEmbed.mockReset()
  mockedExtract.mockReset()
  mockedFetchUsable.mockReset()
  mockedRenderAI.mockReset()
  mockedRenderAI.mockResolvedValue({ bytes: new Uint8Array([9, 9, 9]), mimeType: 'image/png', model: 'seedream' })
})

describe('generateBodyImages orchestrator (beta)', () => {
  it('threads two source photos into a 3-chunk article, one per non-hero paragraph', async () => {
    // Ranking: body chunk[1] → source 0, body chunk[2] → source 1 (2 chunks + 2 sources = 4 vecs).
    mockedEmbed.mockResolvedValue([
      [1, 0], // chunk a (idx 1)
      [0, 1], // chunk b (idx 2)
      [1, 0], // source 0
      [0, 1], // source 1
    ])
    mockedExtract.mockImplementation(async (url: string) =>
      url.includes('a.com') ? 'https://a.com/og.jpg' : 'https://b.com/og.jpg',
    )
    mockedFetchUsable.mockResolvedValue(Buffer.from('photo')) // both sources have usable photos

    const { client, uploads, getUpdated } = makeClient({ content: { body: FIVE_PARA } })
    const result = await generateBodyImages({
      content: { content: { body: FIVE_PARA } },
      sources: SOURCES,
      watermark: WATERMARK,
      title: 'Markets move',
      visualBrief: 'palette #ff0000 #000000; urgent; documentary available light',
      runId: 'RUN1',
      rowId: 'row-1',
      client,
    })

    expect(result).toEqual({ updated: true, bodyImageCount: 2 })
    // Two images uploaded, keyed by their chunk index (1 and 2); hero (chunk 0) is untouched here.
    // The uploads run in parallel, so they can finish in either order (ENG-1768).
    expect([...uploads].sort()).toEqual(['RUN1/body-1.png', 'RUN1/body-2.png'])

    const body = getUpdated() as { content: { body: string } }
    const md = body.content.body
    // Both image URLs embedded…
    expect(md).toContain('![](https://cdn/RUN1/body-1.png)')
    expect(md).toContain('![](https://cdn/RUN1/body-2.png)')
    // …each placed BEFORE the paragraph it introduces, and the first paragraph (hero's) has none.
    expect(md.indexOf('p0_0')).toBeLessThan(md.indexOf('body-1.png'))
    expect(md.indexOf('body-1.png')).toBeLessThan(md.indexOf('p2_0'))
    expect(md.indexOf('body-2.png')).toBeLessThan(md.indexOf('p4_0'))
    // No AI fallback needed — both were real source photos.
    expect(mockedRenderAI).not.toHaveBeenCalled()
  })

  it('never reuses the hero photo for a body paragraph (dedup against the hero)', async () => {
    // chunk a (idx 1) ranks source 0 first; chunk b (idx 2) ranks source 1 first.
    mockedEmbed.mockResolvedValue([
      [1, 0], // chunk a
      [0, 1], // chunk b
      [1, 0], // source 0
      [0, 1], // source 1
    ])
    mockedExtract.mockImplementation(async (url: string) =>
      url.includes('a.com') ? 'https://a.com/og.jpg' : 'https://b.com/og.jpg',
    )
    mockedFetchUsable.mockResolvedValue(Buffer.from('photo'))

    const { client, uploads } = makeClient({ content: { body: FIVE_PARA } })
    const result = await generateBodyImages({
      content: { content: { body: FIVE_PARA } },
      sources: SOURCES,
      watermark: WATERMARK,
      heroImageUrl: 'https://a.com/og.jpg', // the hero already used source 0's og:image
      title: 'Markets move',
      runId: 'RUNH',
      rowId: 'row-h',
      client,
    })

    expect(result.updated).toBe(true)
    expect(result.bodyImageCount).toBe(2)
    // The hero's photo (a.com) is skipped before we ever try to download it…
    expect(mockedFetchUsable).not.toHaveBeenCalledWith('https://a.com/og.jpg')
    // …chunk a falls to source 1 (b.com); chunk b has no fresh source left → one AI render.
    expect(mockedRenderAI).toHaveBeenCalledTimes(1)
    expect(uploads.sort()).toEqual(['RUNH/body-1.png', 'RUNH/body-2.png'])
  })

  it('tolerates a differently-formatted hero URL (protocol/slash/query normalization)', async () => {
    mockedEmbed.mockResolvedValue([
      [1, 0],
      [0, 1],
      [1, 0],
      [0, 1],
    ])
    mockedExtract.mockImplementation(async (url: string) =>
      url.includes('a.com') ? 'https://a.com/og.jpg' : 'https://b.com/og.jpg',
    )
    mockedFetchUsable.mockResolvedValue(Buffer.from('photo'))

    const { client } = makeClient({ content: { body: FIVE_PARA } })
    await generateBodyImages({
      content: { content: { body: FIVE_PARA } },
      sources: SOURCES,
      watermark: WATERMARK,
      // Same image, noisier URL: http, trailing slash, cache-buster query, upper-cased host.
      heroImageUrl: 'http://A.com/og.jpg/?w=1200',
      title: 'Markets move',
      runId: 'RUNN',
      rowId: 'row-n',
      client,
    })

    // Normalized to the same key, so the hero photo is still skipped.
    expect(mockedFetchUsable).not.toHaveBeenCalledWith('https://a.com/og.jpg')
  })

  it('uses each source photo at most once, falling back to AI for the second chunk', async () => {
    // Both body chunks rank source 0 first; source 0 has a usable photo, source 1 does not.
    mockedEmbed.mockResolvedValue([
      [1, 0],
      [1, 0],
      [1, 0],
      [0, 1],
    ])
    mockedExtract.mockImplementation(async (url: string) =>
      url.includes('a.com') ? 'https://a.com/og.jpg' : 'https://b.com/og.jpg',
    )
    mockedFetchUsable.mockImplementation(async (url: string) =>
      url.includes('a.com') ? Buffer.from('photo') : null,
    )

    const { client, uploads } = makeClient({ content: { body: FIVE_PARA } })
    const result = await generateBodyImages({
      content: { content: { body: FIVE_PARA } },
      sources: SOURCES,
      watermark: WATERMARK,
      title: 'Markets move',
      runId: 'RUN2',
      rowId: 'row-2',
      client,
    })

    expect(result.updated).toBe(true)
    expect(result.bodyImageCount).toBe(2)
    expect(uploads.sort()).toEqual(['RUN2/body-1.png', 'RUN2/body-2.png'])
    // Source 0's photo used once; the second chunk fell back to a single AI render.
    expect(mockedRenderAI).toHaveBeenCalledTimes(1)
  })

  it('preserves an appended Sources: footnote and never puts an image in front of it', async () => {
    mockedEmbed.mockResolvedValue([
      [1, 0],
      [0, 1],
      [1, 0],
      [0, 1],
    ])
    mockedExtract.mockResolvedValue('https://a.com/og.jpg')
    mockedFetchUsable.mockResolvedValue(Buffer.from('photo'))

    const footnote = '\n\n---\nSources:\n1. Alpha — https://a.com/article'
    const { client, getUpdated } = makeClient({ content: { body: FIVE_PARA + footnote } })
    await generateBodyImages({
      content: { content: { body: FIVE_PARA + footnote } },
      sources: SOURCES,
      watermark: WATERMARK,
      title: 'T',
      runId: 'RUN3',
      rowId: 'row-3',
      client,
    })

    const md = (getUpdated() as { content: { body: string } }).content.body
    expect(md).toContain('Sources:')
    // The footnote stays at the very end — after the last image and paragraph.
    expect(md.indexOf('body-2.png')).toBeLessThan(md.indexOf('Sources:'))
    expect(md.lastIndexOf('![]')).toBeLessThan(md.indexOf('Sources:'))

    // The SEPARATOR, not just the ordering. A single `\n` before the `---` rule is read by CommonMark
    // as a SETEXT H2 underline: the closing paragraph silently becomes a headline and the rule
    // disappears, taking STRUCTURAL_SOURCES_MARKER (which the WordPress publish path reads) with it.
    // Every assertion above is satisfied by that corrupted output, which is why this one exists.
    expect(md).toContain('\n\n---\nSources:')
    expect(md).not.toMatch(/[^\n]\n---\nSources:/)
    // And the last prose paragraph is still prose, still immediately before the rule.
    expect(md).toContain(`p4_99\n\n---\nSources:`)
  })

  it('does NOT overwrite a body an operator edited while images were generating', async () => {
    mockedEmbed.mockResolvedValue([
      [1, 0],
      [0, 1],
      [1, 0],
      [0, 1],
    ])
    mockedExtract.mockResolvedValue('https://a.com/og.jpg')
    mockedFetchUsable.mockResolvedValue(Buffer.from('photo'))

    // The row now holds a DIFFERENT body than the one the chunks were computed from — a concurrent
    // edit-text save landed during the pass. The blind write would silently revert it.
    const { client, uploads, getUpdated } = makeClient({
      content: { body: `${FIVE_PARA}\n\nAn operator added this sentence.` },
    })
    const result = await generateBodyImages({
      content: { content: { body: FIVE_PARA } },
      sources: SOURCES,
      watermark: WATERMARK,
      title: 'T',
      runId: 'RUNCAS',
      rowId: 'row-cas',
      client,
    })

    expect(result).toEqual({ updated: false, bodyImageCount: 0 })
    expect(getUpdated()).toBeUndefined() // no write reached the row at all
    // The images were still rendered/uploaded before the conflict was detected — that is fine and
    // costs only storage; what must never happen is the content overwrite.
    expect(uploads.length).toBeGreaterThan(0)
  })

  it('does not write when the row is no longer the current version', async () => {
    mockedEmbed.mockResolvedValue([
      [1, 0],
      [0, 1],
      [1, 0],
      [0, 1],
    ])
    mockedExtract.mockResolvedValue('https://a.com/og.jpg')
    mockedFetchUsable.mockResolvedValue(Buffer.from('photo'))

    const { client, getUpdated } = makeClient({ content: { body: FIVE_PARA } }, { isCurrent: false })
    const result = await generateBodyImages({
      content: { content: { body: FIVE_PARA } },
      sources: SOURCES,
      watermark: WATERMARK,
      title: 'T',
      runId: 'RUNSUP',
      rowId: 'row-sup',
      client,
    })

    expect(result).toEqual({ updated: false, bodyImageCount: 0 })
    expect(getUpdated()).toBeUndefined()
  })

  it('preserves a concurrent write to a SIBLING field of the same content blob', async () => {
    mockedEmbed.mockResolvedValue([
      [1, 0],
      [0, 1],
      [1, 0],
      [0, 1],
    ])
    mockedExtract.mockResolvedValue('https://a.com/og.jpg')
    mockedFetchUsable.mockResolvedValue(Buffer.from('photo'))

    // The body is unchanged (so the CAS check passes) but another writer — the compliance gate
    // injects a disclaimer exactly like this — added a sibling key. Building the write payload from
    // the stale snapshot would silently drop it.
    const { client, getUpdated } = makeClient({
      content: { body: FIVE_PARA, disclaimer: 'Capital at risk.' },
    })
    const result = await generateBodyImages({
      content: { content: { body: FIVE_PARA } },
      sources: SOURCES,
      watermark: WATERMARK,
      title: 'T',
      runId: 'RUNSIB',
      rowId: 'row-sib',
      client,
    })

    expect(result.updated).toBe(true)
    const written = getUpdated() as { content: { body: string; disclaimer?: string } }
    expect(written.content.disclaimer).toBe('Capital at risk.') // sibling survived
    expect(written.content.body).toContain('![](https://cdn/RUNSIB/body-1.png)') // and the body was still illustrated
  })

  it('reports not-updated when the update matches no current row', async () => {
    mockedEmbed.mockResolvedValue([
      [1, 0],
      [0, 1],
      [1, 0],
      [0, 1],
    ])
    mockedExtract.mockResolvedValue('https://a.com/og.jpg')
    mockedFetchUsable.mockResolvedValue(Buffer.from('photo'))

    // PostgREST reports a zero-row UPDATE as `error: null`. Without inspecting the returned rows the
    // `is_current` predicate failing would be logged as a successful write.
    const { client } = makeClient({ content: { body: FIVE_PARA } }, { updateMatchesNoRow: true })
    const result = await generateBodyImages({
      content: { content: { body: FIVE_PARA } },
      sources: SOURCES,
      watermark: WATERMARK,
      title: 'T',
      runId: 'RUNZERO',
      rowId: 'row-zero',
      client,
    })

    expect(result).toEqual({ updated: false, bodyImageCount: 0 })
  })

  it('reports not-updated when the final content write fails', async () => {
    mockedEmbed.mockResolvedValue([
      [1, 0],
      [0, 1],
      [1, 0],
      [0, 1],
    ])
    mockedExtract.mockResolvedValue('https://a.com/og.jpg')
    mockedFetchUsable.mockResolvedValue(Buffer.from('photo'))

    const { client } = makeClient(
      { content: { body: FIVE_PARA } },
      { updateError: 'row is locked' },
    )
    const result = await generateBodyImages({
      content: { content: { body: FIVE_PARA } },
      sources: SOURCES,
      watermark: WATERMARK,
      title: 'T',
      runId: 'RUNERR',
      rowId: 'row-err',
      client,
    })

    expect(result).toEqual({ updated: false, bodyImageCount: 0 })
  })

  it('skips a chunk whose upload fails rather than aborting the whole pass', async () => {
    mockedEmbed.mockResolvedValue([
      [1, 0],
      [0, 1],
      [1, 0],
      [0, 1],
    ])
    mockedExtract.mockResolvedValue('https://a.com/og.jpg')
    mockedFetchUsable.mockResolvedValue(Buffer.from('photo'))

    const { client, getUpdated } = makeClient(
      { content: { body: FIVE_PARA } },
      { uploadError: 'storage unavailable' },
    )
    const result = await generateBodyImages({
      content: { content: { body: FIVE_PARA } },
      sources: SOURCES,
      watermark: WATERMARK,
      title: 'T',
      runId: 'RUNUP',
      rowId: 'row-up',
      client,
    })

    // Every image failed to upload → nothing to embed → the body is left exactly as it was.
    expect(result).toEqual({ updated: false, bodyImageCount: 0 })
    expect(getUpdated()).toBeUndefined()
  })

  it('is a no-op for a short single-chunk article (hero alone satisfies the ratio)', async () => {
    const { client, uploads } = makeClient({ content: { body: para('only_') } })
    const result = await generateBodyImages({
      content: { content: { body: para('only_') } }, // 100 words → 1 chunk
      sources: SOURCES,
      watermark: WATERMARK,
      title: 'T',
      runId: 'RUN4',
      rowId: 'row-4',
      client,
    })
    expect(result).toEqual({ updated: false, bodyImageCount: 0 })
    expect(uploads).toHaveLength(0)
    expect(mockedEmbed).not.toHaveBeenCalled()
  })

  it('leaves the body unchanged when there is no resolvable article body', async () => {
    const { client, uploads } = makeClient('CAROUSEL_FORMAT')
    const result = await generateBodyImages({
      content: 'CAROUSEL_FORMAT', // a format sentinel, not a text body
      sources: SOURCES,
      watermark: WATERMARK,
      title: 'T',
      runId: 'RUN5',
      rowId: 'row-5',
      client,
    })
    expect(result).toEqual({ updated: false, bodyImageCount: 0 })
    expect(uploads).toHaveLength(0)
  })
})
