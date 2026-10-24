/**
 * ENG-706 — which reference slides of a style carry no text, and the sentence the Look screen says.
 *
 * Fixtures are spelled the way the RENDERER reads a profile (`resolveCarouselSlideTextSlots`), not
 * the way the helper does: both slots, a per-entry analysed layout that wins over the archetype,
 * and the reference kind.
 */
import { describe, expect, it } from 'vitest'

import { textFreeReferenceSlidePositions, textFreeSlidesNote } from '../carousel-style-text-free-slides'

type P = 'required' | 'optional' | 'forbidden'
const archetype = (id: string, headline: P, body: P, role = 'photo_explainer') => ({
  id, role, slots: { headline: { presence: headline }, body: { presence: body } },
})
const layout = (headline: P, body: P) => ({ headlineSlot: { presence: headline }, bodySlot: { presence: body } })
const entry = (position: number, archetypeId: string, slideClass: 'cover' | 'content' | 'closing', l = layout('required', 'optional')) =>
  ({ position, archetypeId, slideClass, layout: l })

describe('textFreeReferenceSlidePositions', () => {
  it('names the reference slide whose headline AND body are forbidden — the Lovin Dubai slide 2 (prod 2026-09-16)', () => {
    const profile = {
      referenceKind: 'complete_carousel' as const,
      referenceSequence: [
        entry(1, 'cover', 'cover'),
        entry(2, 'photo-full-clean', 'content', layout('forbidden', 'forbidden')),
        entry(3, 'text-card', 'content'),
        entry(4, 'text-card', 'content'),
        entry(5, 'closer', 'closing', layout('forbidden', 'forbidden')),
      ],
      slideArchetypes: [
        archetype('cover', 'required', 'optional', 'cover'),
        archetype('photo-full-clean', 'forbidden', 'forbidden'),
        archetype('text-card', 'required', 'optional'),
        archetype('closer', 'forbidden', 'forbidden', 'close_cta'),
      ],
    }
    expect(textFreeReferenceSlidePositions(profile)).toEqual([2])
  })

  it('the real prod shape: the compiler emits NO layout slots for a slide it found no text in, and the archetype decides', () => {
    // `resolveAnalysedSlot` returns undefined when the analysis has no text; the layout is present
    // (the profile is ready) but slotless, and `photo-full-clean` forbids both.
    const profile = {
      referenceKind: 'complete_carousel' as const,
      referenceSequence: [
        entry(1, 'cover', 'cover'),
        { position: 2, archetypeId: 'photo-full-clean', slideClass: 'content' as const, layout: {} },
        entry(3, 'text-card', 'content'),
      ],
      slideArchetypes: [
        archetype('cover', 'required', 'optional', 'cover'),
        archetype('photo-full-clean', 'forbidden', 'forbidden'),
        archetype('text-card', 'required', 'optional'),
      ],
    }
    expect(textFreeReferenceSlidePositions(profile)).toEqual([2])
  })

  it('a body-only card (headline forbidden, body required) is NOT picture-only — the writer merges the headline into the body', () => {
    const profile = {
      referenceKind: 'complete_carousel' as const,
      referenceSequence: [
        entry(1, 'cover', 'cover'),
        entry(2, 'body-only', 'content', layout('forbidden', 'required')),
      ],
      slideArchetypes: [archetype('cover', 'required', 'optional', 'cover'), archetype('body-only', 'forbidden', 'required')],
    }
    expect(textFreeReferenceSlidePositions(profile)).toEqual([])
  })

  it('the entry’s own analysed layout wins over the archetype, both ways', () => {
    // One archetype shared by two slides: OCR found a headline on slide 4, none on slide 2.
    const shared = {
      referenceKind: 'complete_carousel' as const,
      referenceSequence: [
        entry(1, 'cover', 'cover'),
        entry(2, 'photo', 'content', layout('forbidden', 'forbidden')),
        entry(3, 'text', 'content'),
        entry(4, 'photo', 'content', layout('required', 'forbidden')),
      ],
      slideArchetypes: [
        archetype('cover', 'required', 'optional', 'cover'),
        archetype('photo', 'forbidden', 'forbidden'),
        archetype('text', 'required', 'optional'),
      ],
    }
    expect(textFreeReferenceSlidePositions(shared)).toEqual([2])
    // The reverse: a texted archetype whose analysed layout found no words on this slide.
    const reverse = {
      referenceKind: 'complete_carousel' as const,
      referenceSequence: [entry(1, 'cover', 'cover'), entry(2, 'text', 'content', layout('forbidden', 'forbidden'))],
      slideArchetypes: [archetype('cover', 'required', 'optional', 'cover'), archetype('text', 'required', 'optional')],
    }
    expect(textFreeReferenceSlidePositions(reverse)).toEqual([2])
  })

  it('leaves a closing slide out — a text-free end card is a design, not a lost point', () => {
    const profile = {
      referenceKind: 'partial_carousel' as const,
      referenceSequence: [
        entry(1, 'text-card', 'content'),
        { position: 2, archetypeId: 'closer', layout: layout('forbidden', 'forbidden') },
      ],
      slideArchetypes: [archetype('text-card', 'required', 'optional'), archetype('closer', 'forbidden', 'forbidden', 'close_cta')],
    }
    expect(textFreeReferenceSlidePositions(profile)).toEqual([])
  })

  it('says nothing for a seed kind — a seed maps by slide CLASS, not position, and that is another sentence', () => {
    const sequence = [entry(1, 'photo', 'content', layout('forbidden', 'forbidden'))]
    const archetypes = [archetype('photo', 'forbidden', 'forbidden')]
    expect(textFreeReferenceSlidePositions({ referenceKind: 'single_image_seed', referenceSequence: sequence, slideArchetypes: archetypes })).toEqual([])
    expect(textFreeReferenceSlidePositions({ referenceKind: 'multi_seed_set', referenceSequence: sequence, slideArchetypes: archetypes })).toEqual([])
    expect(textFreeReferenceSlidePositions({ referenceKind: 'none', referenceSequence: sequence, slideArchetypes: archetypes })).toEqual([])
    expect(textFreeReferenceSlidePositions({ referenceSequence: sequence, slideArchetypes: archetypes })).toEqual([])
  })

  it('honours an entry’s analysed layout even when its archetype id is unknown — the renderer does', () => {
    expect(textFreeReferenceSlidePositions({
      referenceKind: 'complete_carousel',
      referenceSequence: [entry(1, 'cover', 'cover'), entry(2, 'missing', 'content', layout('forbidden', 'forbidden'))],
      slideArchetypes: [archetype('cover', 'required', 'optional', 'cover')],
    })).toEqual([2])
    // …but an unknown archetype with a slotless layout resolves nothing, so it says nothing.
    expect(textFreeReferenceSlidePositions({
      referenceKind: 'complete_carousel',
      referenceSequence: [{ position: 2, archetypeId: 'missing', slideClass: 'content', layout: {} }],
      slideArchetypes: [archetype('cover', 'required', 'optional', 'cover')],
    })).toEqual([])
  })

  it('says nothing for an unready profile (an entry without its analysed layout) or no profile', () => {
    expect(textFreeReferenceSlidePositions({
      referenceKind: 'complete_carousel',
      referenceSequence: [{ position: 1, archetypeId: 'photo', slideClass: 'content' }],
      slideArchetypes: [archetype('photo', 'forbidden', 'forbidden')],
    })).toEqual([])
    expect(textFreeReferenceSlidePositions(null)).toEqual([])
    expect(textFreeReferenceSlidePositions(undefined)).toEqual([])
  })

  it('lists several positions once each, ascending', () => {
    const profile = {
      referenceKind: 'complete_carousel' as const,
      referenceSequence: [
        entry(4, 'photo', 'content', layout('forbidden', 'forbidden')),
        entry(2, 'photo', 'content', layout('forbidden', 'forbidden')),
        entry(2, 'photo', 'content', layout('forbidden', 'forbidden')),
        entry(3, 'text', 'content'),
      ],
      slideArchetypes: [archetype('photo', 'forbidden', 'forbidden'), archetype('text', 'optional', 'optional')],
    }
    expect(textFreeReferenceSlidePositions(profile)).toEqual([2, 4])
  })
})

