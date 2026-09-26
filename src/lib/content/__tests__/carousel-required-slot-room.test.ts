/**
 * ENG-847 — no required text slot may have room for 0 words.
 *
 * The layout compiler lays each text block the scan read over the archetype's slot and marks it
 * required. Where the archetype FORBIDS that slot, its 0–0 words and 0 lines came along, and the
 * copy budget floored the result to one word on one line. The fixtures below are the stored
 * shapes, read on 26 Sept 2026:
 *  - staging, Torchlight 10 (brand kit 551c8c27, "Rest of World deck"): Ending body, 12 words read;
 *  - production, Saqib (brand kit ee701947): two small label headlines, 2 and 3 words read;
 *  - production, A47 social posts (brand kit 09a9ab1b, a complete carousel): slide 1 body, 8 read.
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CAROUSEL_STYLE_PROFILE,
  RECOVERED_COVER_HEADLINE_WARNING,
  carouselStyleProfileSchema,
  ensureRequiredSlotHasRoom,
  observedWordRange,
  resolveCarouselSlideTextSlots,
  widenObservedWordWindow,
  type CarouselReferenceLayout,
  type CarouselSlideArchetype,
  type CarouselStyleProfile,
  type CarouselTextSlotContract,
} from '@/lib/content/carousel-style-profile'
import { resolveCarouselCopySlots } from '@/lib/content/carousel-copy-fit'
import { compileCarouselReferenceLayouts } from '@/lib/content/compile-carousel-reference-layout'
import type { ReferenceCarouselAnalysis } from '@/lib/content/eval/carousel-reference-analysis'

type Box = CarouselTextSlotContract['box']
type Typography = NonNullable<CarouselTextSlotContract['typography']>

/** A slot as the compiler stored it when the archetype forbade it: required, 0–0 words, 0 lines. */
function zeroRoomSlot(box: Box, observedWords: number | undefined, typography?: Typography): CarouselTextSlotContract {
  return {
    presence: 'required',
    box,
    align: 'left',
    verticalAlign: 'top',
    targetLines: 0,
    minLines: 0,
    maxLines: 0,
    minWords: 0,
    maxWords: 0,
    overflow: 'hide_optional',
    ...(observedWords != null ? { observedWords } : {}),
    ...(typography ? { typography } : {}),
  }
}

const FORBIDDEN: CarouselTextSlotContract = {
  presence: 'forbidden',
  box: { x: 0, y: 0, width: 0.02, height: 0.02 },
  align: 'left',
  verticalAlign: 'top',
  targetLines: 0,
  minLines: 0,
  maxLines: 0,
  minWords: 0,
  maxWords: 0,
  overflow: 'fit',
}

const layout = (fields: Partial<CarouselReferenceLayout>): CarouselReferenceLayout => ({
  source: 'reconciled_component_analysis',
  confidence: 0.95,
  warnings: [],
  overlayTreatments: [],
  ...fields,
})

const archetype = (id: string, base: CarouselSlideArchetype, slots: Partial<CarouselSlideArchetype['slots']>): CarouselSlideArchetype => ({
  ...base,
  id,
  slots: { ...base.slots, ...slots },
})

const [defaultCover, , defaultText, , defaultClose] = DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes

// ─── Stored shapes ───

/** Torchlight 10's Ending (staging 551c8c27, position 5): headline forbidden, a 12-word line read as body. */
const T10_ENDING_BODY = zeroRoomSlot(
  { x: 0.2866666666666667, y: 0.5193333333333333, width: 0.42833333333333334, height: 0.066 },
  12,
  { family: 'sans', sizePx: 34, weight: 400, lineHeight: 1.32, letterSpacingEm: 0 },
)
/** Saqib's terminal card (production ee701947, position 2): a 2-word label read as headline. */
const SAQIB_TERMINAL_LABEL = zeroRoomSlot(
  { x: 0.084, y: 0.087, width: 0.168, height: 0.02 },
  2,
  { family: 'serif', sizePx: 16, weight: 700, lineHeight: 1.2, letterSpacingEm: 0.15, color: '#b25433' },
)
/** Saqib's comparison card (production ee701947, position 4): a 3-word label read as headline. */
const SAQIB_COMPARISON_LABEL = zeroRoomSlot(
  { x: 0.083, y: 0.085, width: 0.258, height: 0.024 },
  3,
  { family: 'serif', sizePx: 19, weight: 700, lineHeight: 1.2, letterSpacingEm: 0.15, color: '#b85d38' },
)
/** A47 social posts (production 09a9ab1b, position 1): an 8-word caption read as body. */
const A47_BAND_BODY = zeroRoomSlot(
  { x: 0.035, y: 0.7915265635507733, width: 0.9316666666666666, height: 0.20242098184263613 },
  8,
  { family: 'sans', sizePx: 69, weight: 400, lineHeight: 1.32, letterSpacingEm: 0 },
)

