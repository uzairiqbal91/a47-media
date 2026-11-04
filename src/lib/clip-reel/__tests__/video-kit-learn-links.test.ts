// @vitest-environment node
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/clip-reel/fetch-instagram-clip', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/clip-reel/fetch-instagram-clip')>()), recordApifyCost: vi.fn(async () => undefined) }))

import type { ReferenceSlideAnalysis } from '@/lib/content/eval/carousel-reference-analysis'
import { learnVideoKitFromLinks } from '../video-kit-learn-links'
import { kitFromPages } from '../video-kit-learn'

const ev = { source: 'vision_classification' as const, confidence: 0.9 }
const page = (mediaY: number): ReferenceSlideAnalysis => ({
  version: 1, position: 2, status: 'analysed', slideType: 'image_text_split', warnings: [],
  components: [
    { role: 'media', box: { x: 0, y: mediaY, width: 1, height: 0.45 }, evidence: ev },
    { role: 'headline', box: { x: 0.05, y: 0.05, width: 0.9, height: 0.12 }, evidence: ev, typography: { family: 'sans', sizePx: 60, weight: 800, lineHeight: 1.1, letterSpacingEm: 0, color: '#ffffff' } },
  ],
})
const cover: ReferenceSlideAnalysis = { version: 1, position: 1, status: 'analysed', slideClass: 'cover', slideType: 'full_bleed_overlay', warnings: [], components: [
  { role: 'media', box: { x: 0, y: 0, width: 1, height: 1 }, evidence: ev },
  { role: 'headline', box: { x: 0.03, y: 0.66, width: 0.94, height: 0.25 }, evidence: ev, uppercase: true, typography: { family: 'sans', sizePx: 72, weight: 800, lineHeight: 1.05, letterSpacingEm: 0, color: '#ffffff' } },
] }
const end: ReferenceSlideAnalysis = { version: 1, position: 6, status: 'analysed', slideClass: 'closing', slideType: 'cta', warnings: [], components: [
  { role: 'headline', box: { x: 0.1, y: 0.35, width: 0.8, height: 0.15 }, evidence: ev, typography: { family: 'serif', sizePx: 90, weight: 400, lineHeight: 1, letterSpacingEm: 0, color: '#ffffff' } },
] }

describe('a look from several example pages (ENG-1274 part 2)', () => {
  it('agrees on the video box across pages, and learns the cover and the last page too', () => {
    const learned = kitFromPages({ format: 'carousel', ground: '#000000', inside: [page(0.3), page(0.36), page(0.33)], cover, end })
    if (!learned.ok) throw new Error(learned.reason)
    expect(learned.kit.pages.inside!.media!.box.y).toBe(0.33) // the median
    expect(learned.kit.pages.cover!.texts.find((t) => t.content === 'headline')).toMatchObject({ case: 'upper', sizePx: 72 })
    expect(learned.kit.pages.end!.texts.find((t) => t.content === 'cta_title')).toMatchObject({ family: 'serif' })
    expect(learned.notes.join(' ')).toMatch(/Learned from 3 pages/)
  })
})

type Row = Record<string, unknown>
function fake(row: Row) {
  return {
    from: () => {
      let patch: Row | null = null
      const chain: Record<string, unknown> = {
        select: () => chain,
        update: (p: Row) => { patch = p; return chain },
        eq: (c: string, v: unknown) => { if (c === 'status' && row.status !== v) patch = null; return chain },
        maybeSingle: async () => ({ data: row, error: null }),
        then: (resolve: (v: unknown) => unknown) => { if (patch) Object.assign(row, patch); return resolve({ error: null }) },
      }
      return chain
    },
  }
}

