// @vitest-environment node
// jsdom is a separate realm: the typed array @vercel/og hands to sharp fails sharp's input check.
import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { hasRtl, hasUndrawableRtl, layoutRtlLine, textDirection } from './rtl-text'
import { renderAbsoluteTextLayer, renderTextBox } from './overlay-text-layer'
import { measureLineWidth, wrapTextToWidth } from './text-metrics'
import { NOTO_ARABIC_GLYPHS } from './fonts/noto-arabic-metrics'
import { buildCarouselQaSnapshot } from './carousel-qa-snapshot'
import { evaluateCarouselCopyFit } from './carousel-copy-fit'
import { composeSatoriCarouselSlide, layoutSatoriSlideText, type ComposeSatoriSlideParams } from './carousel-satori-compositor'
import { DEFAULT_CAROUSEL_STYLE_PROFILE, type CarouselSlideArchetype, type CarouselTextSlotContract } from './carousel-style-profile'

const drawn = (text: string, direction: 'ltr' | 'rtl' = 'rtl') =>
  layoutRtlLine({ runs: [{ text, color: '#fff' }], direction, weight: 700 }).map((segment) => segment.text).join('')

async function ink(png: Buffer) {
  const { data, info } = await sharp(png).ensureAlpha().extractChannel('alpha').raw().toBuffer({ resolveWithObject: true })
  let left = info.width; let right = -1; let top = info.height; let bottom = -1
  for (let y = 0; y < info.height; y += 1) for (let x = 0; x < info.width; x += 1) {
    if (data[y * info.width + x] < 100) continue
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y)
  }
  return { left, right, top, bottom, data, width: info.width }
}

