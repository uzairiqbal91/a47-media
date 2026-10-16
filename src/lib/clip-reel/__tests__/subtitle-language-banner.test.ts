// @vitest-environment node
/**
 * Andre, 15 Oct (the KiniTV reel: a Malay talk in an English brand's reel) — subtitles follow the
 * brand's language, translated line by line; and they stay off the clip's own name banner.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ai/openrouter-cost-ledger', () => ({ recordOpenRouterCost: vi.fn(async () => ({ recorded: true, costUsd: 0.0004 })) }))

import { clipBandsOnTimeline, framingForBox, kitSubtitleAvoid, kitSubtitleTrack, textBandsOnCanvas } from '../compose-kit-page'
import { cleanFromBands, ownTextRows } from '../morning-kit'
import { ownTextShowing } from '../reel-watch'
import { contentLanguageOf, cueBands, speechLines, spreadLine, wordsInLanguage, type SpokenWord } from '../reel-subtitles'
import { withTextBands } from '../styled-video-planner'

const said = (text: string, start: number, step = 0.4): SpokenWord[] => text.split(' ').map((t, i) => ({ text: t, start: start + i * step, end: start + (i + 1) * step }))
const malay = [...said('Masa 98 dulu, bila saya ditangkap.', 0), ...said('Saya salut.', 3)]
const reply = (content: unknown, finishReason = 'stop') => vi.fn(async () => ({ content: JSON.stringify(content), finishReason, costUsd: 0.0004, requestId: 'gen-t' }))
const ctx = { workspaceId: 'ws-1', actorUserId: 'u-1', timeoutMs: 20_000 }

describe('subtitles in the brand language', () => {
  it('lines end at a sentence, a pause, or twelve words (PURE)', () => {
    expect(speechLines(malay).map((l) => l.text)).toEqual(['Masa 98 dulu, bila saya ditangkap.', 'Saya salut.'])
    expect(speechLines(said('a b c d e f g h i j k l m n', 0)).map((l) => l.text.split(' ').length)).toEqual([12, 2])
  })

  it('a translated line is spread over its own time, in order (PURE)', () => {
    const words = spreadLine('In 98, when I was arrested.', 0, 2.4)
    expect(words.map((w) => w.text)).toEqual(['In', '98,', 'when', 'I', 'was', 'arrested.'])
    expect(words[0].start).toBe(0)
    expect(words.at(-1)!.end).toBeCloseTo(2.4)
    expect(words.every((w, i) => i === 0 || w.start === words[i - 1].end)).toBe(true)
  })

  it('Malay speech, English brand: each line translated on its own time; the call is costed', async () => {
    const call = reply({ already: false, lines: ['In 98, when I was arrested.', 'I salute them.'] })
    const out = await wordsInLanguage({} as never, malay, 'en', { ...ctx, call: call as never })
    expect(out.words.map((w) => w.text).join(' ')).toBe('In 98, when I was arrested. I salute them.')
    expect(out.words.find((w) => w.text === 'I' && w.start >= 3)?.start).toBeCloseTo(3)
    expect(out.costs).toEqual([{ provider: 'openrouter', externalId: 'gen-t', costUsd: 0.0004, recorded: true }])
    expect(String((call.mock.calls[0] as unknown[])[0])).toMatch(/into English/)
  })

  it('already in the brand language, a wrong line count, or a failed call: the words as heard', async () => {
    expect((await wordsInLanguage({} as never, malay, 'ms', { ...ctx, call: reply({ already: true }) as never })).words).toBe(malay)
    expect((await wordsInLanguage({} as never, malay, 'en', { ...ctx, call: reply({ already: false, lines: ['one line only'] }) as never })).words).toBe(malay)
    expect((await wordsInLanguage({} as never, malay, 'en', { ...ctx, call: vi.fn(async () => { throw new Error('down') }) as never })).words).toBe(malay)
    // An unknown language code, or no time: no call at all.
    const call = reply({ already: true })
    expect((await wordsInLanguage({} as never, malay, 'xx', { ...ctx, call: call as never })).words).toBe(malay)
    expect(call).not.toHaveBeenCalled()
  })

  it("the brand's language is its content_language; none set (or unreadable) is null", async () => {
    const service = (row: unknown) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: row }) }) }) }) }) as never
    expect(await contentLanguageOf(service({ content_language: 'en' }), 'ws')).toBe('en')
    expect(await contentLanguageOf(service({ content_language: null }), 'ws')).toBeNull()
    expect(await contentLanguageOf(service(null), 'ws')).toBeNull()
  })
})

describe("subtitles stay off the clip's own name banner", () => {
  it("the watch's text rows are kept, faces are not (PURE)", () => {
    expect(withTextBands([{ top: 0.7, bottom: 0.86, kind: 'text' }, { top: 0.1, bottom: 0.6, kind: 'face' }, { top: 0.9, bottom: 0.9, kind: 'text' }])).toEqual({ textBands: [{ top: 0.7, bottom: 0.86 }] })
    expect(withTextBands(undefined)).toEqual({})
  })

  it('a banner lands on the canvas through the crop: filling the box, or fitted in its middle (PURE)', () => {
    const box = { x: 0, y: 400, width: 1080, height: 1080 }
    // 1280x720 shown whole on the blurred copy: 1080x607.5, centred in the 1080 box.
    const blur = textBandsOnCanvas({ crop: { x: 0, y: 0, width: 1280, height: 720 }, fit: 'blur', textBands: [{ top: 504, bottom: 619 }] }, box)
    expect(blur[0].top).toBeCloseTo(400 + 236.25 + 504 * 0.84375)
    expect(blur[0].bottom).toBeCloseTo(400 + 236.25 + 619 * 0.84375)
    // A 720x720 crop filling the box: 1.5x.
    expect(textBandsOnCanvas({ crop: { x: 280, y: 0, width: 720, height: 720 }, fit: 'fill', textBands: [{ top: 600, bottom: 720 }] }, box)).toEqual([{ top: 1300, bottom: 1480 }])
    // Cropped away: nothing.
    expect(textBandsOnCanvas({ crop: { x: 0, y: 0, width: 720, height: 500 }, fit: 'fill', textBands: [{ top: 600, bottom: 700 }] }, box)).toEqual([])
  })

  it("the subtitle search avoids the clip's banner with everything else", () => {
    const avoid = kitSubtitleAvoid({ x: 0, y: 400, width: 1080, height: 1080 }, 1920, [], [{ top: 1200, bottom: 1300 }])
    expect(avoid.bands).toContainEqual({ top: 1200, bottom: 1300 })
  })
})

describe('ENG-1338 — a clip whose own words fill the box', () => {
  it('our subtitles are placed as before rather than lost when its words leave no band for them', async () => {
    const { mkdtemp } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const workDir = await mkdtemp(join(tmpdir(), 'eng1338-'))
    const mediaBox = { x: 0, y: 650, width: 1080, height: 760 }
    const base = {
      words: said('This is what he said', 0.2), subtitles: { show: true, style: 'lines', box: 'none', colour: '#ffffff', highlight: 'accent', case: 'as_written', wordsPerCue: 3, sizePx: 46 } as never,
      colours: { accentHex: '#d7141a', groundHex: '#000000', inkHex: '#ffffff' } as never, mediaBox, canvasHeight: 1920, textBoxes: [], durationSeconds: 3, workDir,
    }
    // A banner low in the box: ours sit above it.
    const above = await kitSubtitleTrack({ ...base, clipBands: [{ top: 1250, bottom: 1410 }] })
    expect(above).not.toBeNull()
    expect(above!.y + 46).toBeLessThanOrEqual(1250)
    // Words over the whole box (a title card): no band clears them, so ours are not dropped.
    expect(await kitSubtitleTrack({ ...base, clipBands: [{ top: 650, bottom: 1410 }] })).not.toBeNull()
  }, 30_000)
})

describe("ENG-1338 — the clip's own headline card, which keep-clear never held", () => {
  it('own_text rows showing in the window join the keep-clear text rows; outside it they do not (PURE)', () => {
    const ownText = [{ top: 0.33, bottom: 0.6, from_seconds: 0, to_seconds: 3 }, { top: 0.1, bottom: 0.2, from_seconds: 40, to_seconds: 45 }]
    const showing = ownTextShowing({ ownText }, { startSeconds: 2, endSeconds: 24.5 })
    expect(showing).toEqual([{ top: 0.33, bottom: 0.6, from: -1, to: 4 }])
    // With the seconds it shows for; the keep-clear row shows all the time.
    expect(withTextBands([{ top: 0.72, bottom: 0.98, kind: 'text' }], showing)).toEqual({ textBands: [{ top: 0.72, bottom: 0.98 }, { top: 0.33, bottom: 0.6, from: -1, to: 4 }] })
    // Review of #1811: a long clip's many cards never push out an always-on banner.
    const cards = Array.from({ length: 8 }, (_, i) => ({ top: 0.1, bottom: 0.2, from: i * 10, to: i * 10 + 2 }))
    const many = withTextBands([{ top: 0.72, bottom: 0.98, kind: 'text' }], cards).textBands!
    expect(many[0]).toEqual({ top: 0.72, bottom: 0.98 })
    expect(many).toHaveLength(9)
    // Stored before 17 Oct: nothing more than before.
    expect(ownTextShowing({}, { startSeconds: 0, endSeconds: 30 })).toEqual([])
  })

  it('cueBands — PURE: a cue moves off words on screen while it is said, keeps its band otherwise, and is left out when no band is clear', () => {
    const band = { x: 65, y: 1092, width: 950, height: 156 }
    const cue = (start: number, end: number) => ({ words: [{ text: 'x', start, end }], start, end })
    const outside = [{ top: 0, bottom: 650 }, { top: 1410, bottom: 1920 }]
    const placed = cueBands([cue(0, 1), cue(5, 6)], band, [], outside, [{ top: 1063, bottom: 1410, from: 0, to: 1.3 }])
    expect(placed[0]!.y + placed[0]!.height).toBeLessThanOrEqual(1063)
    expect(placed[1]).toBe(band)
    // Words over the whole box while it is said: that cue is left out.
    expect(cueBands([cue(0, 1)], band, [], outside, [{ top: 650, bottom: 1410, from: 0, to: 2 }])).toEqual([null])
  })

  it('berita ks 652c7bf7: each cue of ours sits clear of the clip\'s own words on screen while it shows; later cues go back down', async () => {
    const sharp = (await import('sharp')).default
    const { mkdtemp, readFile } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const workDir = await mkdtemp(join(tmpdir(), 'eng1338-card-'))
    // Production's watch (a face at 8–55%, the bottom name banner at 72–98%) and the new watch's own_text
    // for this clip (17 Oct, local run): the headline card at 33–59% to 2.3 s, "KUALA LUMPUR TERKINI" at
    // 23–28%, "YANG DI-PERTUA" at 43–46% to 7.7 s, and the rows after the cut to the other speaker.
    const keepClear = [{ top: 0.08, bottom: 0.55, kind: 'face' as const }, { top: 0.72, bottom: 0.98, kind: 'text' as const }]
    const ownText = [
      { top: 0.33, bottom: 0.59, from_seconds: 0, to_seconds: 2.3 }, { top: 0.23, bottom: 0.28, from_seconds: 2.5, to_seconds: 7.7 },
      { top: 0.43, bottom: 0.46, from_seconds: 2, to_seconds: 7.7 }, { top: 0.92, bottom: 0.99, from_seconds: 0, to_seconds: 7.7 },
      { top: 0.29, bottom: 0.31, from_seconds: 7.7, to_seconds: 25.3 }, { top: 0.6, bottom: 0.75, from_seconds: 12.8, to_seconds: 15.8 },
      { top: 0.77, bottom: 0.95, from_seconds: 7.7, to_seconds: 25.3 },
    ]
    // The reel's window: 2–24.5 s of the clip.
    const clip = { ...cleanFromBands(720, 1280, [], keepClear), ...ownTextRows(1280, keepClear, ownTextShowing({ ownText }, { startSeconds: 2, endSeconds: 24.5 })) }
    // The Evolving AI reel page's video box.
    const mediaBox = { x: 0, y: 650, width: 1080, height: 760 }
    const framing = framingForBox(clip, mediaBox)
    // The crop shows rows 11.6–51% of the source, as production's reel did.
    expect(framing.crop.y / 1280).toBeCloseTo(0.116, 2)
    const bands = clipBandsOnTimeline([{ path: 'x.mp4', startSeconds: 2, endSeconds: 24.5, hasAudio: true, ...framing, textBands: clip.textBands }], mediaBox)
    // The card lands on the lower part of the box, on the reel's clock from its start.
    const card = bands.find((b) => b.bottom === mediaBox.y + mediaBox.height && b.top < 1100)!
    expect(card).toMatchObject({ from: 0, to: expect.closeTo(1.3, 5) })
    // Cues said during the card (0.1 s), during the speaker's banner (3 s) and after both (12 s).
    const words = [...said('Ketua Majlis Perdana', 0.1, 0.3), ...said('Berapa banyak Perdana', 3, 0.3), ...said('Inilah Perdana Menteri', 12, 0.3)]
    const track = await kitSubtitleTrack({
      words, subtitles: { show: true, style: 'lines', box: 'none', colour: '#ffffff', highlight: 'accent', case: 'as_written', wordsPerCue: 3, sizePx: 46 } as never,
      colours: { accentHex: '#e11d48', groundHex: '#111111', inkHex: '#ffffff' } as never, mediaBox, canvasHeight: 1920, textBoxes: [], clipBands: bands, durationSeconds: 22.5, workDir,
    })
    expect(track).not.toBeNull()
    // Walk the track: where each cue's letters are drawn on the canvas, and when.
    const list = (await readFile(track!.listPath, 'utf8')).split('\n')
    const drawn: Array<{ from: number; to: number; top: number; bottom: number }> = []
    let at = 0
    for (let i = 1; i < list.length; i++) {
      const file = /^file '([^']+)'/.exec(list[i])?.[1]
      const seconds = Number(/^duration (\S+)/.exec(list[i + 1] ?? '')?.[1])
      if (!file || !Number.isFinite(seconds)) continue
      const { data, info } = await sharp(file).ensureAlpha().extractChannel('alpha').raw().toBuffer({ resolveWithObject: true })
      let top = -1; let bottom = -1
      for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) if (data[y * info.width + x] > 0) { if (top < 0) top = y; bottom = y + 1; break }
      if (top >= 0) drawn.push({ from: at, to: at + seconds, top: track!.y + top, bottom: track!.y + bottom })
      at += seconds
    }
    expect(drawn.length).toBe(3)
    for (const cue of drawn) {
      const showing = bands.filter((b) => (b.from ?? 0) < cue.to && (b.to ?? Infinity) > cue.from)
      for (const b of showing) expect(cue.bottom <= b.top || cue.top >= b.bottom, `cue at ${cue.from}s (${cue.top}–${cue.bottom}) over ${JSON.stringify(b)}`).toBe(true)
      expect(cue.top).toBeGreaterThanOrEqual(mediaBox.y)
    }
    // The first cue went above the card; the last is back at the usual place, lower down.
    expect(drawn[0].bottom).toBeLessThanOrEqual(card.top)
    expect(drawn[2].top).toBeGreaterThan(drawn[0].bottom)
  }, 30_000)
})