function torchlightSet(): CarouselStyleProfile {
  return carouselStyleProfileSchema.parse({
    ...DEFAULT_CAROUSEL_STYLE_PROFILE,
    slideArchetypes: [
      archetype('cover-card', defaultCover, { body: FORBIDDEN }),
      archetype('text-editorial-black', defaultText, { headline: FORBIDDEN }),
      archetype('closing-cta-magenta', defaultClose, { body: FORBIDDEN }),
    ],
    referenceKind: 'reference_set',
    referenceCount: 5,
    referenceSequence: [
      {
        position: 1, archetypeId: 'cover-card', slideClass: 'cover', layout: layout({
          headlineSlot: { ...FORBIDDEN, presence: 'required', box: { x: 0.1, y: 0.08, width: 0.8, height: 0.25 }, minWords: 6, maxWords: 15, minLines: 2, targetLines: 3, maxLines: 4 },
          // ENG-846's misread headline: stays forbidden at read time.
          bodySlot: zeroRoomSlot({ x: 0.10166, y: 0.09466, width: 0.71833, height: 0.16666 }, 11),
          warnings: ['invalid_components_dropped:2', RECOVERED_COVER_HEADLINE_WARNING],
        }),
      },
      {
        position: 2, archetypeId: 'text-editorial-black', slideClass: 'content', layout: layout({
          headlineSlot: FORBIDDEN,
          bodySlot: { ...FORBIDDEN, presence: 'required', box: { x: 0.10166, y: 0.324, width: 0.72, height: 0.13266 }, minWords: 25, maxWords: 80, minLines: 2, targetLines: 4, maxLines: 12, observedWords: 21 },
        }),
      },
      {
        position: 5, archetypeId: 'closing-cta-magenta', slideClass: 'closing', layout: layout({
          headlineSlot: { ...FORBIDDEN, box: { x: 0.15, y: 0.46, width: 0.7, height: 0.18 }, minWords: 5, maxWords: 18 },
          bodySlot: T10_ENDING_BODY,
        }),
      },
    ],
  })
}

function saqibSet(): CarouselStyleProfile {
  return carouselStyleProfileSchema.parse({
    ...DEFAULT_CAROUSEL_STYLE_PROFILE,
    slideArchetypes: [
      defaultCover,
      archetype('terminal-card', defaultText, { headline: FORBIDDEN }),
      archetype('dual-card-comparison', defaultText, { headline: FORBIDDEN }),
      defaultClose,
    ],
    referenceKind: 'reference_set',
    referenceCount: 3,
    referenceSequence: [
      {
        position: 2, archetypeId: 'terminal-card', slideClass: 'content', layout: layout({
          headlineSlot: SAQIB_TERMINAL_LABEL,
          bodySlot: { ...FORBIDDEN, presence: 'required', box: { x: 0.125, y: 0.43, width: 0.505, height: 0.136 }, minWords: 10, maxWords: 40, minLines: 2, targetLines: 4, maxLines: 6, observedWords: 20 },
        }),
      },
      {
        // Stored at position 4; numbered 3 here so deck slide 3 draws it.
        position: 3, archetypeId: 'dual-card-comparison', slideClass: 'content', layout: layout({
          headlineSlot: SAQIB_COMPARISON_LABEL,
          bodySlot: { ...FORBIDDEN, presence: 'required', box: { x: 0.113, y: 0.472, width: 0.285, height: 0.03 }, minWords: 8, maxWords: 32, minLines: 2, targetLines: 2, maxLines: 6, observedWords: 3 },
        }),
      },
    ],
  })
}

function everyRequiredSlotHasRoom(profile: CarouselStyleProfile, slides: Array<Parameters<typeof resolveCarouselSlideTextSlots>[1]>): void {
  for (const slide of slides) {
    const slots = resolveCarouselSlideTextSlots(profile, slide)
    for (const [name, slot] of [['headline', slots.headline], ['body', slots.body]] as const) {
      if (slot.presence === 'required') {
        expect(slot.maxWords, `slide ${slide.position} ${name}`).toBeGreaterThanOrEqual(1)
        expect(slot.minWords, `slide ${slide.position} ${name}`).toBeLessThanOrEqual(slot.maxWords)
        expect(slot.maxLines, `slide ${slide.position} ${name}`).toBeGreaterThanOrEqual(1)
      }
    }
  }
}

