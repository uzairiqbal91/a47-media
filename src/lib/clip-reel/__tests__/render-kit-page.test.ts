// @vitest-environment node
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { boxClearOfRows, contextCanFitUnderHeadline, fitContextUnder, fitSlot, highlightWordIndices, kitHolesSvg, lineRuns, measuredFaceRatio, renderKitPage, slotWords, wrapWords, type KitPageText } from '../render-kit-page'
import { kitFontFace, KIT_FACE } from '../video-kit-fonts'
import { kitPageFor, type KitPageRole } from '../video-kit'
import { VIDEO_PRESET_IDS, videoPreset } from '../video-kit-presets'

const T10 = { accent: '#d7141a', ground: '#000000', ink: '#ffffff' }
/** Set to a folder to write every preset page as a PNG for a by-eye check against the hand-made samples. */
const SNAPSHOT_DIR = process.env.VIDEO_KIT_SNAPSHOT_DIR

const TEXT: KitPageText = {
  headline: 'Meta\'s AI chief built Muse with under 200 people. Here\'s what it does',
  highlight: 'under 200 people.',
  body: 'Meta launched Muse on 8 September in the US. It can send emails, book travel and fill out forms for you, in its own app or in WhatsApp.',
  dek: 'Here\'s what it actually does.',
  kicker: 'AI desk',
  stat: '8 SEP · US LAUNCH',
  cta_title: 'That\'s the week.',
  cta_body: 'Follow Torchlight 10 for the week in tech, every Monday.',
  brandName: 'Torchlight 10',
  page: { index: 2, total: 7 },
}

async function logo(): Promise<Buffer> {
  return sharp({ create: { width: 200, height: 200, channels: 4, background: '#d7141a' } }).png().toBuffer()
}

async function alphaAt(png: Buffer, x: number, y: number): Promise<number> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return data[(Math.round(y) * info.width + Math.round(x)) * info.channels + 3]
}

describe('renderKitPage', () => {
  const pages: Array<[string, KitPageRole]> = []
  for (const id of VIDEO_PRESET_IDS) {
    const kit = videoPreset(id)
    for (const role of ['cover', 'inside', 'end', 'reel'] as KitPageRole[]) if (kit.pages[role]) pages.push([id, role])
  }

  it.each(pages)('%s %s: the media box is a transparent hole, the ground is not', async (id, role) => {
    const kit = videoPreset(id as (typeof VIDEO_PRESET_IDS)[number])
    const page = kitPageFor(kit, role)
    const out = await renderKitPage({ page, format: kit.format, colours: T10, text: TEXT, logo: await logo() })
    const meta = await sharp(out.png).metadata()
    expect([meta.width, meta.height]).toEqual(kit.format === 'reel' ? [1080, 1920] : [1080, 1350])
    if (out.mediaBox && !page.scrims.length) {
      expect(await alphaAt(out.png, out.mediaBox.x + out.mediaBox.width / 2, out.mediaBox.y + out.mediaBox.height / 2)).toBe(0)
    }
    if (out.mediaBox && out.mediaBox.width < 1080) {
      expect(await alphaAt(out.png, 4, out.mediaBox.y + out.mediaBox.height / 2)).toBeGreaterThan(200)
    }
    if (SNAPSHOT_DIR) {
      mkdirSync(SNAPSHOT_DIR, { recursive: true })
      writeFileSync(path.join(SNAPSHOT_DIR, `${id}-${role}.png`), out.png)
    }
  }, 30_000)
})

