// @vitest-environment node
/**
 * Andre, 15 Oct (the KiniTV reel: a Malay talk in an English brand's reel) — subtitles follow the
 * brand's language, translated line by line; and they stay off the clip's own name banner.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ai/openrouter-cost-ledger', () => ({ recordOpenRouterCost: vi.fn(async () => ({ recorded: true, costUsd: 0.0004 })) }))

import { kitSubtitleAvoid, kitSubtitleTrack, textBandsOnCanvas } from '../compose-kit-page'
import { contentLanguageOf, speechLines, spreadLine, wordsInLanguage, type SpokenWord } from '../reel-subtitles'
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
