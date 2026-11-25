import { describe, expect, it } from 'vitest'
import {
  auditPaintedText,
  brandJudgeAllowedText,
  brandTextTokens,
  brandTokensFor,
  chooseCarouselCropWindow,
  collectPaintedWords,
  copyLinesPaintedTwice,
  copyWordsUnread,
  copyWordsLostInPaste,
  isBrandText,
  isPaintedCopyText,
  numberValuesIn,
  PAINTED_MARK_DRIFT_PX,
  PAINTED_TEXT_CUT_PX,
  paintedCopyVocabulary,
  paintedHeadlineCapHeightPx,
  paintedCopyBlockEdgesPx,
  paintedNumbersNotInCopy,
  paintedNumberWords,
  paintedTextSafeArea,
  placeholderWordsIn,
  shiftPaintedWords,
  type PaintedWordBox,
} from '@/lib/content/carousel-painted-text'
import { resolveCarouselSafeAreaContract } from '@/lib/content/carousel-safe-areas'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'

const TARGET = { width: 1080, height: 1350 }
/** GPT Image's 3:4 at 1080 wide — 90 rows more than the slide, 45 off each end in a centre crop. */
const PROVIDER = { width: 1080, height: 1440 }

function contract(hasBrandMark = false) {
  return resolveCarouselSafeAreaContract({
    profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
    slide: { position: 2, kind: 'body' },
    canvas: TARGET,
    hasBrandMark,
    copySample: 'Headline two Body copy',
  })
}

function word(text: string, box: { x0: number; y0: number; x1: number; y1: number }, confidence = 90): PaintedWordBox {
  return { text, confidence, ...box }
}

describe('ENG-712 — choosing the rows to keep from where the words are', () => {
  it('a slide with no readable text crops from the centre, exactly as before', () => {
    const window = chooseCarouselCropWindow({ words: [], provider: PROVIDER, target: TARGET, contract: contract() })
    expect(window).toEqual({ offsetPx: 45, rangePx: 90, slackPx: null, centrePx: 45 })
  })

  it('a 4:5 provider has no rows to choose from', () => {
    const window = chooseCarouselCropWindow({
      words: [word('bottom', { x0: 100, y0: 1300, x1: 400, y1: 1340 })],
      provider: TARGET,
      target: TARGET,
      contract: contract(),
    })
    expect(window.rangePx).toBe(0)
    expect(window.offsetPx).toBe(0)
  })

  it('text along the bottom keeps the bottom rows — the ENG-711 measurement, reversed', () => {
    // Measured on prod: the model paints its last line 45–56 px above the bottom of ITS canvas.
    // A centre crop leaves 0–11 px; the window that starts 90 rows down leaves 90–101.
    const words = [
      word('HEADLINE', { x0: 90, y0: 1100, x1: 700, y1: 1180 }),
      word('economically', { x0: 90, y0: 1350, x1: 500, y1: 1395 }),
    ]
    const window = chooseCarouselCropWindow({ words, provider: PROVIDER, target: TARGET, contract: contract() })
    expect(window.offsetPx).toBe(90)
    // 1440 - 90 = 1350 rows kept, the word ends at 1395 - 90 = 1305 → 45 px from the edge, still
    // short of the 67.5 px (5%) margin. The slack says so; the audit will call it.
    expect(window.slackPx).toBeLessThan(0)
  })

  it('text along the top keeps the top rows', () => {
    const words = [word('THE', { x0: 90, y0: 40, x1: 300, y1: 100 }), word('QUESTION', { x0: 90, y0: 120, x1: 600, y1: 190 })]
    const window = chooseCarouselCropWindow({ words, provider: PROVIDER, target: TARGET, contract: contract() })
    expect(window.offsetPx).toBe(0)
  })

  it('text at both ends gets the window that balances the two margins', () => {
    // Top word 100 px from the provider top, bottom word 100 px from the provider bottom: the
    // symmetric window is the fair one and it is the centre crop.
    const words = [
      word('TOP', { x0: 90, y0: 100, x1: 300, y1: 160 }),
      word('BOTTOM', { x0: 90, y0: 1280, x1: 400, y1: 1340 }),
    ]
    const window = chooseCarouselCropWindow({ words, provider: PROVIDER, target: TARGET, contract: contract() })
    expect(window.offsetPx).toBe(45)
    // Both ends land 55 px from the edge — 12.5 px short of the 67.5 px margin on each.
    expect(window.slackPx).toBe(-12)
  })

  it('a brand mark may sit in the margin but must not be sliced', () => {
    // The mark is painted 20 px from the provider's top edge, as a brand word by name. Body text
    // wants the bottom rows (offset 90), which would cut the mark; the best window that keeps it
    // whole is offset 20.
    const words = [
      word('Example', { x0: 900, y0: 20, x1: 1040, y1: 60 }),
      word('body', { x0: 90, y0: 1330, x1: 400, y1: 1390 }),
    ]
    const window = chooseCarouselCropWindow({
      words, provider: PROVIDER, target: TARGET, contract: contract(), brandTokens: brandTokensFor('Example'),
    })
    expect(window.offsetPx).toBe(20)
  })
})