describe('page text', () => {
  const slot = videoPreset('evolving_carousel').pages.inside!.texts.find((t) => t.content === 'headline')!

  it('numbers the Evolving AI headline and keeps every word', () => {
    expect(slotWords(slot, { headline: 'Its own computer', page: { index: 3, total: 7 } })).toBe('02. Its own computer')
  })

  it('shrinks a long headline rather than cutting it', () => {
    const words = 'Google signs a 20-year nuclear power deal with Constellation to add 890 megawatts at eleven reactors'
    const fit = fitSlot(words, slot, { x: 40, y: 200, width: 1000, height: 70 })
    expect(fit.lines.join(' ')).toBe(words)
    expect(fit.size).toBeLessThan(slot.sizePx)
  })

  it('colours only the highlight phrase, not every word it shares', () => {
    const text = 'This is how AI changed this week.'
    const marked = highlightWordIndices(text, 'this week.')
    expect([...marked]).toEqual([5, 6])
    const runs = lineRuns(text, 0, marked, '#fff', '#ff0')
    expect(runs?.filter((r) => r.color === '#ff0').map((r) => r.text).join('')).toBe('this week.')
    expect(highlightWordIndices('nothing here', 'other words').size).toBe(0)
  })

  it('never cuts a word: one wider than the line takes its own line and is reported', () => {
    const { lines, overflow } = wrapWords('A Superintelligenceeeeeeeeeeeee word', 200, 40, 700, 0, 1)
    expect(lines.join(' ')).toBe('A Superintelligenceeeeeeeeeeeee word')
    expect(overflow).toBe(true)
  })

  it('tries the floor size itself before giving up', () => {
    const slot = { ...videoPreset('evolving_carousel').pages.inside!.texts.find((t) => t.content === 'headline')!, sizePx: 49, maxLines: 2 }
    const words = 'Google signs a twenty year nuclear power deal'
    const fit = fitSlot(words, slot, { x: 0, y: 0, width: 520, height: 64 })
    expect(fit.size).toBe(26)
  })

  it('cuts every media and still box out of the ground, overlapping or not', async () => {
    const page = { ...videoPreset('a47_reel').pages.reel!, media: { box: { x: 0, y: 0.5, width: 1, height: 0.5 }, radiusPx: 0 }, still: { box: { x: 0, y: 0.4, width: 1, height: 0.3 }, radiusPx: 0 }, scrims: [] }
    expect(kitHolesSvg(page, 'reel')).toContain('<path')
    const out = await renderKitPage({ page, format: 'reel', colours: T10, text: {}, logo: null })
    expect(await alphaAt(out.png, 540, 1920 * 0.6)).toBe(0) // inside both boxes
    expect(await alphaAt(out.png, 540, 1920 * 0.2)).toBeGreaterThan(200) // ground
  }, 30_000)

  it('measures a face by drawing it', async () => {
    const mono = await measuredFaceRatio('A47 Mono', 400)
    const bebas = await measuredFaceRatio('Bebas Neue', 400)
    expect(mono).toBeGreaterThan(bebas)
  }, 30_000)
})

describe('kit fonts', () => {
  it('uses look-alikes by family and the brand face for headlines only', () => {
    expect(kitFontFace({ family: 'sans', weight: 800, content: 'headline' })).toBe(KIT_FACE.interHeavy)
    expect(kitFontFace({ family: 'serif', weight: 300, content: 'number' })).toBe(KIT_FACE.frauncesLight)
    expect(kitFontFace({ family: 'monospace', weight: 500, content: 'stat' })).toBe(KIT_FACE.mono)
    expect(kitFontFace({ family: 'sans', weight: 700, content: 'headline' }, 'Brand Face')).toBe('Brand Face')
    expect(kitFontFace({ family: 'sans', weight: 400, content: 'body' }, 'Brand Face')).toBe(KIT_FACE.inter)
  })
})