describe('right-to-left text (ENG-2337)', () => {
  it('draws a word from its last letter to its first, each in its joined form', () => {
    // دبي: dal alone (joins to nothing after it), beh initial, yeh final; drawn left to right as yeh, beh, dal.
    expect(drawn('دبي')).toBe('\ufef2\ufe91\ufea9')
    // Urdu's own letters: peh medial between alef-joined neighbours, keheh, yeh barree final.
    expect(drawn('کپڑے')).toBe('\ufbae\ufb8d\ufb59\ufb90')
    expect(drawn('میں')).toBe('\ufb9f\ufbff\ufee3')
    expect(drawn('ہوگا')).toBe('\ufe8e\ufb94\ufeee\ufba8')
  })

  it('draws lam and alef as one letter, joined or not, and keeps zero-width joins', () => {
    expect(drawn('لا')).toBe('\ufefb')
    expect(drawn('بلا')).toBe('\ufefc\ufe91')
    expect(drawn('الأردن')).toBe('\ufee5\ufea9\ufead\ufef7\ufe8d')
    // Persian می\u200cخواهم: the non-joiner keeps the yeh in its final form and is never drawn.
    expect(drawn('می\u200cخ')).toBe('\ufea5\ufbfd\ufee3')
  })

  it('orders words right to left and keeps numbers and Latin names reading left to right', () => {
    expect(drawn('شرح 11.5 فیصد')).toMatch(/^\S+ 11\.5 \S+$/u)
    expect(drawn('شركة Tesla Model Y في')).toMatch(/^\S+ Tesla Model Y \S+$/u)
    expect(drawn('۲۰۲۷ تک')).toMatch(/ ۲۰۲۷$/u)
    // A bracket faces the words it holds, and the closing full stop is at the line's left end.
    expect(drawn('هيئة (DEWA) هنا.')).toMatch(/^\.\S+ \(DEWA\) \S+$/u)
    expect(drawn('نے (لاہور) کہا')).toMatch(/^\S+ \(\S+\) \S+$/u)
    // An Arabic name inside an English line stays in its place.
    expect(drawn('Al Jazeera (الجزيرة) opens', 'ltr')).toMatch(/^Al Jazeera \(\S+\) opens$/u)
  })

  it('a wrapped line is ordered as its paragraph orders it', () => {
    const paragraph = 'ارتفع السعر 12% اليوم'
    const start = paragraph.indexOf('12%')
    const segments = layoutRtlLine({ runs: [{ text: '12% اليوم', color: '#fff' }], direction: 'rtl', weight: 700, paragraph, start })
    // After Arabic letters 12 is an Arabic number: its per-cent sign goes to its left (a browser draws the same).
    expect(segments.map((segment) => segment.text).join('')).toMatch(/ %12$/u)
  })

  it('a highlight colours its own letters wherever the order puts them', () => {
    const segments = layoutRtlLine({ runs: [{ text: 'بجلی کی ', color: 'base' }, { text: 'قیمت', color: 'accent' }], direction: 'rtl', weight: 700 })
    expect(segments[0]).toMatchObject({ color: 'accent', arabic: true })
    expect(segments.at(-1)).toMatchObject({ color: 'base', arabic: true })
  })

  it('sets a vowel mark over or under its own letter, the shadda nearest it', () => {
    const [segment] = layoutRtlLine({ runs: [{ text: 'مُحَمَّد', color: '#fff' }], direction: 'rtl', weight: 700 })
    expect(segment.text).not.toMatch(/\p{Mn}/u)
    const shadda = segment.marks.find((mark) => mark.char === '\u0651')!
    const [fatha] = segment.marks.filter((mark) => mark.char === '\u064e' && Math.abs(mark.x - shadda.x) < 0.1)
    expect(fatha.y).toBeGreaterThan(shadda.y)
    // Alef and a hamza typed apart are the one letter, not a letter and a loose mark.
    expect(drawn('\u0627\u0654')).toBe('\ufe83')
  })

  it('a stretched word (tatweel) is drawn joined, and is not a word it cannot draw', () => {
    expect(hasUndrawableRtl('مـــرحبا')).toBe(false)
    expect(drawn('مـر')).toBe('\ufeae\u0640\ufee3')
  })

  it('an emoji is a picture between words, never a left-to-right letter, and is kept whole', () => {
    // As a browser orders them: the percent sign left of its Arabic number, the emoji on its own side of the words.
    expect(drawn('السعر 🔥 12% اليوم')).toMatch(/^\S+ %12 🔥 \S+$/u)
    expect(drawn('🔥 Tesla في دبي')).toMatch(/^\S+ \S+ Tesla 🔥$/u)
    expect(drawn('عائلة 👨‍👩‍👧 هنا')).toMatch(/^\S+ 👨‍👩‍👧 \S+$/u)
    expect(drawn('علم 🇵🇰 هنا 👍🏽')).toMatch(/^👍🏽 \S+ 🇵🇰 \S+$/u)
    // A letter outside the BMP keeps its own direction.
    expect(drawn('رقم 𝟏𝟐 هنا')).toMatch(/ 𝟏𝟐 /u)
  })

  it('names what it cannot draw, and nothing it can', () => {
    for (const text of ['پاکستان میں بجلی کی قیمت ٹڈڑژگچھ', 'أسعار الكهرباء في دبي ٢٠٢٧، لا؟', 'زکوٰۃ نمونۂ وزیرِ اعظم ﷺ', 'Plain English']) {
      expect(hasUndrawableRtl(text), text).toBe(false)
    }
    for (const text of ['שלום עולם', 'سنڌي ڪتاب', 'پښتو']) expect(hasUndrawableRtl(text), text).toBe(true)
  })

  it('reads a text by the side most of its words are on, and leaves the rest alone', () => {
    expect(textDirection('Tesla نے لاہور میں شوروم کھولا')).toBe('rtl')
    expect(textDirection('Al Jazeera (الجزيرة) opens Lahore bureau')).toBe('ltr')
    expect(textDirection('预算案 2027')).toBe('ltr')
    // One word each: the first one's side.
    expect(textDirection('What "صبر"')).toBe('ltr')
    expect(textDirection('دبي Dubai')).toBe('rtl')
    expect(hasRtl('Göteborg – 预算案 हिंदी')).toBe(false)
  })

  it('measures Arabic at the width it is drawn, and wraps to it', async () => {
    const text = 'پاکستان میں بجلی کی قیمت'
    const layer = await renderAbsoluteTextLayer(900, 200, [{ text, x: 20, baseline: 120, fontSize: 60, fontWeight: 700, color: '#fff' }])
    const box = await ink(layer!)
    expect(Math.abs(measureLineWidth(text, 60, 700) - (box.right - box.left))).toBeLessThan(20)
    expect(wrapTextToWidth(text, box.right - box.left + 20, 60, 700)).toEqual([text])
    expect(NOTO_ARABIC_GLYPHS[700][0xfe8d][0]).toBeGreaterThan(0)
  })
})