describe('ENG-993 — the painted logo is never sliced off at the top', () => {
  // The box the painter was told (A47's masthead slot, x .866 y .038 h .045 on the slide), on its
  // 1080x1440 canvas: 45 trimmed rows + .038 x 1350 = row 96, to 45 + .083 x 1350 = row 157.
  const MASTHEAD = { y0: 96, y1: 157 }

  // Staging 2 Oct, deck 532f734a slide 4 (flydubai): copy from row 952 to row 1357 of the provider
  // canvas, the A47 mark painted from about row 62. OCR read none of the mark (brand_words: 0).
  const lowCopy = [
    word('Emirates', { x0: 112, y0: 952, x1: 500, y1: 1010 }),
    word('date.', { x0: 112, y0: 1320, x1: 300, y1: 1357 }),
  ]

  it('reproduction: without the mark, low copy takes all 90 rows off the top', () => {
    const window = chooseCarouselCropWindow({ words: lowCopy, provider: PROVIDER, target: TARGET, contract: contract() })
    expect(window.offsetPx).toBe(90)
    expect(window.markShortPx).toBeUndefined()
  })

  it('with the mark, the window keeps its band and the copy stays clear of the cut line', () => {
    const window = chooseCarouselCropWindow({
      words: lowCopy, provider: PROVIDER, target: TARGET, contract: contract(), marks: [MASTHEAD],
    })
    // The band starts PAINTED_MARK_DRIFT_PX above the box: row 32. The painted mark's top (≈ row 62)
    // lands ~30 px inside the slide; the copy's last line 25 px above the bottom edge.
    expect(window.offsetPx).toBe(MASTHEAD.y0 - PAINTED_MARK_DRIFT_PX)
    expect(window.markShortPx).toBe(0)
    expect(32 + TARGET.height - 1357).toBeGreaterThanOrEqual(PAINTED_TEXT_CUT_PX)
  })

  it('copy that needs the bottom rows still wins over the mark — a slide is never sent to the template for it', () => {
    // The ENG-711 measurement: the last line 45 px above the provider's bottom edge.
    const words = [word('body', { x0: 90, y0: 1330, x1: 400, y1: 1395 })]
    const window = chooseCarouselCropWindow({ words, provider: PROVIDER, target: TARGET, contract: contract(), marks: [MASTHEAD] })
    // The smallest window that keeps the copy 20 px from the edge, so the mark keeps every row it can.
    expect(window.offsetPx).toBe(1395 + PAINTED_TEXT_CUT_PX - TARGET.height)
    expect(window.markShortPx).toBe(window.offsetPx - (MASTHEAD.y0 - PAINTED_MARK_DRIFT_PX))
  })

  it('a mark mid-slide changes nothing', () => {
    const plain = chooseCarouselCropWindow({ words: lowCopy, provider: PROVIDER, target: TARGET, contract: contract() })
    const marked = chooseCarouselCropWindow({
      words: lowCopy, provider: PROVIDER, target: TARGET, contract: contract(), marks: [{ y0: 600, y1: 700 }],
    })
    expect(marked.offsetPx).toBe(plain.offsetPx)
    expect(marked.slackPx).toBe(plain.slackPx)
    expect(marked.markShortPx).toBe(0)
  })

  it('a mark in the top third never loses more than the rows the prompt said go (staging fix-up, deck 249a549c slide 5)', () => {
    // Asked for at rows 164–225, painted from row ~78: the band alone (from row 100) let 90 rows go and
    // sliced it. A top-third mark keeps every row below the centre crop's 45.
    const words = [word('HEADLINE', { x0: 90, y0: 900, x1: 700, y1: 1000 })]
    const plain = chooseCarouselCropWindow({ words, provider: PROVIDER, target: TARGET, contract: contract() })
    const marked = chooseCarouselCropWindow({
      words, provider: PROVIDER, target: TARGET, contract: contract(), marks: [{ y0: 164, y1: 225 }],
    })
    expect(plain.offsetPx).toBe(90)
    expect(marked.offsetPx).toBe(45)
    expect(marked.markShortPx).toBe(0)
  })

  it('a mark in the bottom third never loses more than the rows the prompt said go off the bottom', () => {
    // Copy high wants the top rows (offset 0); the mark's middle (row 1100) is in the bottom third.
    const words = [word('HEADLINE', { x0: 90, y0: 300, x1: 700, y1: 380 })]
    const plain = chooseCarouselCropWindow({ words, provider: PROVIDER, target: TARGET, contract: contract() })
    const marked = chooseCarouselCropWindow({
      words, provider: PROVIDER, target: TARGET, contract: contract(), marks: [{ y0: 1000, y1: 1200 }],
    })
    expect(plain.offsetPx).toBe(0)
    expect(marked.offsetPx).toBe(45)
    expect(marked.markShortPx).toBe(0)
  })

  it('a mark in the middle third keeps only its own band (review, round 1)', () => {
    // A mid-slide mark whose band the old window already kept moves nothing.
    const words = [word('HEADLINE', { x0: 90, y0: 1100, x1: 700, y1: 1200 })]
    const plain = chooseCarouselCropWindow({ words, provider: PROVIDER, target: TARGET, contract: contract() })
    const marked = chooseCarouselCropWindow({
      words, provider: PROVIDER, target: TARGET, contract: contract(), marks: [{ y0: 520, y1: 600 }],
    })
    expect(marked.offsetPx).toBe(plain.offsetPx)
    expect(marked.markShortPx).toBe(0)
  })

  it('a slide with no readable words crops from the centre, mark or not — copy the OCR missed is not moved off', () => {
    const window = chooseCarouselCropWindow({ words: [], provider: PROVIDER, target: TARGET, contract: contract(), marks: [MASTHEAD] })
    expect(window).toEqual({ offsetPx: 45, rangePx: 90, slackPx: null, centrePx: 45 })
  })

  it('a mark at the bottom keeps the bottom rows', () => {
    const words = [word('HEADLINE', { x0: 90, y0: 300, x1: 700, y1: 380 })]
    const window = chooseCarouselCropWindow({
      words, provider: PROVIDER, target: TARGET, contract: contract(), marks: [{ y0: 1300, y1: 1380 }],
    })
    expect(window.offsetPx).toBe(90)
    expect(window.markShortPx).toBe(0)
  })

  it('an OCR-read brand word sliced still ranks below everything', () => {
    const words = [
      word('Example', { x0: 900, y0: 20, x1: 1040, y1: 60 }),
      word('body', { x0: 90, y0: 1330, x1: 400, y1: 1390 }),
    ]
    const window = chooseCarouselCropWindow({
      words, provider: PROVIDER, target: TARGET, contract: contract(), brandTokens: brandTokensFor('Example'), marks: [MASTHEAD],
    })
    expect(window.offsetPx).toBe(20)
  })
})

