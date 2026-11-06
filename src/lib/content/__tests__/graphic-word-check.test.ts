/**
 * ENG-708 — the word-check: what the painter painted versus what the brief committed to.
 *
 * Every verdict path is exercised against a stubbed vision call, including the two that must
 * NEVER read as a pass: a reply cut at the token cap, and a "match" that still names a defect.
 */
import { describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import {
  checkGraphicWords,
  WORD_CHECK_MAX_TOKENS,
  WORD_CHECK_MIN_TIMEOUT_MS,
} from '@/lib/content/graphic-word-check'

async function picture(): Promise<Buffer> {
  return sharp({ create: { width: 64, height: 80, channels: 3, background: { r: 20, g: 24, b: 40 } } }).png().toBuffer()
}

function vision(content: string, finishReason: 'stop' | 'length' = 'stop') {
  return vi.fn(async () => ({ content, finishReason, model: 'stub', usage: undefined })) as never
}

const EXPECTED = ['The 67°F rule', 'Core temperature drops 1–2°F']

describe('checkGraphicWords', () => {
  it('match — every expected line present, nothing unexpected', async () => {
    const check = await checkGraphicWords(await picture(), {
      expected: EXPECTED,
      allowed: ['Myco Sports'],
      wordless: false,
      vision: vision('{"verdict":"match","misspelled":[],"missing":[],"unexpected_text":[]}'),
    })
    expect(check).toEqual({ status: 'match', cutAtEdge: [] })
  })

  it('mismatch — names what was misspelled, missing and invented', async () => {
    const check = await checkGraphicWords(await picture(), {
      expected: EXPECTED,
      allowed: ['Myco Sports'],
      wordless: false,
      vision: vision('{"verdict":"mismatch","misspelled":["The 67°F rlue"],"missing":[],"unexpected_text":["SLEEP TIPS"]}'),
    })
    expect(check).toEqual({ status: 'mismatch', misspelled: ['The 67°F rlue'], missing: [], unexpectedText: ['SLEEP TIPS'], cutAtEdge: [] })
  })

  it('the brand mark text is never counted as unexpected', async () => {
    const check = await checkGraphicWords(await picture(), {
      expected: EXPECTED,
      allowed: ['Myco Sports'],
      wordless: false,
      vision: vision('{"verdict":"mismatch","misspelled":[],"missing":[],"unexpected_text":["myco sports"]}'),
    })
    // The model flagged the wordmark; with nothing else wrong that is a match.
    expect(check).toEqual({ status: 'mismatch', misspelled: [], missing: [], unexpectedText: [], cutAtEdge: [] })
  })

  it('a repeat of a committed word (a map label painted twice) is not unexpected text — staging 04a26a38', async () => {
    const check = await checkGraphicWords(await picture(), {
      expected: ['Accra → European banks → Lagos', 'Fees: around 9% → under 3%'],
      allowed: ['Torchlight 10'],
      wordless: false,
      vision: vision('{"verdict":"mismatch","misspelled":[],"missing":[],"unexpected_text":["Accra","European banks","Lagos","torchlight 10"]}'),
    })
    expect(check).toEqual({ status: 'mismatch', misspelled: [], missing: [], unexpectedText: [], cutAtEdge: [] })
  })

  it('ENG-1366 — a whole expected line painted twice (a headline set twice) is a mismatch, even under a "match" verdict', async () => {
    // Staging, 16 Oct (Torchlight 10, slide 6): "Public lot permits" painted twice, and the check said match.
    const expected = ['Public lot permits', 'Unauthorised work or occupation of a public parking lot costs Dh2,500.']
    const twice = await checkGraphicWords(await picture(), {
      expected,
      allowed: ['Torchlight 10'],
      wordless: false,
      vision: vision('{"verdict":"match","misspelled":[],"missing":[],"unexpected_text":[],"repeated":["PUBLIC LOT PERMITS"]}'),
    })
    expect(twice).toEqual({ status: 'mismatch', misspelled: [], missing: [], unexpectedText: [], cutAtEdge: [], repeated: ['PUBLIC LOT PERMITS'] })
    // One word reused (a map label), or text not on the list, is not a repeated line.
    const label = await checkGraphicWords(await picture(), {
      expected: ['Accra → European banks → Lagos'],
      allowed: [],
      wordless: false,
      vision: vision('{"verdict":"match","misspelled":[],"missing":[],"unexpected_text":[],"repeated":["Accra","European banks today"]}'),
    })
    expect(label).toEqual({ status: 'match', cutAtEdge: [] })
  })

  it('tells the judge a line must appear once', async () => {
    const call = vision('{"verdict":"match","misspelled":[],"missing":[],"unexpected_text":[]}')
    await checkGraphicWords(await picture(), { expected: EXPECTED, allowed: [], wordless: false, vision: call })
    const system = (call as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0] as string
    expect(system).toContain('"repeated"')
    expect(system).toContain('appears exactly once')
    expect(system).toContain('copied fragment')
  })

  it('ENG-733: a line cut at the edge rides beside the verdict and never turns a match into a mismatch', async () => {
    const check = await checkGraphicWords(await picture(), {
      expected: ['WHY HIGHER RATES CAN SHRINK TRANSFER BUDGETS'],
      allowed: ['Myco Sports'],
      wordless: false,
      vision: vision('{"verdict":"match","misspelled":[],"missing":[],"unexpected_text":[],"cut_at_edge":["WHY HIGHER RATES"]}'),
    })
    expect(check).toEqual({ status: 'match', cutAtEdge: ['WHY HIGHER RATES'] })
  })

  it('ENG-1822 (Metrocon): a line spilling out of its panel rides beside the verdict, like a cut line', async () => {
    const check = await checkGraphicWords(await picture(), {
      expected: EXPECTED,
      allowed: [],
      wordless: false,
      vision: vision('{"verdict":"match","misspelled":[],"missing":[],"unexpected_text":[],"cut_at_edge":[],"outside_shape":["Core temperature drops 1–2°F"," "]}'),
    })
    expect(check).toEqual({ status: 'match', cutAtEdge: [], outsideShape: ['Core temperature drops 1–2°F'] })
  })

  it('a "match" that still names a defect is read as a mismatch, never a pass', async () => {
    const check = await checkGraphicWords(await picture(), {
      expected: EXPECTED,
      allowed: [],
      wordless: false,
      vision: vision('{"verdict":"match","misspelled":["Core temprature drops"],"missing":[],"unexpected_text":[]}'),
    })
    expect(check.status).toBe('mismatch')
  })

  it('a wordless picture with readable text is a mismatch', async () => {
    const check = await checkGraphicWords(await picture(), {
      expected: [],
      allowed: ['Myco Sports'],
      wordless: true,
      vision: vision('{"verdict":"mismatch","misspelled":[],"missing":[],"unexpected_text":["BREAKING"]}'),
    })
    expect(check).toMatchObject({ status: 'mismatch', unexpectedText: ['BREAKING'] })
  })

  it('unavailable — a reply cut at the token cap is not a verdict', async () => {
    const check = await checkGraphicWords(await picture(), {
      expected: EXPECTED,
      allowed: [],
      wordless: false,
      vision: vision('{"verdict":"match"', 'length'),
    })
    expect(check).toEqual({ status: 'unavailable', reason: `word check hit the token cap (${WORD_CHECK_MAX_TOKENS})` })
  })

  it('unavailable — invalid JSON, a thrown call, or no time left', async () => {
    expect((await checkGraphicWords(await picture(), {
      expected: EXPECTED, allowed: [], wordless: false, vision: vision('not json at all'),
    })).status).toBe('unavailable')
    expect((await checkGraphicWords(await picture(), {
      expected: EXPECTED, allowed: [], wordless: false,
      vision: vi.fn(async () => { throw new Error('provider 503') }) as never,
    })).status).toBe('unavailable')
    const short = await checkGraphicWords(await picture(), {
      expected: EXPECTED, allowed: [], wordless: false, timeoutMs: WORD_CHECK_MIN_TIMEOUT_MS - 1,
      vision: vision('{"verdict":"match"}'),
    })
    expect(short.status).toBe('unavailable')
  })

  it('tells the judge the exact expected lines, the wordless rule and the allowed mark', async () => {
    const stub = vision('{"verdict":"match","misspelled":[],"missing":[],"unexpected_text":[]}')
    await checkGraphicWords(await picture(), { expected: EXPECTED, allowed: ['Myco Sports'], wordless: false, vision: stub })
    const [, , userText, options] = (stub as unknown as { mock: { calls: unknown[][] } }).mock.calls[0] as [unknown, unknown, string, { tag: string; temperature: number }]
    expect(userText).toContain('1. The 67°F rule')
    expect(userText).toContain('2. Core temperature drops 1–2°F')
    expect(userText).toContain('ALLOWED BRAND MARK TEXT (never unexpected): Myco Sports')
    const [systemText] = (stub as unknown as { mock: { calls: unknown[][] } }).mock.calls[0] as [string]
    expect(systemText).toContain('"cut_at_edge"')
    expect(options.tag).toBe('graphic.word-check')
    expect(options.temperature).toBe(0)

    const wordlessStub = vision('{"verdict":"match","misspelled":[],"missing":[],"unexpected_text":[]}')
    await checkGraphicWords(await picture(), { expected: [], allowed: [], wordless: true, vision: wordlessStub })
    const [, , wordlessText] = (wordlessStub as unknown as { mock: { calls: unknown[][] } }).mock.calls[0] as [unknown, unknown, string]
    expect(wordlessText).toContain('EXPECTED TEXT: none')
  })

  it('ENG-1950 — a copy line with a letter drawn wrong is a mismatch, named for the repaint', async () => {
    // berita ks 850bb5a4: "JUMLAH" read fine but its H was half the height of its neighbours.
    const check = await checkGraphicWords(await picture(), {
      expected: EXPECTED,
      allowed: ['Myco Sports'],
      wordless: false,
      vision: vision('{"verdict":"match","misspelled":[],"missing":[],"unexpected_text":[],"malformed_letters":["Core temperature drops 1–2°F"]}'),
    })
    expect(check).toEqual({
      status: 'mismatch',
      misspelled: ['Core temperature drops 1–2°F'],
      missing: [],
      unexpectedText: [],
      cutAtEdge: [],
      malformedLetters: ['Core temperature drops 1–2°F'],
    })
  })

  it('ENG-1950 — a malformed-letter note that names no copy line (a logo) changes nothing', async () => {
    const check = await checkGraphicWords(await picture(), {
      expected: EXPECTED,
      allowed: ['Myco Sports'],
      wordless: false,
      vision: vision('{"verdict":"match","misspelled":[],"missing":[],"unexpected_text":[],"malformed_letters":["MYCO SPORTS"]}'),
    })
    expect(check).toEqual({ status: 'match', cutAtEdge: [] })
  })

  it('ENG-1950 — the judge is asked about each letter, not just whether the word reads', async () => {
    const stub = vision('{"verdict":"match"}')
    await checkGraphicWords(await picture(), { expected: EXPECTED, allowed: [], wordless: false, vision: stub })
    const [systemText] = (stub as unknown as { mock: { calls: unknown[][] } }).mock.calls[0] as [string]
    expect(systemText).toContain('"malformed_letters"')
    expect(systemText).toContain("Look at each letter's shape, not just whether the word can be read.")
  })
})
