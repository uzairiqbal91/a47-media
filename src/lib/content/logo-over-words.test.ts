// @vitest-environment node
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { copyTokensUnread, type PaintedWordBox } from '@/lib/content/carousel-painted-text'
import { resolveStampedLogoBox, stampedLogoPlaces, type StampedLogoBox } from '@/lib/content/carousel-safe-areas'
import { LOGO_WORDS_RESERVE_MS, placeLogoOffWords } from '@/lib/content/logo-over-words'
import type { CarouselOcrWorker } from '@/lib/content/eval/carousel-reference-analysis'

const COPY = ['Laces made from recycled polyester', 'Every detail matters on a city walk.']
const word = (text: string, x0: number, y0: number, x1: number, y1: number): PaintedWordBox => ({ text, confidence: 92, x0, y0, x1, y1 })
/** Every copy word but "made", in the middle of the slide. */
const READ = COPY.join(' ').split(' ').filter((text) => text !== 'made').map((text, index) => word(text, 100 + (index % 4) * 220, 600 + Math.floor(index / 4) * 60, 300 + (index % 4) * 220, 640 + Math.floor(index / 4) * 60))
const png = () => sharp({ create: { width: 1080, height: 1350, channels: 3, background: '#fff' } }).png().toBuffer()
const recognition = (words: Array<{ text: string; confidence?: number; bbox: { x0: number; y0: number; x1: number; y1: number } }>) => ({
  data: { blocks: [{ confidence: 90, paragraphs: [{ confidence: 90, text: '', bbox: { x0: 0, y0: 0, x1: 1, y1: 1 }, lines: [{ text: '', words: words.map((entry) => ({ confidence: 92, ...entry })) }] }] }] },
})

/** A square logo in the top-left slot: its other places, nearest first, are top-center, top-right, bottom-left, bottom-center, bottom-right. */
const CHOSEN = resolveStampedLogoBox({ logoPlacement: { position: 'top-left', size: 'medium' } as never })
/** The logo drawn in a place: `share` of the slot's width (a narrow logo), hugging the place's side. */
const at = (stamped: StampedLogoBox, share = 1) => {
  const width = Math.round(stamped.box.width * 1080 * share)
  const left = Math.round(stamped.box.x * 1080 + (stamped.alignX === 'right' ? 1 : stamped.alignX === 'center' ? 0.5 : 0) * (stamped.box.width * 1080 - width))
  return { stamped, mark: { left, top: Math.round(stamped.box.y * 1350), width, height: Math.round(stamped.box.height * 1350) } }
}
/** What a close read shows, by where it looks: the middle of the crop, in thirds across, and the top or the bottom. */
type Place = 'top-left' | 'top-center' | 'top-right' | 'bottom-left' | 'bottom-center' | 'bottom-right'
const nameOf = (mark: { left: number; top: number; width: number }): Place => `${mark.top < 675 ? 'top' : 'bottom'}-${mark.left + mark.width / 2 < 360 ? 'left' : mark.left + mark.width / 2 < 720 ? 'center' : 'right'}` as Place

/** Runs the search with each place's read answered by `read` ("made" over the logo there, nothing, a failure, or never). */
async function place(options: {
  read: (at: Place) => 'made' | 'nothing' | 'fails' | 'hangs' | ReturnType<typeof recognition>
  words?: PaintedWordBox[]
  copyLines?: string[]
  budgetMs?: number
  share?: number
  ocr?: null
  /** Where the stamp starts (default `CHOSEN`, its own corner). */
  chosen?: StampedLogoBox
  /** ENG-2440 — where the brand's product is, in the slide's pixels. */
  product?: { left: number; top: number; width: number; height: number }
}) {
  const start = options.chosen ?? CHOSEN
  let mark = at(start, options.share).mark
  const reads: Place[] = []
  const recognize = vi.fn(async (image: Buffer) => {
    const { width = 0, height = 0 } = await sharp(image).metadata()
    reads.push(nameOf(mark))
    const answer = options.read(nameOf(mark))
    if (answer === 'fails') throw new Error('gone')
    if (answer === 'hangs') return new Promise(() => undefined)
    if (answer === 'nothing') return recognition([])
    return answer === 'made' ? recognition([{ text: 'made', bbox: { x0: 0, y0: 0, x1: width, y1: height } }]) : answer
  })
  const result = await placeLogoOffWords({
    png: await png(), chosen: at(start, options.share), places: stampedLogoPlaces(start),
    overlayAt: async (stamped) => { const placed = at(stamped, options.share); mark = placed.mark; return placed },
    copyLines: options.copyLines ?? COPY, words: options.words ?? READ,
    ocr: options.ocr === null ? null : { recognize } as unknown as CarouselOcrWorker, budgetMs: options.budgetMs ?? 10_000,
    ...(options.product ? { product: options.product } : {}),
  })
  return { ...result, at: nameOf(result.overlay.mark), reads }
}
const places = (result: { record: { places: Array<{ left: number; top: number; width: number; result: string }> } }) => result.record.places.map((tried) => `${nameOf(tried)} ${tried.result}`)