describe('textFreeSlidesNote', () => {
  it('says exactly what the ticket asked for, for one slide', () => {
    expect(textFreeSlidesNote([{ position: 2 }])).toBe(
      'Slide 2 of this style carries no text, so the matching output slide will be picture-only.',
    )
    expect(textFreeSlidesNote([{ position: 2, tile: 2 }])).toBe(
      'Slide 2 of this style carries no text, so the matching output slide will be picture-only.',
    )
  })

  it('reads naturally for several, and says nothing for none', () => {
    expect(textFreeSlidesNote([{ position: 2 }, { position: 4 }])).toBe(
      'Slides 2 and 4 of this style carry no text, so the matching output slides will be picture-only.',
    )
    expect(textFreeSlidesNote([{ position: 2 }, { position: 3 }, { position: 4 }])).toBe(
      'Slides 2, 3 and 4 of this style carry no text, so the matching output slides will be picture-only.',
    )
    expect(textFreeSlidesNote([])).toBeNull()
  })

  it('names BOTH the picture the operator sees and the output slide it costs when a switched-off picture shifts the numbering', () => {
    expect(textFreeSlidesNote([{ position: 2, tile: 3 }])).toBe(
      'Picture 3 of this style carries no text, so output slide 2 will be picture-only.',
    )
    expect(textFreeSlidesNote([{ position: 2, tile: 3 }, { position: 4, tile: 5 }])).toBe(
      'Pictures 3 and 5 of this style carry no text, so output slides 2 and 4 will be picture-only.',
    )
  })
})