describe('right-to-left pixels (ENG-2337)', () => {
  it.each([
    ['Urdu', 'پاکستان میں', '\ufb9f\ufbff\ufee3 \ufee5\ufe8e\ufe98\ufeb4\ufb90\ufe8e\ufb58'],
    ['Arabic', 'في دبي', '\ufef2\ufe91\ufea9 \ufef2\ufed3'],
  ])('the text layer draws %s as its joined letters laid out from the right', async (_name, text, byHand) => {
    const draw = (value: string, fontFamily?: string) => renderAbsoluteTextLayer(700, 200, [{ text: value, x: 20, baseline: 120, fontSize: 60, fontWeight: 700, color: '#fff', fontFamily }])
    const ours = await ink((await draw(text))!)
    // The same letters as separate one-letter items: no layout of ours, only each glyph at the sum of the advances before it.
    let pen = 20
    const items = [...byHand].map((char) => {
      const item = { text: char, x: pen, baseline: 120, fontSize: 60, fontWeight: 700, color: '#fff' }
      pen += ((NOTO_ARABIC_GLYPHS[700][char.codePointAt(0)!]?.[0] ?? 260) / 1000) * 60
      return item
    })
    const reference = await ink((await renderAbsoluteTextLayer(700, 200, items))!)
    let inter = 0; let union = 0
    for (let y = 0; y < 200; y += 1) for (let x = 0; x < 700; x += 1) {
      const a = ours.data[y * 700 + x] >= 100
      const ox = x + reference.left - ours.left; const oy = y + reference.top - ours.top
      const b = ox >= 0 && ox < 700 && oy >= 0 && oy < 200 && reference.data[oy * 700 + ox] >= 100
      if (a && b) inter += 1
      if (a || b) union += 1
    }
    expect(inter / union).toBeGreaterThan(0.85)
  })

  it('the single text box draws it in the same order', async () => {
    const png = await renderTextBox(700, 120, { lines: ['في دبي'], fontSize: 60, fontWeight: 700, color: '#fff' })
    const layer = await renderAbsoluteTextLayer(700, 120, [{ text: 'في دبي', x: 0, baseline: 60, fontSize: 60, fontWeight: 700, color: '#fff' }])
    const [a, b] = await Promise.all([ink(png!), ink(layer!)])
    expect([a.right - a.left, a.bottom - a.top]).toEqual([b.right - b.left, b.bottom - b.top])
  })
})