describe('ENG-847 — a required slot always has room for words', () => {
  it('reproduces the bug: the stored Ending body and Saqib labels are required with 0–0 words', () => {
    for (const slot of [T10_ENDING_BODY, SAQIB_TERMINAL_LABEL, SAQIB_COMPARISON_LABEL, A47_BAND_BODY]) {
      expect(slot.presence).toBe('required')
      expect(slot.maxWords).toBe(0)
    }
  })

  it('Torchlight 10 Ending: the body takes its range from the 12 words read, and stays required', () => {
    const slots = resolveCarouselSlideTextSlots(torchlightSet(), { position: 5, kind: 'cta', styleArchetypeRole: 'close_cta' as const })
    expect(slots.body.presence).toBe('required')
    expect(slots.body.minWords).toBe(7)
    expect(slots.body.maxWords).toBe(18)
    expect(slots.body.observedWords).toBe(12)
    // A 0.066-high box at 34px x 1.32 holds two lines.
    expect(slots.body.targetLines).toBe(2)
    expect(slots.body.maxLines).toBe(2)
    expect(slots.headline.presence).toBe('forbidden')
  })

  it('Torchlight 10 Ending: the copy budget no longer floors the body to one word', () => {
    const copy = resolveCarouselCopySlots(torchlightSet(), { position: 5, kind: 'cta', styleArchetypeRole: 'close_cta' as const })
    expect(copy.body.presence).toBe('required')
    expect(copy.body.maxWords).toBeGreaterThan(1)
    expect(copy.body.minWords).toBeLessThanOrEqual(copy.body.maxWords)
  })

  it('Saqib: the 2- and 3-word labels get a range around what was read, not one word', () => {
    const profile = saqibSet()
    const terminal = resolveCarouselSlideTextSlots(profile, { position: 2, kind: 'news' }).headline
    const comparison = resolveCarouselSlideTextSlots(profile, { position: 3, kind: 'news' }).headline
    expect(terminal).toMatchObject({ presence: 'required', minWords: 1, maxWords: 4, targetLines: 1, maxLines: 1 })
    expect(comparison).toMatchObject({ presence: 'required', minWords: 1, maxWords: 5, targetLines: 1, maxLines: 1 })
    const copy = resolveCarouselCopySlots(profile, { position: 3, kind: 'news' })
    // The box, not the stored 0, is now the ceiling: a 0.258-wide label line holds 3 words.
    expect(copy.headline.maxWords).toBeGreaterThanOrEqual(3)
  })

  it('A47 social posts slide 1 (a complete carousel): the 8-word body gets 4–12 words over 3 lines', () => {
    expect(ensureRequiredSlotHasRoom(A47_BAND_BODY, 'body')).toMatchObject({
      presence: 'required', minWords: 4, maxWords: 12, minLines: 1, targetLines: 3, maxLines: 3,
    })
  })

  it('a required slot with nothing measured becomes optional instead of demanding words', () => {
    const repaired = ensureRequiredSlotHasRoom(zeroRoomSlot({ x: 0.1, y: 0.1, width: 0.8, height: 0.1 }, undefined), 'body')
    expect(repaired.presence).toBe('optional')
    expect(repaired.maxWords).toBeGreaterThanOrEqual(1)
    // Still a valid stored slot.
    expect(() => carouselStyleProfileSchema.parse({
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceCount: 1,
      referenceSequence: [{ position: 1, archetypeId: 'cover', slideClass: 'cover', layout: layout({ bodySlot: repaired }) }],
    })).not.toThrow()
  })

  it('every required slot of the stored Torchlight 10 and Saqib sets has max words ≥ 1', () => {
    everyRequiredSlotHasRoom(torchlightSet(), [
      { position: 1, kind: 'cover' },
      { position: 2, kind: 'news' },
      { position: 5, kind: 'cta', styleArchetypeRole: 'close_cta' as const },
    ])
    everyRequiredSlotHasRoom(saqibSet(), [
      { position: 2, kind: 'news' },
      { position: 3, kind: 'news' },
    ])
  })

  it("keeps ENG-846: the cover's misread headline is still no body at all", () => {
    const slots = resolveCarouselSlideTextSlots(torchlightSet(), { position: 1, kind: 'cover' })
    expect(slots.body.presence).toBe('forbidden')
    expect(slots.headline).toMatchObject({ presence: 'required', minWords: 6, maxWords: 15 })
  })

  it('leaves slots that already have room, optional slots and forbidden slots untouched', () => {
    const profile = torchlightSet()
    const card = resolveCarouselSlideTextSlots(profile, { position: 2, kind: 'news' })
    expect(card.body).toMatchObject({ presence: 'required', minWords: 25, maxWords: 80, targetLines: 4, maxLines: 12 })
    const optional = { ...zeroRoomSlot({ x: 0.1, y: 0.4, width: 0.4, height: 0.03 }, 4), presence: 'optional' as const }
    expect(ensureRequiredSlotHasRoom(optional, 'body')).toBe(optional)
    expect(ensureRequiredSlotHasRoom(FORBIDDEN, 'headline')).toBe(FORBIDDEN)
  })

  it('a legacy one-word window over a forbidden archetype widens from the words read, not to 0–1', () => {
    const legacy = { ...SAQIB_COMPARISON_LABEL, minWords: 2, maxWords: 3, minLines: 1, targetLines: 1, maxLines: 1 }
    expect(widenObservedWordWindow(legacy, FORBIDDEN)).toMatchObject({ minWords: 1, maxWords: 5 })
  })

  it('the observed range is never a one-word window and never under 1', () => {
    for (const observed of [1, 2, 3, 8, 11, 12, 40, 160]) {
      const range = observedWordRange(observed)
      expect(range.minWords).toBeGreaterThanOrEqual(1)
      expect(range.maxWords).toBeGreaterThanOrEqual(observed <= 120 ? observed + 1 : 120)
      expect(range.maxWords).toBeLessThanOrEqual(120)
      expect(range.minWords).toBeLessThanOrEqual(Math.min(80, range.maxWords))
    }
  })
})

