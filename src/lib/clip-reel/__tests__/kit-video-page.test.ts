// @vitest-environment node
/**
 * ENG-1287 (V12 M1) — one video page of a style, shared by chat and the morning: each clip cropped
 * into the page's video box, the words heard laid end to end across the clips, the still kept only
 * where the page has a box for it.
 */
import { describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ compose: vi.fn(), render: vi.fn() }))
vi.mock('../render-kit-page', async (orig) => ({ ...(await orig<typeof import('../render-kit-page')>()), renderKitPage: m.render }))
vi.mock('../compose-kit-page', async (orig) => ({ ...(await orig<typeof import('../compose-kit-page')>()), composeKitVideo: m.compose }))

import { clipWordRowsOnPage, renderKitVideoPage } from '../kit-video-page'

const box = { x: 0, y: 600, width: 1080, height: 600 }
const clip = (path: string, start: number, end: number) => ({ path, startSeconds: start, endSeconds: end, clean: { x: 0, y: 0, width: 1920, height: 1080 }, focus: { x: 960, y: 540 }, hasAudio: true })
const base = { page: { still: { box: { x: 0, y: 0, width: 1, height: 0.3 } }, media: { box: { x: 0, y: 0.3, width: 1, height: 0.7 } }, scrims: [], rules: [], texts: [] } as never, format: 'reel' as const, colours: { accent: '#c00', ground: '#000', ink: '#fff' }, text: {} as never, logo: null, outPath: '/tmp/o.mp4', workDir: '/tmp', timeoutMs: () => 60_000 }

describe('renderKitVideoPage', () => {
  it('crops each clip into the video box, lays the words end to end, and keeps the still only with a photo', async () => {
    m.render.mockResolvedValue({ png: Buffer.alloc(1), mediaBox: box, stillBox: null, textBoxes: [], warnings: ['w'] })
    m.compose.mockResolvedValue({ seconds: 12 })
    const words = [{ text: 'hello', start: 1, end: 1.4 }]
    let heard = false
    const timeoutMs = vi.fn(() => { expect(heard).toBe(true); return 50_000 })
    const got = await renderKitVideoPage({
      ...base, still: null, clips: [clip('/a.mp4', 10, 16), clip('/b.mp4', 0, 6), clip('/c.mp4', 2, 4)], timeoutMs,
      subtitles: { kit: { show: true } as never, colours: {} as never, wordsFor: async (_c, i) => { heard = i === 2; return i === 1 ? null : words } },
    })
    expect(got).toMatchObject({ seconds: 12, warnings: ['w'] })
    // No photo: the page is drawn without its still box, and the clip fills the page (ENG-1291).
    expect(m.render.mock.calls[0][0].page.still).toBeUndefined()
    expect(m.render.mock.calls[0][0].page.media.box).toEqual({ x: 0, y: 0, width: 1, height: 1 })
    const params = m.compose.mock.calls[0][0]
    expect(params.segments.map((s: { path: string; startSeconds: number; endSeconds: number }) => [s.path, s.startSeconds, s.endSeconds])).toEqual([['/a.mp4', 10, 16], ['/b.mp4', 0, 6], ['/c.mp4', 2, 4]])
    // The encode's time limit is read only after every clip's words are heard.
    expect(timeoutMs).toHaveBeenCalledTimes(1)
    expect(params.timeoutMs).toBe(50_000)
    // A 16:9 clip fills the 9:5 box: the crop keeps the full width and the box's shape.
    expect(params.segments[0].crop.width).toBe(1920)
    expect(params.segments[0].crop.width / params.segments[0].crop.height).toBeCloseTo(1080 / 600, 1)
    // Words keep their times on the first clip; the second said nothing; the third's move by 6 + 6 s.
    expect(params.subtitles.words).toEqual([words[0], { text: 'hello', start: 13, end: 13.4 }])
    // ENG-1936 step 3 — and when they are on screen, for a cover frame without them.
    expect(got.subtitleSpans.length).toBeGreaterThan(0)
    expect(got.subtitleSpans[0].from).toBeCloseTo(1, 1)
    expect(got.subtitleSpans.at(-1)!.to).toBeGreaterThanOrEqual(13.4)
  })

  it('keeps the still box with a photo, and hears nothing without subtitles', async () => {
    m.render.mockResolvedValue({ png: Buffer.alloc(1), mediaBox: box, stillBox: { x: 0, y: 0, width: 1080, height: 500 }, textBoxes: [], warnings: [] })
    m.compose.mockClear()
    const photo = Buffer.from('jpg')
    await renderKitVideoPage({ ...base, still: photo, clips: [clip('/a.mp4', 0, 5)], subtitles: null })
    expect(m.render.mock.calls.at(-1)![0].page.still).toBeDefined()
    const params = m.compose.mock.calls[0][0]
    expect(params.still).toEqual({ image: photo, box: { x: 0, y: 0, width: 1080, height: 500 } })
    expect(params.subtitles).toBeNull()
  })

  it('a page with no video box, or no clips, is refused', async () => {
    m.render.mockResolvedValue({ png: Buffer.alloc(1), mediaBox: null, stillBox: null, textBoxes: [], warnings: [] })
    await expect(renderKitVideoPage({ ...base, still: null, clips: [clip('/a.mp4', 0, 5)], subtitles: null, label: 'page 2' })).rejects.toThrow(/page 2 has no video box/)
    m.render.mockResolvedValue({ png: Buffer.alloc(1), mediaBox: box, stillBox: null, textBoxes: [], warnings: [] })
    await expect(renderKitVideoPage({ ...base, still: null, clips: [], subtitles: null })).rejects.toThrow(/no clip/)
  })
})

