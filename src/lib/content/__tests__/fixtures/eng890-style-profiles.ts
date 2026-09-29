/**
 * ENG-890 — three production style sets, rebuilt from the slot data their decks persisted
 * (`carousel_copy.slides[].copy_policy`, prod 28 Sept 2026) so the copy contracts they produced can
 * be replayed without reading `brand_kits` from production.
 *
 * - Myco Sports: the cover is a one-word poster ("GANG" at 180px) → a 1–2 word headline, no body.
 * - andre-trungphan: `cover-collage` → a 1–3 word headline over a 10–22 word body.
 * - Aurum Story: a 5-slide deck (n=28) — cover 8–18 + 4–12; slide 2 a 4–12 headline with its body
 *   FORBIDDEN; slide 3 a 1–4 "document stack" label over 16–32; slide 4 4–12 over 4–9; the closer
 *   a call to action.
 */
import {
  DEFAULT_CAROUSEL_STYLE_PROFILE,
  type CarouselStyleProfile,
  type CarouselTextSlotContract,
} from '@/lib/content/carousel-style-profile'

const archetype = (id: string) => DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes.find((entry) => entry.id === id)!

type SlotSpec = Partial<CarouselTextSlotContract> & Pick<CarouselTextSlotContract, 'presence' | 'minWords' | 'maxWords'>

function slot(base: CarouselTextSlotContract, spec: SlotSpec): CarouselTextSlotContract {
  const lines = spec.presence === 'forbidden'
    ? { minLines: 0, targetLines: 0, maxLines: 0 }
    : { minLines: 1, targetLines: Math.min(2, spec.maxLines ?? 4), maxLines: spec.maxLines ?? 4 }
  return { ...base, ...lines, ...spec }
}

function layout(headline: CarouselTextSlotContract, body: CarouselTextSlotContract) {
  return {
    source: 'reconciled_component_analysis' as const,
    confidence: 0.9,
    warnings: [],
    headlineSlot: headline,
    bodySlot: body,
  }
}

/** A roomy box at ordinary type, so the measured budget never clamps the observed range. */
const roomyHeadline = { box: { x: 0.06, y: 0.55, width: 0.88, height: 0.2 }, typography: { family: 'sans' as const, sizePx: 56, weight: 700, lineHeight: 1.1, letterSpacingEm: 0 } }
const roomyBody = { box: { x: 0.06, y: 0.76, width: 0.88, height: 0.16 }, typography: { family: 'sans' as const, sizePx: 30, weight: 400, lineHeight: 1.3, letterSpacingEm: 0 } }

const cover = archetype('cover')
const photo = archetype('photo-explainer')
const card = archetype('screenshot-card')

/** Myco Sports' sports-hero-cover: "GANG" at 180px across a narrow poster band; no body. */
export const MYCO_PROFILE: CarouselStyleProfile = {
  ...DEFAULT_CAROUSEL_STYLE_PROFILE,
  referenceSequence: [{
    position: 1,
    archetypeId: cover.id,
    layout: layout(
      slot(cover.slots.headline, {
        presence: 'required',
        observedWords: 1,
        minWords: 1,
        maxWords: 2,
        maxLines: 2,
        box: { x: 0.08, y: 0.62, width: 0.5, height: 0.2 },
        typography: { family: 'condensed_sans', sizePx: 180, weight: 800, lineHeight: 0.92, letterSpacingEm: 0 },
      }),
      slot(cover.slots.body, { presence: 'forbidden', minWords: 0, maxWords: 0 }),
    ),
  }],
}

/** andre-trungphan's cover-collage: a 1–3 word headline over a required 10–22 word body. */
export const TRUNGPHAN_PROFILE: CarouselStyleProfile = {
  ...DEFAULT_CAROUSEL_STYLE_PROFILE,
  referenceSequence: [{
    position: 1,
    archetypeId: cover.id,
    layout: layout(
      slot(cover.slots.headline, { presence: 'required', observedWords: 2, minWords: 1, maxWords: 3, maxLines: 2, ...roomyHeadline }),
      slot(cover.slots.body, { presence: 'required', observedWords: 16, minWords: 10, maxWords: 22, maxLines: 3, ...roomyBody }),
    ),
  }],
}

/** Aurum Story's set as n=28 used it: 5 slides, the last its call-to-action closer. */
export const AURUM_PROFILE: CarouselStyleProfile = {
  ...DEFAULT_CAROUSEL_STYLE_PROFILE,
  referenceSequence: [
    {
      position: 1,
      archetypeId: cover.id,
      layout: layout(
        slot(cover.slots.headline, { presence: 'required', observedWords: 12, minWords: 8, maxWords: 18, maxLines: 5, ...roomyHeadline, box: { x: 0.06, y: 0.4, width: 0.88, height: 0.36 } }),
        slot(cover.slots.body, { presence: 'required', observedWords: 8, minWords: 4, maxWords: 12, maxLines: 4, ...roomyBody }),
      ),
    },
    {
      position: 2,
      archetypeId: photo.id,
      layout: layout(
        slot(photo.slots.headline, { presence: 'required', observedWords: 8, minWords: 4, maxWords: 12, maxLines: 3, ...roomyHeadline }),
        slot(photo.slots.body, { presence: 'forbidden', minWords: 4, maxWords: 16, ...roomyBody }),
      ),
    },
    {
      position: 3,
      archetypeId: card.id,
      layout: layout(
        slot(card.slots.headline, { presence: 'required', observedWords: 2, minWords: 1, maxWords: 4, maxLines: 2, ...roomyHeadline }),
        slot(card.slots.body, { presence: 'required', observedWords: 24, minWords: 16, maxWords: 32, maxLines: 4, ...roomyBody, box: { x: 0.06, y: 0.7, width: 0.88, height: 0.24 } }),
      ),
    },
    {
      position: 4,
      archetypeId: photo.id,
      layout: layout(
        slot(photo.slots.headline, { presence: 'required', observedWords: 8, minWords: 4, maxWords: 12, maxLines: 3, ...roomyHeadline }),
        slot(photo.slots.body, { presence: 'required', observedWords: 6, minWords: 4, maxWords: 9, maxLines: 3, ...roomyBody }),
      ),
    },
    {
      position: 5,
      archetypeId: 'close-cta',
      layout: layout(
        slot(archetype('close-cta').slots.headline, { presence: 'required', observedWords: 20, minWords: 14, maxWords: 28, maxLines: 6, ...roomyHeadline, box: { x: 0.06, y: 0.3, width: 0.88, height: 0.4 } }),
        slot(archetype('close-cta').slots.body, { presence: 'required', observedWords: 10, minWords: 6, maxWords: 14, maxLines: 2, ...roomyBody }),
      ),
    },
  ],
}