describe('learning from example links', () => {
  it('reads each carousel post, names the ones it cannot read, and saves the look waiting for a check', async () => {
    const png = (await sharp({ create: { width: 108, height: 135, channels: 3, background: '#000000' } }).png().toBuffer()).toString('base64')
    const slides = [1, 2, 3, 4].map((index) => ({ index, kind: 'image' as const, url: `https://cdn/x${index}.jpg` }))
    const row: Row = { id: 's1', client_workspace_id: 'ws', format: 'carousel', status: 'learning', examples: [{ url: 'https://www.instagram.com/p/A/' }, { url: 'https://www.instagram.com/p/B/' }, { url: 'https://www.instagram.com/p/C/' }] }
    const result = await learnVideoKitFromLinks(fake(row) as never, 's1', 'u1', {
      resolvePost: (async (url: string) => (url.endsWith('/C/') ? null : { imageUrl: '', slides })) as never,
      downloadImage: async () => ({ base64: png, mime: 'image/png' }),
      analyse: (async ({ position }: { position: number }) => (position === 1 ? cover : position === 4 ? end : page(0.3))) as never,
    })
    expect(result).toBe('ready')
    expect(row.status).toBe('ready')
    expect((row.examples as Array<{ url: string; error?: string }>)[2].error).toMatch(/could not be read/)
    expect((row.kit as { pages: { inside: { media: unknown } } }).pages.inside.media).toBeTruthy()
  })

  it('records each vision read in the cost ledger and on the video\'s cost record (ENG-1281)', async () => {
    const png = (await sharp({ create: { width: 108, height: 135, channels: 3, background: '#000000' } }).png().toBuffer()).toString('base64')
    const slides = [1, 2, 3].map((index) => ({ index, kind: 'image' as const, url: `https://cdn/x${index}.jpg` }))
    const row: Row = { id: 's1', client_workspace_id: 'ws', format: 'carousel', status: 'learning', examples: [{ url: 'https://www.instagram.com/p/A/' }] }
    const ledger: Row[] = []
    const service = { from: (table: string) => (table === 'workspace_cost_ledger' ? { insert: async (r: Row) => { ledger.push(r); return { error: null } } } : fake(row).from()) }
    const costRefs: Array<{ externalId: string | null; recorded: boolean }> = []
    let n = 0
    await learnVideoKitFromLinks(service as never, 's1', 'u1', {
      resolvePost: (async () => ({ imageUrl: '', slides })) as never,
      downloadImage: async () => ({ base64: png, mime: 'image/png' }),
      analyse: (async ({ position, onCompletion }: { position: number; onCompletion?: (c: unknown) => Promise<void> }) => {
        await onCompletion?.({ content: '{}', costUsd: 0.002, requestId: `gen-${++n}` })
        return position === 1 ? cover : position === 3 ? end : page(0.3)
      }) as never,
    }, 1, costRefs as never)
    expect(ledger).toHaveLength(3)
    expect(ledger[0]).toMatchObject({ client_workspace_id: 'ws', operation: 'video_style_learn', provider: 'openrouter', cost_usd: 0.002 })
    expect(costRefs.map((c) => c.recorded)).toEqual([true, true, true])
  })

  it('ENG-1890 — a look from a chat reference takes the brand\'s colours; a brand\'s own examples keep theirs', async () => {
    const png = (await sharp({ create: { width: 108, height: 135, channels: 3, background: '#a79f8f' } }).png().toBuffer()).toString('base64')
    const slides = [1, 2, 3].map((index) => ({ index, kind: 'image' as const, url: `https://cdn/x${index}.jpg` }))
    const deps = {
      resolvePost: (async () => ({ imageUrl: '', slides })) as never,
      downloadImage: async () => ({ base64: png, mime: 'image/png' }),
      analyse: (async ({ position }: { position: number }) => (position === 1 ? cover : position === 3 ? end : page(0.3))) as never,
    }
    const chat: Row = { id: 's1', client_workspace_id: 'ws', format: 'carousel', status: 'learning', origin: 'chat_reference', examples: [{ url: 'https://www.instagram.com/p/A/' }] }
    expect(await learnVideoKitFromLinks(fake(chat) as never, 's1', 'u1', deps, 1)).toBe('ready')
    const chatPages = (chat.kit as { pages: Record<string, { background: { colours: string[] } }> }).pages
    for (const page of Object.values(chatPages)) expect(page.background.colours.every((colour) => colour === 'ground')).toBe(true)
    expect(String(chat.description)).toContain("Colours are the brand's own")

    const own: Row = { id: 's1', client_workspace_id: 'ws', format: 'carousel', status: 'learning', origin: 'learned', examples: [{ url: 'https://www.instagram.com/p/A/' }] }
    expect(await learnVideoKitFromLinks(fake(own) as never, 's1', 'u1', deps, 1)).toBe('ready')
    const ownInside = (own.kit as { pages: { inside: { background: { colours: string[] } } } }).pages.inside
    expect(ownInside.background.colours[0]).toMatch(/^#/)
  })

  it('fails plainly when fewer than 2 examples can be read', async () => {
    const row: Row = { id: 's1', client_workspace_id: 'ws', format: 'carousel', status: 'learning', examples: [{ url: 'https://www.instagram.com/p/A/' }, { url: 'https://www.instagram.com/p/B/' }] }
    expect(await learnVideoKitFromLinks(fake(row) as never, 's1', 'u1', { resolvePost: (async () => null) as never })).toBe('failed')
    expect(row.error).toMatch(/Only 0 of 2 examples could be read/)
  })

  it('says to try again when the reader is down, never that the examples are bad', async () => {
    const png = (await sharp({ create: { width: 108, height: 135, channels: 3, background: '#000000' } }).png().toBuffer()).toString('base64')
    const slides = [1, 2, 3].map((index) => ({ index, kind: 'image' as const, url: `https://cdn/x${index}.jpg` }))
    const down: ReferenceSlideAnalysis = { version: 1, position: 2, status: 'analysis_failed', slideType: 'unknown', components: [], warnings: ['vision_unavailable'] } as never
    const row: Row = { id: 's1', client_workspace_id: 'ws', format: 'carousel', status: 'learning', examples: [{ url: 'https://www.instagram.com/p/A/' }, { url: 'https://www.instagram.com/p/B/' }] }
    expect(await learnVideoKitFromLinks(fake(row) as never, 's1', 'u1', {
      resolvePost: (async () => ({ imageUrl: '', slides })) as never,
      downloadImage: async () => ({ base64: png, mime: 'image/png' }),
      analyse: (async () => down) as never,
    })).toBe('failed')
    expect(row.error).toMatch(/Try again in a minute/)
  })
})

describe('ENG-1895 — an example reel is looked at again when its first frame shows no headline', () => {
  const reelPage = (withHeadline: boolean): ReferenceSlideAnalysis => ({
    version: 1, position: 1, status: 'analysed', slideType: 'image_text_split', warnings: [],
    components: [
      { role: 'media', box: { x: 0, y: 0, width: 1, height: 0.56 }, evidence: ev },
      ...(withHeadline ? [{ role: 'headline' as const, box: { x: 0.1, y: 0.62, width: 0.8, height: 0.09 }, evidence: ev, typography: { family: 'serif' as const, sizePx: 36, weight: 700, lineHeight: 1.25, letterSpacingEm: 0, color: '#111111' } }] : []),
    ],
  })
  const reelDeps = async (headlineAt: number | null) => {
    const png = await sharp({ create: { width: 108, height: 192, channels: 3, background: '#a79f8f' } }).png().toBuffer()
    const asked: number[] = []
    let analysed = 0
    return {
      asked,
      analysedCount: () => analysed,
      deps: {
        acquire: (async () => ({ ok: true, path: '/tmp/reel.mp4' })) as never,
        frameOf: async (_path: string, _dir: string, seconds?: number) => { asked.push(seconds ?? -1); return png },
        analyse: (async () => { analysed += 1; return reelPage(headlineAt !== null && asked[asked.length - 1] >= headlineAt) }) as never,
      },
    }
  }
  const row = (): Row => ({ id: 's1', client_workspace_id: 'ws', format: 'reel', status: 'learning', origin: 'chat_reference', examples: [{ url: 'https://www.instagram.com/reel/DekPREdyIqQ/' }] })

  it('a headline from the first frame: one read, as before', async () => {
    const r = row()
    const t = await reelDeps(1.5)
    expect(await learnVideoKitFromLinks(fake(r) as never, 's1', 'u1', t.deps, 1)).toBe('ready')
    expect(t.asked).toEqual([1.5])
    expect(t.analysedCount()).toBe(1)
  })

  it('a headline that comes on later: the next frames are read until one shows it', async () => {
    const r = row()
    const t = await reelDeps(4)
    expect(await learnVideoKitFromLinks(fake(r) as never, 's1', 'u1', t.deps, 1)).toBe('ready')
    expect(t.asked).toEqual([1.5, 4])
    expect(r.status).toBe('ready')
  })

  it('no headline in any frame: fails with the same plain reason, after three reads at most', async () => {
    const r = row()
    const t = await reelDeps(null)
    expect(await learnVideoKitFromLinks(fake(r) as never, 's1', 'u1', t.deps, 1)).toBe('failed')
    expect(t.asked).toEqual([1.5, 4, 7])
    expect(String(r.error)).toMatch(/No headline was found/)
  })
})