describe('ENG-1294 — a clip with its own subtitles (Andre, 14 Oct)', () => {
  it('keeps them: ours are never heard or drawn for that clip, and still are for the others', async () => {
    m.render.mockResolvedValue({ png: Buffer.alloc(1), mediaBox: box, stillBox: null, textBoxes: [], warnings: [] })
    m.compose.mockResolvedValue({ seconds: 12 })
    const words = [{ text: 'hello', start: 1, end: 1.4 }]
    const wordsFor = vi.fn(async () => words)
    await renderKitVideoPage({
      ...base, still: null, clips: [{ ...clip('/own.mp4', 0, 6), ownSubtitles: true }, clip('/b.mp4', 0, 6)], timeoutMs: () => 50_000,
      subtitles: { kit: { show: true } as never, colours: {} as never, wordsFor },
    })
    expect(wordsFor).toHaveBeenCalledTimes(1)
    expect((wordsFor.mock.calls[0] as unknown[])[1]).toBe(1)
    // The second clip's words, moved past the first clip's 6 s.
    expect(m.compose.mock.calls.at(-1)?.[0].subtitles.words).toEqual([{ text: 'hello', start: 7, end: 7.4 }])
  })
})

describe('ENG-1602 — the headline kept off a clip\'s own words', () => {
  // A full-bleed 4:5 cover; a 9:16 clip whose own headline card fills its top 42% (production, 23 Oct).
  const cover = { media: { box: { x: 0, y: 0, width: 1, height: 1 }, radiusPx: 0 }, scrims: [], rules: [], texts: [] } as never
  const tall = { path: '/kt.mp4', startSeconds: 10, endSeconds: 14, clean: { x: 0, y: 0, width: 1080, height: 1920 }, focus: { x: 540, y: 960 }, hasAudio: true }

  it('finds where the clip\'s own words land on the page, through its crop', () => {
    // The 1080×1350 crop starts 284 px down the clip: the card's 806 px end at canvas row 522.
    expect(clipWordRowsOnPage(cover, 'carousel', [{ ...tall, textBands: [{ top: 0, bottom: 806 }] }])).toEqual([{ top: 0, bottom: 522 }])
    // A card shown only before this page's part of the clip is not on it; one shown during it is.
    expect(clipWordRowsOnPage(cover, 'carousel', [{ ...tall, textBands: [{ top: 0, bottom: 806, from: 0, to: 9 }] }])).toEqual([])
    expect(clipWordRowsOnPage(cover, 'carousel', [{ ...tall, textBands: [{ top: 0, bottom: 806, from: 13, to: 20 }] }])).toEqual([{ top: 0, bottom: 522 }])
    // Its own subtitles' rows count only for a clip that shows its own subtitles.
    expect(clipWordRowsOnPage(cover, 'carousel', [{ ...tall, ownSubtitleRows: [{ top: 1500, bottom: 1600 }] }])).toEqual([])
    expect(clipWordRowsOnPage(cover, 'carousel', [{ ...tall, ownSubtitles: true, ownSubtitleRows: [{ top: 1500, bottom: 1600 }] }])).toEqual([{ top: 1216, bottom: 1316 }])
    // No words of its own, or no video box: nothing to keep off.
    expect(clipWordRowsOnPage(cover, 'carousel', [tall])).toEqual([])
    expect(clipWordRowsOnPage({ scrims: [], rules: [], texts: [] } as never, 'carousel', [{ ...tall, textBands: [{ top: 0, bottom: 806 }] }])).toEqual([])
  })

  it('hands the rows to the drawing only when the caller asks (a style-matched video)', async () => {
    m.render.mockResolvedValue({ png: Buffer.alloc(1), mediaBox: { x: 0, y: 0, width: 1080, height: 1350 }, stillBox: null, textBoxes: [], warnings: [] })
    m.compose.mockResolvedValue({ seconds: 4 })
    const clips = [{ ...tall, textBands: [{ top: 0, bottom: 806 }] }]
    const page = { ...base, page: cover, format: 'carousel' as const, still: null, clips, subtitles: null }
    await renderKitVideoPage(page)
    expect(m.render.mock.calls.at(-1)![0].keepHeadlineOff).toBeUndefined()
    await renderKitVideoPage({ ...page, headlineOffClipWords: true })
    expect(m.render.mock.calls.at(-1)![0].keepHeadlineOff).toEqual([{ top: 0, bottom: 522 }])
  })
})