describe('ENG-1602 — a headline kept off the footage\'s own words', () => {
  const box = { x: 60, y: 100, width: 960, height: 600 }

  it('keeps the box when no row crosses it, else its stretches clear of them, else nothing', () => {
    expect(boxClearOfRows(box, [{ top: 900, bottom: 1000 }])).toEqual([box])
    expect(boxClearOfRows(box, [])).toEqual([box])
    // A row just outside the box does not move it (the gap only keeps words off rows that cross it).
    expect(boxClearOfRows(box, [{ top: 0, bottom: 95 }, { top: 705, bottom: 800 }])).toEqual([box])
    // A headline card over the top of the box: what is left below it, a small gap away.
    expect(boxClearOfRows(box, [{ top: 0, bottom: 400 }])).toEqual([{ x: 60, y: 412, width: 960, height: 288 }])
    // Two rows: every clear stretch, top to bottom.
    expect(boxClearOfRows(box, [{ top: 150, bottom: 200 }, { top: 600, bottom: 650 }])).toEqual([
      { x: 60, y: 100, width: 960, height: 38 }, { x: 60, y: 212, width: 960, height: 376 }, { x: 60, y: 662, width: 960, height: 38 },
    ])
    // Overlapping rows count once; rows covering the whole box leave nothing.
    expect(boxClearOfRows(box, [{ top: 0, bottom: 500 }, { top: 300, bottom: 600 }])).toEqual([{ x: 60, y: 612, width: 960, height: 88 }])
    expect(boxClearOfRows(box, [{ top: 0, bottom: 1350 }])).toEqual([])
  })

  // Production, 23 Oct: a full-bleed cover whose clip shows its own headline card over its top ~42%.
  const headline = { ...videoPreset('cream_editorial').pages.cover!.texts.find((t) => t.content === 'headline')!, box: { x: 60 / 1080, y: 40 / 1350, width: 960 / 1080, height: 760 / 1350 }, verticalAlign: 'top' as const, sizePx: 180 }
  const page = { ...videoPreset('cream_editorial').pages.cover!, scrims: [], rules: [], logo: undefined, texts: [headline] }
  const card = [{ top: 0, bottom: 567 }]

  /** The most opaque pixel in rows [top, bottom) of the page (the media box is a hole: only words have ink there). */
  async function inkIn(png: Buffer, top: number, bottom: number): Promise<number> {
    const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    let max = 0
    for (let y = top; y < bottom; y++) for (let x = 0; x < info.width; x++) max = Math.max(max, data[(y * info.width + x) * info.channels + 3])
    return max
  }

  it('draws the headline below the card, never on it, however short its words', async () => {
    const plain = await renderKitPage({ page, format: 'carousel', colours: T10, text: { headline: 'Pink dolphin off Oman' }, logo: null })
    expect(await inkIn(plain.png, 0, 567)).toBeGreaterThan(200)
    for (const words of ['Pink dolphin off Oman', 'Oman']) {
      const out = await renderKitPage({ page, format: 'carousel', colours: T10, text: { headline: words }, logo: null, keepHeadlineOff: card })
      expect(await inkIn(out.png, 0, 567)).toBe(0)
      expect(await inkIn(out.png, 579, 800)).toBeGreaterThan(200)
      expect(out.textBoxes).toEqual([{ x: 60, y: 579, width: 960, height: 221 }])
    }
  }, 30_000)

  it('a bottom headline stays at its foot (over its fade) when it fits there, though the stretch above is taller', async () => {
    const bottom = { ...page, texts: [{ ...headline, verticalAlign: 'bottom' as const, sizePx: 66, box: { x: 60 / 1080, y: 400 / 1350, width: 960 / 1080, height: 880 / 1350 } }] }
    const out = await renderKitPage({ page: bottom, format: 'carousel', colours: T10, text: { headline: 'Pink dolphin off Oman' }, logo: null, keepHeadlineOff: [{ top: 900, bottom: 1000 }] })
    expect(out.textBoxes).toEqual([{ x: 60, y: 1012, width: 960, height: 268 }])
    expect(await inkIn(out.png, 888, 1012)).toBe(0)
  }, 30_000)

  it('leaves the headline out when it cannot fit clear of the card, and says so', async () => {
    const out = await renderKitPage({ page, format: 'carousel', colours: T10, text: { headline: 'Rare pink dolphin spotted off the coast of Oman surprises a crowd of beachgoers on a Sunday' }, logo: null, keepHeadlineOff: card })
    expect(await inkIn(out.png, 0, 1350)).toBe(0)
    expect(out.textBoxes).toEqual([])
    expect(out.warnings).toEqual(['The headline is not drawn: the clip shows its own words where it would go.'])
    const covered = await renderKitPage({ page, format: 'carousel', colours: T10, text: { headline: 'Oman' }, logo: null, keepHeadlineOff: [{ top: 0, bottom: 1350 }] })
    expect(covered.textBoxes).toEqual([])
  }, 30_000)
})