describe('ENG-712 — the verdict on the delivered slide', () => {
  it('passes a slide whose words all sit inside the safe area, and reports the gaps', () => {
    const verdict = auditPaintedText({
      words: [word('HEADLINE', { x0: 90, y0: 900, x1: 700, y1: 980 }), word('body', { x0: 90, y0: 1200, x1: 500, y1: 1280 })],
      canvas: TARGET,
      contract: contract(),
    })
    expect(verdict.status).toBe('inside_safe_area')
    expect(verdict.wordCount).toBe(2)
    expect(verdict.gapsPx).toEqual({ top: 900, left: 90, bottom: 70, right: 380 })
    expect(verdict.offenders).toEqual([])
  })

  it('fails a slide with one word past the bottom margin and names it', () => {
    const verdict = auditPaintedText({
      words: [word('HEADLINE', { x0: 90, y0: 900, x1: 700, y1: 980 }), word('SHIFTED', { x0: 90, y0: 1300, x1: 500, y1: 1346 })],
      canvas: TARGET,
      contract: contract(),
    })
    expect(verdict.status).toBe('outside_safe_area')
    // The safe area ends at 1350 - 67.5 = 1282.5; the word reaches 1346, 4 px from the edge.
    expect(verdict.offenders).toEqual([{ text: 'SHIFTED', edge: 'bottom', overshootPx: 64, edgeGapPx: 4 }])
    expect(verdict.gapsPx?.bottom).toBe(4)
  })

  it('a word the crop sliced is an offender past the canvas edge itself', () => {
    const words = shiftPaintedWords([word('economically', { x0: 90, y0: 1350, x1: 500, y1: 1395 })], { x: 0, y: 45 })
    const verdict = auditPaintedText({ words, canvas: TARGET, contract: contract() })
    expect(verdict.status).toBe('outside_safe_area')
    expect(verdict.offenders[0]).toMatchObject({ text: 'economically', edge: 'bottom' })
    expect(verdict.offenders[0].overshootPx).toBeGreaterThan(54)
  })

  it('tolerates the pixel or two an OCR box wobbles by, and no more', () => {
    // Safe area ends at 1282.5; a box reaching 1286 is inside the 4 px tolerance, 1288 is not —
    // and at 62 px from the edge the word is whole, so it is "inside the margin", not cut.
    const inside = auditPaintedText({ words: [word('near', { x0: 90, y0: 1200, x1: 300, y1: 1286 })], canvas: TARGET, contract: contract() })
    const tight = auditPaintedText({ words: [word('near', { x0: 90, y0: 1200, x1: 300, y1: 1288 })], canvas: TARGET, contract: contract() })
    expect(inside.status).toBe('inside_safe_area')
    expect(tight.status).toBe('inside_margin')
    expect(tight.offenders).toEqual([{ text: 'near', edge: 'bottom', overshootPx: 6, edgeGapPx: 62 }])
  })

  it('ignores the brand mark in the logo region and the brand name anywhere, but counts them', () => {
    // The workspace mark sits in the default logo box (top-right, y 4%–16%), past the 5% margin.
    const withMark = contract(true)
    expect(withMark.protectedRegions.some((region) => region.kind === 'logo')).toBe(true)
    const verdict = auditPaintedText({
      words: [
        word('A47', { x0: 900, y0: 80, x1: 1000, y1: 120 }),          // inside the logo box, 80 px from top: fine either way
        word('MYCO', { x0: 900, y0: 40, x1: 1040, y1: 80 }),          // logo box, 40 px from the top edge — allowed there
        word('Example', { x0: 30, y0: 1310, x1: 200, y1: 1340 }),     // brand name at the bottom-left corner — allowed
        word('body', { x0: 90, y0: 1200, x1: 500, y1: 1280 }),
      ],
      canvas: TARGET,
      contract: withMark,
      brandTokens: brandTokensFor('Example'),
    })
    expect(verdict.status).toBe('inside_safe_area')
    expect(verdict.wordCount).toBe(1)
    expect(verdict.brandWordCount).toBe(3)
  })

  it('a whole word inside the margin keeps the painted slide; one within 20 px of the edge does not', () => {
    // Measured 2026-09-16: the model paints its last line 38–63 px above its own bottom edge on
    // most slides. Those are complete words — flagged, not redrawn. 19 px is a cut.
    const tight = auditPaintedText({ words: [word('VIEWS.', { x0: 90, y0: 1260, x1: 400, y1: 1312 })], canvas: TARGET, contract: contract() })
    const cut = auditPaintedText({ words: [word('VIEWS.', { x0: 90, y0: 1280, x1: 400, y1: 1331 })], canvas: TARGET, contract: contract() })
    expect(tight.status).toBe('inside_margin')
    expect(tight.offenders[0].edgeGapPx).toBe(38)
    expect(cut.status).toBe('outside_safe_area')
    expect(cut.offenders[0].edgeGapPx).toBe(19)
  })

  it('a word cut on one edge is cut even when its worst overshoot is on another', () => {
    // 14 px from the right edge (cut) but 22 px from the bottom: the bottom overshoot is larger
    // (67.5 px margin vs 54), so the worst edge is the bottom — the nearest edge still decides.
    const verdict = auditPaintedText({
      words: [word('EDGE', { x0: 900, y0: 1280, x1: 1066, y1: 1328 })],
      canvas: TARGET,
      contract: contract(),
    })
    expect(verdict.status).toBe('outside_safe_area')
    expect(verdict.offenders).toEqual([{ text: 'EDGE', edge: 'bottom', overshootPx: 46, edgeGapPx: 14 }])
  })

  it('the gate holds text to the 5% floor, not the reference\'s own composition inset', () => {
    // A reference that put its text block in the bottom quarter resolves a contract with a 15%
    // top margin (the cap). A painter that puts its headline at y = 150 px is not unsafe for it.
    const floor = paintedTextSafeArea({
      protectedRegions: [{ id: 'logo', kind: 'logo', box: { x: 0.82, y: 0.04, width: 0.14, height: 0.12 }, source: 'workspace_logo_default', confidence: null }],
    })
    expect(floor.margins).toEqual({ top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 })
    expect(floor.safeArea).toEqual({ x: 0.05, y: 0.05, width: 0.9, height: 0.9 })
    expect(floor.protectedRegions).toHaveLength(1)
    const verdict = auditPaintedText({
      words: [word('HEADLINE', { x0: 90, y0: 150, x1: 700, y1: 230 })],
      canvas: TARGET,
      contract: floor,
    })
    expect(verdict.status).toBe('inside_safe_area')
  })

  it('ENG-1539 — a generated set fails a word inside the Instagram zone; an existing set does not', () => {
    const generated = paintedTextSafeArea(resolveCarouselSafeAreaContract({
      profile: { ...DEFAULT_CAROUSEL_STYLE_PROFILE, safeZoneEnforcement: 'hard' },
      slide: { position: 2, kind: 'body' },
      canvas: TARGET,
    }))
    // 58 px from the left: past the 54 px floor, inside Instagram's 64 px side.
    const between = word('TIGHT', { x0: 58, y0: 400, x1: 180, y1: 460 })
    const advisory = auditPaintedText({ words: [between], canvas: TARGET, contract: contract() })
    const hard = auditPaintedText({ words: [between], canvas: TARGET, contract: generated })
    expect(advisory.status).toBe('inside_safe_area')
    expect(hard.status).toBe('outside_safe_area')

    // Inside the margin rectangle (below 80 px, left of the 64 px side) and inside the 160×90 counter.
    const counter = word('1/5', { x0: 940, y0: 82, x1: 1000, y1: 88 })
    const counterVerdict = auditPaintedText({ words: [counter], canvas: TARGET, contract: generated })
    expect(counterVerdict.status).toBe('outside_safe_area')
    expect(generated.margins.left).toBeCloseTo(64 / 1080, 5)
    expect(generated.margins.top).toBeCloseTo(80 / 1350, 5)
  })

  it('a slide with no usable words is "no text detected", not a pass', () => {
    const verdict = auditPaintedText({ words: [], canvas: TARGET, contract: contract() })
    expect(verdict).toEqual({ status: 'no_text_detected', wordCount: 0, brandWordCount: 0, gapsPx: null, offenders: [] })
  })

  it('checks the left and right edges too', () => {
    const verdict = auditPaintedText({
      words: [word('WIDE', { x0: 20, y0: 600, x1: 1070, y1: 680 })],
      canvas: TARGET,
      contract: contract(),
    })
    expect(verdict.status).toBe('outside_safe_area')
    // 54 px side margins: 34 px past the left, 44 px past the right — the worse edge is reported,
    // and 10 px from the canvas edge is a cut.
    expect(verdict.offenders).toEqual([{ text: 'WIDE', edge: 'right', overshootPx: 44, edgeGapPx: 10 }])
  })
})