describe('a right-to-left carousel slide (ENG-2337)', () => {
  const W = 1080
  const H = 1350
  const archetype = {
    id: 'cover', role: 'cover', mediaMode: 'none', imageHeightPercent: 0, imageInsetPx: 0, imageRadiusPx: 0, textAlign: 'left',
    contentTopGapPx: 16, backgroundTreatment: 'solid', headingFamily: 'sans', headingWeight: 700, headingUppercase: false, headingSizePx: 64,
    headingLineHeight: 1.04, bodyWeight: 500, gradientAnchorXPercent: 50, gradientAnchorYPercent: 100, gradientRadiusPercent: 80,
    gradientOpacity: 0, slots: {}, colors: { background: '#101418', foreground: '#ffffff', accent: '#f2b705' },
  } as unknown as CarouselSlideArchetype
  const slot = (overrides: Partial<CarouselTextSlotContract>): CarouselTextSlotContract => ({
    presence: 'required', box: { x: 0.08, y: 0.1, width: 0.84, height: 0.2 }, align: 'left', verticalAlign: 'top',
    targetLines: 2, minLines: 1, maxLines: 3, minWords: 1, maxWords: 40, overflow: 'rewrite', ...overrides,
  }) as CarouselTextSlotContract
  const params = (slide: ComposeSatoriSlideParams['slide'], headline: Partial<CarouselTextSlotContract> = {}): ComposeSatoriSlideParams => ({
    slide, archetype, headlineSlot: slot(headline), bodySlot: slot({ box: { x: 0.08, y: 0.5, width: 0.84, height: 0.3 }, maxLines: 6 }),
    theme: { background: '#101418', foreground: '#ffffff', accent: '#f2b705' }, width: W, height: H,
  })

  it.each([['پاکستان میں بجلی کی قیمت'], ['أسعار الكهرباء في دبي']])('%s sits on the right of its box', async (headline) => {
    const result = await composeSatoriCarouselSlide(params({ headline, body: '' }))
    const { data, info } = await sharp(result.composite).removeAlpha().greyscale().raw().toBuffer({ resolveWithObject: true })
    let left = W; let right = 0
    for (let i = 0; i < data.length; i += 1) if (data[i] > 128) { left = Math.min(left, i % info.width); right = Math.max(right, i % info.width) }
    expect(right).toBeGreaterThan(0.92 * W - 14)
    expect(right).toBeLessThanOrEqual(Math.round(0.92 * W))
    expect(left).toBeGreaterThan(0.1 * W)
    // The audit, the panels and the photo crop read the words where they are drawn.
    const [placed] = result.metrics.placements!
    expect(placed.box.x + placed.box.width).toBeCloseTo(0.92, 2)
    expect(result.metrics.undrawableScript).toBeUndefined()
  })

  it('the highlight, the eyebrow and the body follow it; an English block on the slide does not', async () => {
    const laid = await layoutSatoriSlideText(params({ headline: 'بجلی کی قیمتوں میں اضافہ', highlightPhrase: 'اضافہ', eyebrow: 'تازہ ترین', body: 'Source: NEPRA' }))
    expect(laid.metrics.highlightRun).toBe('rendered')
    const bySlot = (name: string) => laid.items.filter((_, index) => laid.itemSlots[index] === name)
    expect(bySlot('headline')[0]).toMatchObject({ align: 'right', x: Math.round(0.08 * W) + Math.round(0.84 * W) })
    expect(bySlot('eyebrow')[0]).toMatchObject({ align: 'right', x: Math.round(0.08 * W) + Math.round(0.84 * W) })
    expect(bySlot('body')[0]).toMatchObject({ align: 'left' })
    expect(bySlot('body')[0].bidi).toBeUndefined()
  })

  it('keeps the dots of one line off the next, inside the box', async () => {
    const laid = await layoutSatoriSlideText(params({ headline: 'اسٹیٹ بینک آف پاکستان نے شرح سود برقرار رکھنے کا فیصلہ کیا ہے', body: '' }, { box: { x: 0.08, y: 0.1, width: 0.84, height: 0.1 } }))
    const lines = laid.items
    expect(lines.length).toBeGreaterThan(1)
    expect(lines[1].baseline - lines[0].baseline).toBeGreaterThanOrEqual(lines[0].fontSize * 1.18)
    const placed = laid.metrics.placements![0].box
    expect(placed.height).toBeLessThanOrEqual(0.1 + 0.005)
  })

  it('an English slide is laid out exactly as before', async () => {
    const laid = await layoutSatoriSlideText(params({ headline: 'State Bank holds its rate as inflation slows across the country', body: 'It said so on Monday.' }))
    expect(laid.items.every((item) => item.align === 'left' && item.bidi === undefined)).toBe(true)
    expect(laid.items[1].baseline - laid.items[0].baseline).toBe(Math.round(64 * 1.04))
  })

  it('every wrapped line of an English headline reads as the headline does, whatever words it holds', async () => {
    const slide = { headline: 'What "صبر جميل" means, and why Dubai readers love it', highlightPhrase: 'What', body: '' }
    const result = await composeSatoriCarouselSlide(params(slide, { box: { x: 0.08, y: 0.1, width: 0.56, height: 0.4 }, maxLines: 5 }))
    expect(result.textItems[0].text).toBe('What "صبر جميل"')
    const { data, info } = await sharp(result.composite).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    // The accent-coloured "What" starts its line, at the left edge of the box.
    let left = W
    for (let i = 0; i < data.length; i += 3) if (data[i] > 220 && data[i + 1] > 160 && data[i + 2] < 60) left = Math.min(left, (i / 3) % info.width)
    expect(left).toBeLessThan(0.08 * W + 10)
  })

  it('room between its lines is never a copy that did not fit: no rewrite, no review', async () => {
    const slide = { headline: 'اسٹیٹ بینک آف پاکستان نے شرح سود برقرار رکھنے کا فیصلہ کیا ہے', body: '' }
    const { metrics } = await layoutSatoriSlideText(params(slide, { box: { x: 0.08, y: 0.1, width: 0.84, height: 0.09 } }))
    expect(metrics.headline!.fontSizePx).toBeLessThan(0.94 * 64)
    expect(metrics.headline).toMatchObject({ fitScale: 1, truncated: false })
    const verdict = evaluateCarouselCopyFit(
      { position: 2, kind: 'body', ...slide, asset: {} } as never,
      { headlineLines: metrics.headline!.lines, bodyLines: 0, fitScale: metrics.headline!.fitScale, headlineOverflow: false },
      DEFAULT_CAROUSEL_STYLE_PROFILE,
    )
    expect(verdict.reasons).not.toContain('layout_scaled')
    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-1', contentOutputId: 'output-1', phase: 'complete', expectedSlideCount: 1, imageUrls: ['u1'],
      renderMetadata: { layout_metrics: [{ position: 1, fitScale: metrics.headline!.fitScale }] },
    })
    expect(snapshot.slides[0].reasonCodes).not.toContain('copy_fit_below_threshold')
  })

  it('words it cannot draw are flagged, and the flag holds the slide', async () => {
    const laid = await layoutSatoriSlideText(params({ headline: 'שלום עולם', body: '' }))
    expect(laid.metrics.undrawableScript).toBe(true)
    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-1', contentOutputId: 'output-1', phase: 'complete', expectedSlideCount: 1, imageUrls: ['u1'],
      renderMetadata: { layout_metrics: [{ position: 1, undrawableScript: true }] },
    })
    expect(snapshot.slides[0].reasonCodes).toContain('undrawable_script')
    expect(snapshot.status).toBe('needs_review')
  })
})