describe('ENG-1625 — the line of context under a video style\'s headline', () => {
  const LINE = 'He tells them it is his thank-you for their best year yet.'
  const box = { x: 84, y: 700, width: 912, height: 360 }

  it('fits under the headline only when the headline\'s box has room left; smaller than the headline', () => {
    const fit = fitContextUnder(LINE, { size: 64, blockHeight: 150 }, box)
    expect(fit).not.toBeNull()
    expect(fit!.size).toBeLessThan(64)
    expect(fit!.lines.join(' ')).toBe(LINE)
    expect(150 + fit!.gap + fit!.height).toBeLessThanOrEqual(box.height * 1.04)
    // A box the headline already fills takes no line.
    expect(fitContextUnder(LINE, { size: 64, blockHeight: 340 }, box)).toBeNull()
    expect(fitContextUnder('  ', { size: 64, blockHeight: 150 }, box)).toBeNull()
  })

  it('a style with room draws the line inside its headline space; one without draws the headline exactly as before', async () => {
    const roomy = kitPageFor(videoPreset('a47_reel'), 'reel')
    const plain = await renderKitPage({ page: roomy, format: 'reel', colours: T10, text: { headline: 'A rider stops to help a stranded driver' }, logo: null })
    const lined = await renderKitPage({ page: roomy, format: 'reel', colours: T10, text: { headline: 'A rider stops to help a stranded driver', context: LINE }, logo: null })
    expect(plain.contextDrawn).toBe(false)
    expect(lined.contextDrawn).toBe(true)
    // Nothing new outside the style's text boxes: the line is in the headline's space.
    expect(lined.textBoxes).toEqual(plain.textBoxes)
    expect(lined.png.equals(plain.png)).toBe(false)

    const tight = kitPageFor(videoPreset('evolving_reel'), 'reel')
    const words = 'Ben Affleck says AI will never write a good film, and explains why in a long talk'
    const tightPlain = await renderKitPage({ page: tight, format: 'reel', colours: T10, text: { headline: words }, logo: null })
    const tightLined = await renderKitPage({ page: tight, format: 'reel', colours: T10, text: { headline: words, context: LINE }, logo: null })
    expect(tightLined.contextDrawn).toBe(false)
    expect(tightLined.png.equals(tightPlain.png)).toBe(true)
  })
})

describe('ENG-1625 review — the line stays smaller, single and in its space', () => {
  const box = { x: 84, y: 700, width: 912, height: 360 }
  const LINE = 'He trains there before his shifts.'

  it('is always smaller than a shrunk headline, and absent under a tiny one', () => {
    const fit = fitContextUnder(LINE, { size: 22, blockHeight: 60 }, box)
    expect(fit!.size).toBeLessThan(22)
    expect(fitContextUnder(LINE, { size: 20, blockHeight: 60 }, box)).toBeNull()
  })

  it('a style that already shows the body takes no line (the same words twice)', async () => {
    const reel = kitPageFor(videoPreset('a47_reel'), 'reel')
    const head = reel.texts.find((t) => t.content === 'headline')!
    const withBody = { ...reel, texts: [...reel.texts, { ...head, content: 'body' as const, box: { ...head.box, y: 0.02, height: 0.05 } }] }
    const out = await renderKitPage({ page: withBody, format: 'reel', colours: T10, text: { headline: 'A rider stops to help', body: LINE, context: LINE }, logo: null })
    expect(out.contextDrawn).toBe(false)
  })

  it('the up-front check: room in the A47 reel, none under a two-line Evolving AI headline', () => {
    expect(contextCanFitUnderHeadline(kitPageFor(videoPreset('a47_reel'), 'reel'), 'reel', 'A rider stops to help a stranded driver', LINE)).toBe(true)
    expect(contextCanFitUnderHeadline(kitPageFor(videoPreset('evolving_reel'), 'reel'), 'reel', 'Ben Affleck says AI will never write a good film, and explains why in a long talk', LINE)).toBe(false)
  })
})