describe('ENG-2376 — a place for the logo off the slide\'s words', () => {
  it('stays, the very same overlay, when no word of the copy is read under it', async () => {
    const result = await place({ read: () => 'nothing' })
    expect(result.at).toBe('top-left')
    expect(result).toMatchObject({ overWords: false, record: { status: 'no_words_read', unread: 1, places: [{ result: 'no_words_read' }] } })
  })

  it('reads nothing again when the first read had every copy word', async () => {
    const result = await place({ read: () => 'made', words: [...READ, word('made', 100, 900, 300, 940)] })
    expect(result.reads).toEqual([])
    expect(result).toMatchObject({ at: 'top-left', record: { status: 'no_words_read', unread: 0 } })
  })

  it('moves to a place read and found with none, and keeps what it saw', async () => {
    const result = await place({ read: (where) => where === 'top-left' ? 'made' : 'nothing' })
    expect(result.at).toBe('top-center')
    expect(result).toMatchObject({ overWords: false, record: { status: 'moved' } })
    expect(result.record.places[0]).toMatchObject({ result: 'words', words: ['made'] })
    expect(result.overlay.stamped.movedOffText).toBe(true)
  })

  it('a headline across the whole top, all of it missed: the logo reaches a free place at the bottom', async () => {
    const result = await place({ read: (where) => where.startsWith('top') ? 'made' : 'nothing' })
    expect(result.at).toBe('bottom-left')
    expect(places(result)).toEqual(['top-left words', 'top-center words', 'top-right words', 'bottom-left no_words_read'])
  })

  it('words in every place: it stays where it was and says so', async () => {
    const result = await place({ read: () => 'made' })
    expect(result).toMatchObject({ at: 'top-left', overWords: true, record: { status: 'held' } })
    expect(result.record.places).toHaveLength(6)
  })

  it('never moves to a place it could not read', async () => {
    const failed = await place({ read: (where) => where === 'top-left' ? 'made' : where === 'top-center' ? 'fails' : 'nothing' })
    expect(failed.at).toBe('top-right')
    expect(places(failed)).toEqual(['top-left words', 'top-center failed', 'top-right no_words_read'])
    const allFailed = await place({ read: (where) => where === 'top-left' ? 'made' : 'fails' })
    expect(allFailed).toMatchObject({ at: 'top-left', overWords: false, record: { status: 'not_checked' } })
    expect(allFailed.record.places.map(({ result }) => result)).toEqual(['words', 'failed', 'failed', 'failed', 'failed', 'failed'])
    const slow = await place({ read: (where) => where === 'top-left' ? 'made' : 'hangs', budgetMs: 900 })
    expect(slow).toMatchObject({ at: 'top-left', overWords: false, record: { status: 'not_checked' } })
    expect(places(slow)).toEqual(['top-left words', 'top-center timed_out'])
  })

  it('holds nothing unless every other place was really read', async () => {
    // Words everywhere but one place, whose read failed: the logo might have gone there.
    const one = await place({ read: (where) => where === 'bottom-right' ? 'fails' : 'made' })
    expect(one).toMatchObject({ at: 'top-left', overWords: false, record: { status: 'not_checked' } })
    // A copy word seen under it, one still unread, and no time to read any other place (under 5 s left of the slide's).
    const under = word('Laces', CHOSEN.box.x * 1080, CHOSEN.box.y * 1350, (CHOSEN.box.x + CHOSEN.box.width) * 1080, CHOSEN.box.y * 1350 + 60)
    const late = await place({ read: () => 'nothing', words: [...READ, under], budgetMs: 4_000 - LOGO_WORDS_RESERVE_MS })
    expect(late).toMatchObject({ at: 'top-left', overWords: false, record: { status: 'not_checked' }, reads: [] })
    expect(places(late)).toEqual(['top-left words', 'top-center no_time'])
    // The same with time, and words in every other place: held.
    expect(await place({ read: () => 'made', words: [...READ, under] })).toMatchObject({ at: 'top-left', overWords: true, record: { status: 'held' } })
  })

  it('a wider read that fails is no clear read, whatever the close one showed', async () => {
    let reads = 0
    const result = await place({ read: (where) => where !== 'top-center' ? (where === 'top-left' ? 'made' : 'nothing') : (reads += 1) === 1 ? 'nothing' : 'fails' })
    expect(result.at).toBe('top-right')
  })

  it('its own place not read: it stays, not held, and the record says why', async () => {
    for (const [read, budgetMs, reason] of [['fails', 10_000, 'failed'], ['hangs', 500, 'timed_out'], ['made', 0, 'no_time'], ['made', -4_000, 'no_time']] as const) {
      const result = await place({ read: () => read, budgetMs })
      expect(result, reason).toMatchObject({ at: 'top-left', overWords: false, record: { status: 'not_checked', places: [{ result: reason }] } })
    }
    expect(await place({ read: () => 'made', ocr: null })).toMatchObject({ overWords: false, record: { status: 'not_checked', places: [{ result: 'failed' }] } })
  })

  it('a word it had read under the logo, no place free by the slot: the logo\'s own rectangle decides', async () => {
    // Words over its own place and the two centre ones; at the side ones, a word in the slot beside a narrow logo.
    const words = [...READ, word('made', 100, 900, 300, 940), ...stampedLogoPlaces(CHOSEN).map(({ box, alignX, alignY }) => {
      const [left, right, top] = [box.x * 1080, (box.x + box.width) * 1080, box.y * 1350 + 20]
      if (alignX === 'center' || (alignX === 'left' && alignY === 'top')) return word('Laces', left, top, right, top + 60)
      const inner = alignX === 'right' ? left + 5 : right - 40
      return word('polyester', inner, top, inner + 35, top + 40)
    })]
    expect(await place({ read: () => 'nothing', words, share: 0.5 })).toMatchObject({ at: 'top-right', overWords: false })
    // As wide as its slot, it is over them everywhere.
    expect(await place({ read: () => 'nothing', words })).toMatchObject({ at: 'top-left', overWords: true })
  })

  it('a place over a word that is not the copy\'s is not taken either: it may be a copy word misread', async () => {
    const left = stampedLogoPlaces(CHOSEN)[1].box
    const result = await place({ read: (where) => where === 'top-left' ? 'made' : 'nothing', words: [...READ, word('vork,', left.x * 1080, left.y * 1350, left.x * 1080 + 120, left.y * 1350 + 60)] })
    expect(result.at).toBe('top-right')
  })

  it('a copy word it read elsewhere, a word that is not the copy, a piece of one, a faint read or one only touched is nothing', async () => {
    const over = (text: string, confidence = 92) => recognition([{ text, confidence, bbox: { x0: 100, y0: 50, x1: 500, y1: 300 } }])
    for (const read of [over('recycled'), over('Bakery'), over('mad'), over('made', 30), over('on'), recognition([{ text: 'made', bbox: { x0: 0, y0: 0, x1: 94, y1: 120 } }])]) {
      expect(await place({ read: () => read })).toMatchObject({ at: 'top-left', overWords: false, record: { status: 'no_words_read' } })
    }
  })

  it('a small logo inside a big word is on it', async () => {
    const big = word('polyester', 20, 20, 1000, 400)
    expect(await place({ read: () => 'nothing', words: [...READ, word('made', 100, 900, 300, 940), big] })).toMatchObject({ at: 'bottom-left', overWords: false })
  })

  it('is not moved into the copy\'s own block while some of the copy has been read nowhere', async () => {
    // "made" is under it; "polyester" was read nowhere, and the block reaches the next place: what cannot be read may be there.
    const block = [...READ.filter(({ text }) => text !== 'polyester'), word('Laces', 440, 60, 870, 100)]
    const result = await place({ read: (where) => where === 'top-left' ? 'made' : 'nothing', words: block })
    expect(places(result)).toEqual(['top-left words', 'top-right unsure', 'bottom-left no_words_read'])
    // Read in full, or only misread ("polyeste"): the same place is taken.
    for (const text of ['polyester', 'polyeste']) {
      const sure = await place({ read: (where) => where === 'top-left' ? 'made' : 'nothing', words: [...block, word(text, 100, 1000, 300, 1040)] })
      expect(sure.at, text).toBe('top-right')
    }
  })

  it('a place the stamp was already moved to is not kept in the copy\'s block while some of the copy is read nowhere', async () => {
    // prod 1a264bde (Vale & Loom, 26 Nov) slide 3: ENG-847 moved the stamp to the top middle, onto "Reshape the" that no read found.
    const moved = stampedLogoPlaces(CHOSEN)[1]
    expect(moved).toMatchObject({ alignX: 'center', alignY: 'top', movedOffText: true })
    const block = [...READ, word('Laces', 800, 60, 1000, 100)]
    const result = await place({ chosen: moved, read: () => 'nothing', words: block })
    expect(places(result)).toEqual(['top-center unsure', 'top-left unsure', 'bottom-center no_words_read'])
    expect(result).toMatchObject({ at: 'bottom-center', overWords: false, record: { status: 'moved' } })
    // Its own corner, the one the painter kept clear, is trusted as before.
    expect(await place({ chosen: { ...moved, movedOffText: false }, read: () => 'nothing', words: block }))
      .toMatchObject({ at: 'top-center', overWords: false, record: { status: 'no_words_read' } })
    // Every copy word read somewhere: the moved place is kept.
    expect(await place({ chosen: moved, read: () => 'nothing', words: [...block, word('made', 100, 900, 300, 940)] }))
      .toMatchObject({ at: 'top-center', overWords: false, record: { status: 'no_words_read' } })
    // Nowhere clear: it stays, and with no word read under it the slide is not held on a guess.
    const nowhere = await place({ chosen: moved, read: (where) => where.startsWith('bottom') ? 'made' : 'nothing', words: block })
    expect(nowhere).toMatchObject({ at: 'top-center', overWords: false, record: { status: 'not_checked' } })
    expect(nowhere.record.places).toHaveLength(6)
    // A place that could not be read is never moved to.
    const failed = await place({ chosen: moved, read: (where) => where === 'bottom-center' ? 'fails' : where.startsWith('bottom') ? 'made' : 'nothing', words: block })
    expect(failed).toMatchObject({ at: 'top-center', overWords: false, record: { status: 'not_checked' } })
    // A moved place outside the copy's block is kept: the block here is only the middle of the slide.
    expect(await place({ chosen: moved, read: () => 'nothing' }))
      .toMatchObject({ at: 'top-center', overWords: false, record: { status: 'no_words_read' } })
    // Words read under a moved place still hold the slide when nowhere else is clear.
    const under = word('Laces', 470, 60, 610, 120)
    expect(await place({ chosen: moved, read: () => 'made', words: [...READ, under] }))
      .toMatchObject({ at: 'top-center', overWords: true, record: { status: 'held' } })
  })

  it('copyTokensUnread counts each time the copy says a word, and leaves short words out', () => {
    expect([...copyTokensUnread(['Laces', 'from', 'the', 'laces'], ['Laces made from the', 'laces, the pair, on a'])]).toEqual(['made', 'the', 'pair'])
  })
})