describe('ENG-2387 — an edge reading that is not the slide\'s copy never throws the paint away', () => {
  const COPY = [
    'Take the original Tree Runner in Jet Black on a city walk',
    'Allbirds positions this lightweight shoe for everyday walking and commuting through the city.',
  ]
  /** What OCR reads on the staging cover (58907d16 slide 1), away from the edge. */
  const READ: PaintedWordBox[] = [
    word('Take', { x0: 122, y0: 130, x1: 301, y1: 204 }), word('the', { x0: 321, y0: 130, x1: 441, y1: 204 }), word('original', { x0: 462, y0: 131, x1: 755, y1: 224 }),
    word('Tree', { x0: 122, y0: 228, x1: 308, y1: 298 }), word('Runner', { x0: 326, y0: 227, x1: 647, y1: 299 }), word('in', { x0: 662, y0: 225, x1: 743, y1: 297 }),
    word('Jet', { x0: 118, y0: 323, x1: 234, y1: 394 }), word('Black', { x0: 247, y0: 318, x1: 481, y1: 394 }), word('on', { x0: 499, y0: 347, x1: 595, y1: 396 }),
    word('city', { x0: 122, y0: 416, x1: 259, y1: 506 }), word('walk', { x0: 275, y0: 414, x1: 461, y1: 486 }),
    word('Allbirds', { x0: 122, y0: 538, x1: 237, y1: 563 }), word('positions', { x0: 249, y0: 538, x1: 386, y1: 570 }), word('this', { x0: 397, y0: 538, x1: 450, y1: 563 }),
    word('lightweight', { x0: 463, y0: 538, x1: 631, y1: 570 }), word('shoe', { x0: 642, y0: 538, x1: 714, y1: 563 }),
    word('for', { x0: 122, y0: 580, x1: 163, y1: 606 }), word('everyday', { x0: 174, y0: 581, x1: 310, y1: 613 }), word('walking', { x0: 320, y0: 581, x1: 433, y1: 613 }),
    word('and', { x0: 445, y0: 581, x1: 499, y1: 606 }), word('commuting', { x0: 512, y0: 581, x1: 676, y1: 613 }),
    word('through', { x0: 122, y0: 622, x1: 239, y1: 654 }), word('the', { x0: 250, y0: 622, x1: 298, y1: 647 }), word('city.', { x0: 309, y0: 622, x1: 367, y1: 654 }),
  ]
  const atRight = (text: string, x1 = 1080) => word(text, { x0: 990, y0: 507, x1, y1: 523 }, 56)
  const atLeft = (text: string) => word(text, { x0: 0, y0: 507, x1: 90, y1: 523 })
  const audit = (words: PaintedWordBox[], copyLines: string[] | undefined = COPY) =>
    auditPaintedText({ words, canvas: TARGET, contract: contract(), ...(copyLines ? { copyLines } : {}) })
  const without = (...texts: string[]) => READ.filter((read) => !texts.includes(read.text))

  it('keeps the staging cover: a "he" in the shop window, every word of the copy read inside', () => {
    const verdict = audit([...READ, atRight('he')])
    expect(verdict.status).toBe('inside_margin')
    expect(verdict.offenders).toEqual([{ text: 'he', edge: 'right', overshootPx: 54, edgeGapPx: 0, notCopy: true }])
  })

  it('without the copy, every word at the edge counts, as before', () => {
    expect(auditPaintedText({ words: [...READ, atRight('he')], canvas: TARGET, contract: contract() }).status).toBe('outside_safe_area')
    expect(audit([...READ, atRight('he')], []).status).toBe('outside_safe_area')
  })

  it('the same "he" at the LEFT edge is what is left of "the" there: redrawn', () => {
    expect(audit([...READ, atLeft('he')]).status).toBe('outside_safe_area')
  })

  it('"th" at the RIGHT edge is what is left of "the" there: redrawn; at the left edge it is not', () => {
    expect(audit([...READ, atRight('th')]).status).toBe('outside_safe_area')
    expect(audit([...READ, atLeft('ch')]).status).toBe('inside_margin')
  })

  it('"he" at the right edge is redrawn while one "the" of the copy was not read inside', () => {
    const oneThe = READ.filter((read) => !(read.text === 'the' && read.y0 === 622))
    expect(audit([...oneThe, atRight('he')]).status).toBe('outside_safe_area')
  })

  it('a copy word at the edge is redrawn, whole, cut, misread or with a letter lost', () => {
    for (const text of ['Runner', 'Runn', 'RUNNERY,', 'Rumner', 'unner', 'lightw']) expect(audit([...READ, atRight(text)]).status, text).toBe('outside_safe_area')
    for (const text of ['walking', 'king', 'ommuting']) expect(audit([...READ, atLeft(text)]).status, text).toBe('outside_safe_area')
  })

  it('a word that stops a few pixels short of the edge is not cut there: either end of a copy word counts', () => {
    expect(audit([...READ, atRight('he', 1070)]).status).toBe('outside_safe_area')
  })

  it('a garbled reading at the edge is redrawn while any copy word, short ones too, is missing inside', () => {
    expect(audit([...without('commuting'), atRight('xqz')]).status).toBe('outside_safe_area')
    expect(audit([...without('on'), atRight('xqz')]).status).toBe('outside_safe_area')
    expect(audit([...READ, atRight('xqz')]).status).toBe('inside_margin')
  })

  it('a slide whose copy OCR cannot read keeps the old rule', () => {
    expect(audit([atRight('xqz')], ['افتتاح الخط الأزرق في دبي']).status).toBe('outside_safe_area')
  })

  it('copy with a word OCR never counts (one character, another script) keeps the old rule', () => {
    const stray = atRight('he')
    for (const line of ['Now $5', 'Up 5% today', 'You and I', '城 市 漫 步', 'د ب ي', 'Москва рядом', 'In ١٢ days']) {
      // Every word the OCR can count is read inside; the one it cannot may be the one cut.
      const read = line.split(' ').filter((text) => text.replace(/[^\p{L}\p{N}]/gu, '').length > 1).map((text, index) => word(text, { x0: 100, y0: 800 + index * 60, x1: 300, y1: 840 + index * 60 }))
      expect(audit([...READ, ...read, stray], [...COPY, line]).status, line).toBe('outside_safe_area')
    }
    const counted = ['Costs', '50', 'today'].map((text, index) => word(text, { x0: 100, y0: 800 + index * 60, x1: 300, y1: 840 + index * 60 }))
    expect(audit([...READ, ...counted, stray], [...COPY, 'Costs 50 today']).status).toBe('inside_margin')
  })

  it('the article "a" in the copy: a reading that holds its letter is redrawn', () => {
    expect(audit([...READ, atRight('aL')]).status).toBe('outside_safe_area')
    expect(audit([...READ, atRight('xq')]).status).toBe('inside_margin')
  })

  it('two copy words OCR ran together are read; a stray beside a copy word that is cut never hides it', () => {
    const merged = [...without('Take').filter((read) => read.y0 !== 130 || read.text !== 'the'), word('Takethe', { x0: 122, y0: 130, x1: 441, y1: 204 })]
    expect(audit([...merged, atRight('he')]).status).toBe('inside_margin')
    const cut = audit([...without('city.'), atRight('he'), word('city.', { x0: 1010, y0: 622, x1: 1080, y1: 654 })])
    expect(cut.status).toBe('outside_safe_area')
    expect(cut.offenders.find((offender) => offender.text === 'city.')).not.toHaveProperty('notCopy')
  })

  it('a word below the bottom of the kept rows is redrawn, and a stray there is not', () => {
    const below = (text: string) => word(text, { x0: 200, y0: 1320, x1: 320, y1: 1360 })
    expect(audit([...READ, below('Runner')]).status).toBe('outside_safe_area')
    expect(audit([...READ, below('28')]).status).toBe('inside_margin')
  })

  it('a generated set still fails a word in its zone that is clear of the edge, and any word in the slide counter', () => {
    const generated = paintedTextSafeArea(resolveCarouselSafeAreaContract({
      profile: { ...DEFAULT_CAROUSEL_STYLE_PROFILE, safeZoneEnforcement: 'hard' }, slide: { position: 2, kind: 'body' }, canvas: TARGET,
    }))
    const hard = (extra: PaintedWordBox) => auditPaintedText({ words: [...READ, extra], canvas: TARGET, contract: generated, copyLines: COPY }).status
    expect(hard(atRight('he'))).toBe('inside_margin')
    expect(hard(word('xqz', { x0: 40, y0: 700, x1: 120, y1: 730 }))).toBe('outside_safe_area')
    expect(hard(word('1/5', { x0: 1000, y0: 10, x1: 1070, y1: 40 }))).toBe('outside_safe_area')
  })
})