describe('ENG-847 — the compiler never writes a required slot with no room', () => {
  const profile: CarouselStyleProfile = {
    ...DEFAULT_CAROUSEL_STYLE_PROFILE,
    slideArchetypes: [
      archetype('terminal-card', defaultText, { headline: FORBIDDEN }),
      archetype('closing-cta-magenta', defaultClose, { body: FORBIDDEN }),
    ],
    referenceCount: 2,
    referenceSequence: [
      { position: 1, archetypeId: 'terminal-card', slideClass: 'content' as const },
      { position: 2, archetypeId: 'closing-cta-magenta', slideClass: 'closing' as const },
    ],
  }
  const analysis: ReferenceCarouselAnalysis = {
    version: 1,
    accountId: 'eng-847',
    analysedAt: '2026-09-26T10:00:00.000Z',
    slides: [
      {
        version: 1,
        position: 1,
        status: 'analysed',
        slideClass: 'content',
        slideType: 'text_only',
        warnings: [],
        components: [
          {
            role: 'headline',
            componentId: 'label',
            text: 'THE TERMINAL',
            box: { x: 0.084, y: 0.087, width: 0.168, height: 0.02 },
            evidence: { source: 'vision_classification', confidence: 0.9 },
            align: 'left',
            lineCount: 1,
            wordCount: 2,
            textPresent: true,
            typography: { family: 'serif', sizePx: 16, weight: 700, lineHeight: 1.2, letterSpacingEm: 0.15 },
          },
          {
            role: 'body',
            componentId: 'body',
            text: 'twenty words of body text',
            box: { x: 0.125, y: 0.43, width: 0.505, height: 0.136 },
            evidence: { source: 'vision_classification', confidence: 0.9 },
            align: 'left',
            lineCount: 4,
            wordCount: 20,
            textPresent: true,
          },
        ],
      },
      {
        version: 1,
        position: 2,
        status: 'analysed',
        slideClass: 'closing',
        slideType: 'text_only',
        warnings: [],
        components: [
          {
            role: 'body',
            componentId: 'cta',
            text: 'Follow for more stories like this one every week',
            box: { x: 0.2866, y: 0.5193, width: 0.4283, height: 0.066 },
            evidence: { source: 'vision_classification', confidence: 0.9 },
            align: 'center',
            lineCount: 2,
            wordCount: 12,
            textPresent: true,
          },
        ],
      },
    ],
  }

  it('a label read where the archetype forbids a headline compiles with a range from its words', () => {
    const compiled = compileCarouselReferenceLayouts(profile, analysis)
    const label = compiled.referenceSequence[0].layout?.headlineSlot
    expect(label).toMatchObject({ presence: 'required', observedWords: 2, minWords: 1, maxWords: 4, minLines: 1, targetLines: 1 })
    const ending = compiled.referenceSequence[1].layout?.bodySlot
    expect(ending).toMatchObject({ presence: 'required', observedWords: 12, minWords: 7, maxWords: 18, targetLines: 2 })
  })

  it('a block over an archetype slot that allows words keeps the archetype range (unchanged)', () => {
    const compiled = compileCarouselReferenceLayouts(profile, analysis)
    const body = compiled.referenceSequence[0].layout?.bodySlot
    expect(body).toMatchObject({
      presence: 'required',
      minWords: defaultText.slots.body.minWords,
      maxWords: defaultText.slots.body.maxWords,
      observedWords: 20,
    })
  })
})