describe('ENG-2440 — the logo keeps off the brand\'s product the slide shows', () => {
  /** A can standing in the top-left of the slide, under the logo's own corner. */
  const CAN = { left: 20, top: 20, width: 300, height: 500 }
  /** Bottom-right, as on the Kettle & Co slides; its own place the bottom middle. */
  const BOTTOM_CENTER = stampedLogoPlaces(CHOSEN).find(({ alignX, alignY }) => alignX === 'center' && alignY === 'bottom')!

  it('a product under its first place, no word there: it moves to the nearest place clear of both, without reading its own', async () => {
    const result = await place({ read: () => 'nothing', product: CAN })
    expect(result).toMatchObject({ at: 'top-center', overWords: false, overProduct: false, record: { status: 'moved', product: CAN } })
    expect(places(result)).toEqual(['top-left on_product', 'top-center no_words_read'])
    expect(result.reads).toEqual(['top-center', 'top-center'])
    expect(result.overlay.stamped.movedOffText).toBe(true)
  })

  it('production Kettle & Co 61921b2f — the badge on the foot of a can in the bottom middle goes to a corner beside it', async () => {
    const can = { left: 380, top: 380, width: 320, height: 900 }
    const result = await place({ chosen: BOTTOM_CENTER, read: () => 'nothing', product: can })
    expect(result).toMatchObject({ overProduct: false, record: { status: 'moved' } })
    expect(result.at).toMatch(/^bottom-(left|right)$/)
    expect(places(result)[0]).toBe('bottom-center on_product')
  })

  it('never moves onto the product: words under it, the product along the rest of the top, it goes to the foot', async () => {
    const across = { left: 400, top: 0, width: 680, height: 300 }
    const result = await place({ read: (where) => where === 'top-left' ? 'made' : 'nothing', product: across })
    expect(result.at).toBe('bottom-left')
    expect(places(result)).toEqual(['top-left words', 'top-center on_product', 'top-right on_product', 'bottom-left no_words_read'])
    expect(result).toMatchObject({ overWords: false, overProduct: false })
  })

  it('the product across the top, words along the foot: it stays, and the slide is held for the product', async () => {
    const result = await place({ read: (where) => where.startsWith('bottom') ? 'made' : 'nothing', product: { left: 0, top: 0, width: 1080, height: 300 } })
    expect(result).toMatchObject({ at: 'top-left', overWords: false, overProduct: true, record: { status: 'held' } })
    expect(places(result)).toEqual(['top-left on_product', 'top-center on_product', 'top-right on_product', 'bottom-left words', 'bottom-center words', 'bottom-right words'])
  })

  it('left on the product because nowhere else could be read: still held for the product', async () => {
    const failed = await place({ read: () => 'fails', product: CAN })
    expect(failed).toMatchObject({ at: 'top-left', overWords: false, overProduct: true, record: { status: 'held' } })
    const late = await place({ read: () => 'nothing', product: CAN, budgetMs: 0 })
    expect(late).toMatchObject({ at: 'top-left', overProduct: true })
    expect(places(late)).toEqual(['top-left on_product', 'top-center no_time'])
  })

  it('on the product and on words the first read had, nowhere clear: held for both', async () => {
    const under = word('Laces', 40, 60, 160, 120)
    const result = await place({ read: () => 'made', product: CAN, words: [...READ, under] })
    expect(result).toMatchObject({ at: 'top-left', overWords: true, overProduct: true, record: { status: 'held' } })
    expect(result.record.places[0]).toMatchObject({ result: 'on_product', words: ['Laces'] })
  })

  it('with no copy to read, it still moves off the product, reading nothing', async () => {
    const result = await place({ read: () => 'made', product: CAN, copyLines: [], words: [] })
    expect(result).toMatchObject({ at: 'top-center', overProduct: false, record: { status: 'moved' } })
    expect(result.reads).toEqual([])
  })

  it('a product clear of the logo, or only touching it, changes nothing', async () => {
    const elsewhere = await place({ read: () => 'nothing', product: { left: 400, top: 500, width: 300, height: 500 } })
    expect(elsewhere).toMatchObject({ at: 'top-left', overProduct: false, record: { status: 'no_words_read' } })
    const mark = at(CHOSEN).mark
    const touching = await place({ read: () => 'nothing', product: { left: mark.left + mark.width - 4, top: 0, width: 400, height: 600 } })
    expect(touching).toMatchObject({ at: 'top-left', overProduct: false })
  })

  it('a close-up filling the slide is the slide: the logo keeps its place, nothing is held, and the record says why', async () => {
    const result = await place({ read: () => 'nothing', product: { left: 0, top: 0, width: 1080, height: 1200 } })
    expect(result).toMatchObject({ at: 'top-left', overWords: false, overProduct: false, record: { status: 'no_words_read', product: { fills_slide: true } } })
  })
})

describe('stampedLogoPlaces', () => {
  it('is the six edge positions at the logo\'s size, the nearest first, and what the stamp moves to', () => {
    const first = resolveStampedLogoBox({ logoPlacement: { position: 'top-left', size: 'small' } as never })
    const all = stampedLogoPlaces(first)
    expect(all).toHaveLength(6)
    expect(all.map(({ alignX, alignY }) => `${alignY}-${alignX}`)).toEqual(['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right'])
    expect(all.every(({ box }) => box.width === first.box.width && box.height === first.box.height)).toBe(true)
    expect(resolveStampedLogoBox({ logoPlacement: { position: 'top-left', size: 'small' } as never, avoid: [first.box] })).toEqual(all[1])
  })
})