describe('ENG-712 — reading words out of a recognition', () => {
  it('keeps confident words of two or more letters and drops the rest', () => {
    const words = collectPaintedWords({
      data: {
        blocks: [{
          confidence: 90,
          paragraphs: [{
            confidence: 90,
            text: 'THE $3B ROUND — • x',
            bbox: { x0: 0, y0: 0, x1: 500, y1: 100 },
            lines: [{
              text: 'THE $3B ROUND — • x',
              words: [
                { text: 'THE', confidence: 96, bbox: { x0: 0, y0: 0, x1: 100, y1: 50 } },
                { text: '$3B', confidence: 92, bbox: { x0: 110, y0: 0, x1: 180, y1: 50 } },
                { text: 'ROUND', confidence: 40, bbox: { x0: 190, y0: 0, x1: 300, y1: 50 } },  // low confidence
                { text: '—', confidence: 95, bbox: { x0: 310, y0: 0, x1: 330, y1: 50 } },      // no letters
                { text: '•', confidence: 95, bbox: { x0: 340, y0: 0, x1: 350, y1: 50 } },
                { text: 'x', confidence: 95, bbox: { x0: 360, y0: 0, x1: 370, y1: 50 } },      // one glyph
                { text: 'flat', confidence: 95, bbox: { x0: 380, y0: 50, x1: 420, y1: 50 } },  // zero height
              ],
            }],
          }],
        }],
      },
    })
    expect(words.map((entry) => entry.text)).toEqual(['THE', '$3B'])
  })

  it('reads nothing from a recognition with no blocks, and from lines that carry no words', () => {
    expect(collectPaintedWords({ data: { blocks: null } })).toEqual([])
    expect(collectPaintedWords({
      data: { blocks: [{ confidence: 1, paragraphs: [{ confidence: 1, text: 'x', bbox: { x0: 0, y0: 0, x1: 1, y1: 1 }, lines: [{ text: 'x' }] }] }] },
    })).toEqual([])
  })
})

describe('brandTokensFor', () => {
  it('splits a multi-word brand name and keeps the whole name too', () => {
    expect([...brandTokensFor('Berita KS')].sort()).toEqual(['berita', 'beritaks', 'ks'])
    expect(brandTokensFor(undefined).size).toBe(0)
    expect(brandTokensFor('A').size).toBe(0)
  })
})

describe('ENG-889 — placeholder words painted on a label', () => {
  it('finds "HEADLINE" on a pill, and a two-word placeholder, that the copy does not contain', () => {
    expect(placeholderWordsIn(['HEADLINE', 'Etihad', 'Rail', 'opens'], ['Etihad Rail opens'])).toEqual(['headline'])
    expect(placeholderWordsIn(['Text', 'here', 'Lorem', 'ipsum'], ['Etihad Rail opens'])).toEqual(['lorem', 'ipsum', 'text here'])
  })

  it('a word the copy itself uses is not a placeholder', () => {
    expect(placeholderWordsIn(['Title', 'race', 'heats', 'up'], ['Title race heats up'])).toEqual([])
    expect(placeholderWordsIn([], ['Etihad Rail opens'])).toEqual([])
  })

  it.each([
    ['The Label', ['THE', 'LABEL', 'Etihad', 'Rail', 'opens'], 'label'],
    ['Headline Media', ['HEADLINE', 'MEDIA', 'Etihad', 'Rail', 'opens'], 'headline'],
  ])('the brand "%s" painting its own name is not a placeholder', (brandName, painted, word) => {
    expect(placeholderWordsIn(painted, ['Etihad Rail opens'])).toEqual([word])
    expect(placeholderWordsIn(painted, ['Etihad Rail opens'], brandTextTokens({ brandName }))).toEqual([])
  })
})

describe('ENG-889 — the brand\'s own text', () => {
  it('"A47 Media" painting "A47", "@a47media" or its whole name is brand text; another name is not', () => {
    const tokens = brandTextTokens({ brandName: 'A47 Media' })
    expect(isBrandText('A47', tokens)).toBe(true)
    expect(isBrandText('@a47media', tokens)).toBe(true)
    expect(isBrandText('A47 MEDIA', tokens)).toBe(true)
    expect(isBrandText('Paramount', tokens)).toBe(false)
    expect(isBrandText('A47 Paramount', tokens)).toBe(false)
    expect(brandJudgeAllowedText('A47 Media')).toEqual(['A47 Media', '@a47media'])
  })

  it('word by word, never a substring: "The Label" does not make another masthead brand text', () => {
    const tokens = brandTextTokens({ brandName: 'The Label' })
    expect(isBrandText('THE LABEL', tokens)).toBe(true)
    expect(isBrandText('THE WALL STREET JOURNAL', tokens)).toBe(false)
  })

  it('the workspace logo\'s wordmark joins the brand text', () => {
    const tokens = brandTextTokens({ brandName: 'A47', logoWords: ['A47', 'NEWSROOM'] })
    expect(isBrandText('Newsroom', tokens)).toBe(true)
    expect(isBrandText('A47 NEWSROOM', tokens)).toBe(true)
  })
})

describe('ENG-996 — numbers painted on a slide match its copy or are left out', () => {
  // Staging cee2812e (ENG-975's exact-copy proof, Torchlight 10), slide 3: a phone in the picture.
  const FOUNDER = [
    'The founder is in the group chats, approving the payments, handling the customer complaint personally.',
    'They know exactly which part of the operation is about to become a problem, often before anyone else does.',
  ]
  // Prod 938668b8 (A47 social posts), slide 3: a painted receipt whose numbers ARE the copy's.
  const NECKLACE = [
    'A necklace bill adds up fast',
    "In Gulf News's illustrative 20g, 22K example: Dh5,785 for gold + Dh1,157 making charge + Dh347.10 VAT = Dh7,289.10 paid.",
  ]

  it('reads a number by its value: commas and a zero decimal part do not change it', () => {
    expect(numberValuesIn('Dh5,785.00 and Dh347.10, 2026 · 26% · 20g')).toEqual(['5785', '347.1', '2026', '26', '20'])
    expect(numberValuesIn('$1,250.00')).toEqual(['1250'])
    expect(numberValuesIn('APPROVED')).toEqual([])
  })

  it('finds a number OCR read in the picture that the copy never says', () => {
    expect(paintedNumbersNotInCopy(['APPROVED', 'Payment', 'Sent', '$1,250.00', 'THE', 'FOUNDER'], FOUNDER)).toEqual(['$1,250.00'])
    // The jewellery bill on prod 938668b8 slide 2: invented totals against copy with no numbers.
    expect(paintedNumbersNotInCopy(['AED', '4,900.00', 'AED', '600.00', '5%'], ['Start with the full jewellery bill'])).toEqual(['4,900.00', '600.00', '5%'])
  })

  it('a number the copy has, written another way, is not invented; nor is the brand\'s own name', () => {
    expect(paintedNumbersNotInCopy(['Dh5,785.00', 'Dh1,157', 'Dh347.10', 'Dh7,289.10', '22K'], NECKLACE)).toEqual([])
    expect(paintedNumbersNotInCopy(['A47', 'news'], FOUNDER, brandTextTokens({ brandName: 'A47 news ai' }))).toEqual([])
    expect(paintedNumbersNotInCopy(['A47'], FOUNDER)).toEqual(['A47'])
    expect(paintedNumbersNotInCopy([], FOUNDER)).toEqual([])
  })

  it('a number from ANOTHER slide\'s copy is still not this slide\'s', () => {
    expect(paintedNumbersNotInCopy(['Dh5,785'], ['Start with the full jewellery bill'])).toEqual(['Dh5,785'])
  })

  it('a copy number OCR read with its comma as a point, or with a leading zero, is still the copy\'s (review round 1)', () => {
    expect(paintedNumbersNotInCopy(['Dh7.289.10', '01'], NECKLACE.concat('Due on 1 October'))).toEqual([])
    // Prod 7ec43d6c slide 3: OCR read the copy's "Dh1,157" as two words.
    expect(paintedNumbersNotInCopy(['Dh1', '157'], NECKLACE)).toEqual([])
    // …but digits from inside a figure are not that figure (review round 2).
    expect(paintedNumbersNotInCopy(['78', '85%', '202'], [...NECKLACE, 'In 2026'])).toEqual(['78', '85%', '202'])
  })

  it('an all-digit brand word exempts only itself; a re-lettered mark is its digits behind one letter (review round 2)', () => {
    const contract = paintedTextSafeArea({ protectedRegions: [] } as never)
    const box = (text: string): PaintedWordBox => ({ text, confidence: 95, x0: 300, y0: 300, x1: 400, y1: 340 })
    const torchlight = brandTextTokens({ brandName: 'Torchlight 10' })
    const numberWords = paintedNumberWords({ words: ['10', '$1,100', '10%', '15:10'].map(box), canvas: TARGET, contract, brandTokens: torchlight })
    expect(numberWords).toEqual(['$1,100', '10%', '15:10'])
    // As the renderer composes them: the brand's own "10" never excuses "10%".
    expect(paintedNumbersNotInCopy(numberWords, ['Rates rose this year'], torchlight)).toEqual(['$1,100', '10%', '15:10'])
    const a47 = brandTextTokens({ brandName: 'A47 Media' })
    expect(paintedNumberWords({ words: ['L47', '1.47', '$1,470', '347.10'].map(box), canvas: TARGET, contract, brandTokens: a47 }))
      .toEqual(['$1,470', '347.10'])
    expect(numberValuesIn('01')).toEqual(['1'])
  })

  it('only a confidently read word, on the slide and outside the brand mark, can fail it (review round 1)', () => {
    const contract = paintedTextSafeArea({ protectedRegions: [{ kind: 'logo', box: { x: 0.8, y: 0.9, width: 0.15, height: 0.08 } }] } as never)
    const box = (text: string, confidence: number, x0: number, y0: number): PaintedWordBox => ({ text, confidence, x0, y0, x1: x0 + 100, y1: y0 + 40 })
    expect(paintedNumberWords({
      words: [
        box('$1,250.00', 91, 300, 300),
        box('1.477', 62, 300, 400), // texture read as digits
        box('A4?', 95, 900, 1250), // the stylised logo, in its region
        box('Payment', 95, 300, 500), // no digit
        box('2026', 95, 300, 1400), // cropped off the slide
        box('T0', 84, 300, 600), // one digit beside a letter: texture (prod 992336e0)
        box('L47', 86, 900, 90), // the re-lettered "A47" mark, outside its region (prod ac6216c6)
        box('15:10', 92, 300, 700), // a painted departure board (prod df3d5550)
      ],
      canvas: TARGET,
      contract,
      brandTokens: brandTextTokens({ brandName: 'A47' }),
    })).toEqual(['$1,250.00', '15:10'])
  })
})

describe('ENG-994 — what the judge calls unexpected but is the slide\'s own copy', () => {
  const vocabulary = paintedCopyVocabulary([
    'A necklace bill adds up fast',
    "In Gulf News's illustrative 20g, 22K example: Dh5,785 for gold + Dh1,157 making charge + Dh347.10 VAT = Dh7,289.10 paid.",
  ])
  const brand = brandTextTokens({ brandName: 'A47 news ai' })

  it('a label made of the copy\'s words and numbers is the copy (prod 938668b8 slide 3, held for nothing)', () => {
    expect(isPaintedCopyText('Gold (20g, 22K)', vocabulary, brand)).toBe(true)
    expect(isPaintedCopyText('Dh5,785.00', vocabulary, brand)).toBe(true)
    expect(isPaintedCopyText('Making charges', vocabulary, brand)).toBe(true)
  })

  it('a word or a number the copy never says is not', () => {
    expect(isPaintedCopyText('VAT (5%)', vocabulary, brand)).toBe(false)
    expect(isPaintedCopyText('Total Paid', vocabulary, brand)).toBe(false)
    expect(isPaintedCopyText('AED XXX.XX', vocabulary, brand)).toBe(false)
    expect(isPaintedCopyText('lorem', vocabulary, brand)).toBe(false)
    expect(isPaintedCopyText('1 October 2026', vocabulary, brand)).toBe(false)
    expect(isPaintedCopyText('', vocabulary, brand)).toBe(false)
    expect(isPaintedCopyText('...', vocabulary, brand)).toBe(false)
  })

  it('words alone must be a run of one copy line: filler reusing copy words out of order, or a lone letter, is not copy (review round 1)', () => {
    expect(isPaintedCopyText('A necklace bill', vocabulary, brand)).toBe(true)
    expect(isPaintedCopyText('Bill necklace', vocabulary, brand)).toBe(false)
    expect(isPaintedCopyText('Gold paid', vocabulary, brand)).toBe(false)
    expect(isPaintedCopyText('s', vocabulary, brand)).toBe(false)
  })
})

describe('ENG-995 — an end card\'s line painted twice', () => {
  const brand = brandTextTokens({ brandName: 'A47 social posts' })

  it('names the line the two-card Ending carried twice (prod dca6e9d0)', () => {
    const painted = ['A47', 'Who\'s', 'watching', 'with', 'you?', 'Follow', 'A47', 'for', 'quick', 'updates', 'Who\'s', 'watching', 'with', 'you?', 'Follow', 'A47', 'for', 'quick', 'updates']
    expect(copyLinesPaintedTwice(painted, ['Who\'s watching with you?', 'Follow A47 for quick updates'], brand))
      .toEqual(['Who\'s watching with you?', 'Follow A47 for quick updates'])
  })

  it('ENG-1366 — on a story slide, only a line of two or more long words counts (a one-word line reused as a label never does)', () => {
    const painted = ['Public', 'lot', 'permits', 'Public', 'lot', 'permits', 'Lagos', 'Lagos', 'unauthorised', 'work']
    expect(copyLinesPaintedTwice(painted, ['Public lot permits', 'Lagos', 'Unauthorised work'], brand, { minWords: 2 })).toEqual(['Public lot permits'])
    expect(copyLinesPaintedTwice(painted, ['Public lot permits', 'Lagos', 'Unauthorised work'], brand)).toEqual(['Public lot permits', 'Lagos'])
  })

  it('passes the follow line painted once, with the brand\'s mark beside it', () => {
    expect(copyLinesPaintedTwice(['A47', 'news', 'Follow', 'A47', 'for', 'more'], ['Follow A47 for more'], brand)).toEqual([])
  })

  it('never judges a line by its short words or the brand alone', () => {
    expect(copyLinesPaintedTwice(['A47', 'for', 'for', 'A47'], ['A47 for'], brand)).toEqual([])
    // "follow" twice but "more" once: not the line again.
    expect(copyLinesPaintedTwice(['Follow', 'A47', 'for', 'more', 'follow'], ['Follow A47 for more'], brand)).toEqual([])
  })
})

describe('copyWordsUnread (ENG-1949)', () => {
  const headline = 'UAE adds two-year car registration option'
  const subtitle = 'From January 1, 2027, eligible light-vehicle owners can request two years instead of one.'

  it("names the painted line OCR lost (production a69e3372: the subtitle's second line)", () => {
    const ocr = ['UAE', 'adds', 'two-year', 'car', 'registration', 'option', 'FROM', 'JANUARY', '1,', '2027,', 'ELIGIBLE', 'LIGHT-VEHICLE']
    expect(copyWordsUnread(ocr, [headline, subtitle])).toEqual(['owners', 'request', 'years', 'instead'])
  })

  it('passes copy OCR read in full, however it split the words', () => {
    const ocr = ['UAE', 'adds', 'two-', 'year', 'car', 'registration', 'option', 'FROM', 'JANUARY', '1,', '2027,', 'ELIGIBLE', 'LIGHT', 'VEHICLE',
      'OWNERS', 'CAN', 'REQUEST', 'TWO', 'YEARS', 'INSTEAD', 'OF', 'ONE.']
    expect(copyWordsUnread(ocr, [headline, subtitle])).toEqual([])
  })

  it('lets one or two misread words pass: OCR noise, not a lost line', () => {
    const ocr = ['UAE', 'adds', 'two-year', 'car', 'reglstration', 'optlon', 'FROM', 'JANUARY', '2027,', 'ELIGIBLE', 'LIGHT-VEHICLE',
      'OWNERS', 'REOUEST', 'YEARS', 'INSTEAD']
    expect(copyWordsUnread(ocr, [headline, subtitle])).toEqual([])
  })

  it("never counts the brand's own words or short words", () => {
    const brand = new Set(['torchlight'])
    expect(copyWordsUnread(['Follow'], ['Follow Torchlight for more of it'], brand)).toEqual([])
  })

  describe('words OCR read, only written differently (ENG-1949 follow-up)', () => {
    const quote = "“You don't sell jets, you're selling time.” — Kenn Ricci, 42:32"

    it('reads contractions from the part before the apostrophe', () => {
      const copy = ["We don't, won't, can't stop"]
      expect(copyWordsUnread(['We', 'don', 'won', 'can', 'stop'], copy)).toEqual([])
    })

    it('reads timestamps whose digit groups OCR split apart', () => {
      const copy = ['Clips at 42:32, 51:10, 63:05 later']
      expect(copyWordsUnread(['Clips', 'at', '42', '51', '63', '32', '10', '05', 'later'], copy)).toEqual([])
    })

    it('reads long words OCR got one letter wrong in', () => {
      const copy = ['Selling private aviation services']
      expect(copyWordsUnread(['Se1ling', 'prlvate', 'aviatlon', 'services'], copy)).toEqual([])
    })

    it('still names a lost line: a dropped letter is not a misread ("year" is not "years")', () => {
      const ocr = ['UAE', 'adds', 'two-year', 'car', 'registration', 'option', 'FROM', 'JANUARY', '1,', '2027,', 'ELIGIBLE', 'LIGHT-VEHICLE']
      expect(copyWordsUnread(ocr, [headline, subtitle])).toEqual(['owners', 'request', 'years', 'instead'])
    })

    it('still names a lost quote line when OCR read none of it', () => {
      expect(copyWordsUnread(['Kenn', 'Ricci,'], [quote])).toEqual(['dont', 'sell', 'jets', 'youre', 'selling', 'time'])
    })
  })
})

describe('copyWordsUnread — one word, each appearance counted (ENG-2060)', () => {
  const headline = 'West Terminal links three transport networks'
  const body = "The Metro extension connects Al Maktoum Airport's West Terminal to an airport express line."
  const bodyRead = ['The', 'Metro', 'extension', 'connects', 'Al', 'Maktoum', "Airport's", 'West', 'Terminal', 'to', 'an', 'airport', 'express', 'line.']

  it("production 56924e02: the headline's pair, unread, is not covered by the body's", () => {
    const ocr = ['links', 'three', 'transport', 'networks', ...bodyRead]
    expect(copyWordsUnread(ocr, [headline, body])).toEqual([])
    expect(copyWordsUnread(ocr, [headline, body], new Set(), { minRun: 1, countRepeats: true })).toEqual(['West', 'Terminal'])
  })

  it('passes when every appearance was read', () => {
    const ocr = ['West', 'Terminal', 'links', 'three', 'transport', 'networks', ...bodyRead]
    expect(copyWordsUnread(ocr, [headline, body], new Set(), { minRun: 1, countRepeats: true })).toEqual([])
  })
})

describe('copyWordsLostInPaste (ENG-2060)', () => {
  const copy = ['West Terminal links three transport networks', 'The Metro extension connects West Terminal.']
  const painted = ['West', 'Terminal', 'links', 'three', 'transport', 'networks', 'The', 'Metro', 'extension', 'connects', 'West', 'Terminal.']

  it('names a copy word the composite no longer reads, per appearance', () => {
    const pasted = painted.slice(2)
    expect(copyWordsLostInPaste(painted, pasted, copy)).toEqual(['west', 'terminal'])
  })

  it('a word OCR splits in two on the composite is still read (review)', () => {
    const pasted = painted.map((word) => (word === 'transport' ? 'trans port' : word)).flatMap((word) => word.split(' '))
    expect(copyWordsLostInPaste(painted, pasted, copy)).toEqual([])
  })

  it('ignores short words, words outside the copy, and a one-letter misread', () => {
    const pasted = ['West', 'Termlnal', 'links', 'three', 'transport', 'networks', 'Metro', 'extension', 'connects', 'West', 'Terminal.', 'il', 'Za)']
    expect(copyWordsLostInPaste([...painted, 'SALE'], pasted, copy)).toEqual([])
  })
})

/** ENG-2133 — a painted headline's capital height, read off its OCR word boxes. */
describe('paintedHeadlineCapHeightPx (ENG-2133)', () => {
  const word = (text: string, height: number): PaintedWordBox => ({ text, confidence: 95, x0: 0, y0: 100, x1: 200, y1: 100 + height })
  const copy = { headline: 'Etihad Rail opens Dubai station', other: 'The station opens in September.' }

  it('the median height of headline words with no descender and a capital or ascender', () => {
    expect(paintedHeadlineCapHeightPx([word('Etihad', 60), word('Rail', 62), word('Dubai', 64)], copy)).toBe(62)
    expect(paintedHeadlineCapHeightPx([word('ETIHAD', 60), word('RAIL', 70)], copy)).toBe(65)
  })

  it('leaves out words the rest of the copy shares, descending words and x-height words', () => {
    // "opens" and "station" are in the body too; "opens" also descends.
    expect(paintedHeadlineCapHeightPx([word('Etihad', 60), word('opens', 90), word('station', 90), word('Rail', 60)], copy)).toBe(60)
    const lower = { headline: 'rain over a new mosque', other: '' }
    // "rain", "over", "a" and "new" are only x-height; "mosque" descends.
    expect(paintedHeadlineCapHeightPx([word('rain', 30), word('over', 30), word('new', 30), word('mosque', 50)], lower)).toBeNull()
    // A comma hangs under the baseline too.
    expect(paintedHeadlineCapHeightPx([word('Etihad,', 80), word('Rail', 60), word('Dubai', 60)], copy)).toBe(60)
  })

  it('is null with fewer than two measured words', () => {
    expect(paintedHeadlineCapHeightPx([word('Etihad', 60)], copy)).toBeNull()
    expect(paintedHeadlineCapHeightPx([], copy)).toBeNull()
  })
})

describe('paintedCopyBlockEdgesPx (ENG-2208)', () => {
  const word = (text: string, x0: number, y0: number): PaintedWordBox => ({ text, confidence: 95, x0, y0, x1: x0 + 120, y1: y0 + 40 })

  it('the top and left edge of the copy\'s runs of words, the photo\'s own lettering left out', () => {
    const words = [word('SALE', 10, 200), word('Etihad', 96, 930), word('Rail', 240, 932), word('opens', 380, 931), word('September.', 98, 1040)]
    expect(paintedCopyBlockEdgesPx(words, 'Etihad Rail opens The station opens in September.')).toEqual({ top: 930, left: 96 })
  })

  it('review — "THE BANK" on a sign near the top is not the copy, though both words are in it', () => {
    const copy = 'Bank shares rise as the market opens'
    const words = [word('THE', 30, 120), word('BANK', 160, 120), word('Bank', 96, 940), word('shares', 230, 940), word('rise', 380, 940)]
    expect(paintedCopyBlockEdgesPx(words, copy)).toEqual({ top: 940, left: 96 })
  })

  it('is null with no run of the copy read', () => {
    expect(paintedCopyBlockEdgesPx([word('Etihad', 96, 930), word('SALE', 10, 200), word('Rail', 240, 932)], 'Etihad Rail')).toBeNull()
  })
})
