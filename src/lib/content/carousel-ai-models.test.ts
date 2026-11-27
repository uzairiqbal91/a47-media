import { describe, expect, it } from 'vitest'
import {
  CAROUSEL_AI_IMAGE_MODEL_OPTIONS,
  DEFAULT_CAROUSEL_AI_IMAGE_MODEL,
  DEFAULT_RAW_CAROUSEL_AI_IMAGE_MODEL,
  carouselAiPerSlideBudgetMs,
  CAROUSEL_AI_AVAILABILITY_FALLBACK,
  carouselAiProviderWindowMs,
  carouselAiSlidePlan,
  carouselContentStagePlan,
  CAROUSEL_AI_MAX_CONCURRENCY,
  CAROUSEL_AI_PAINT_CONCURRENCY,
  CAROUSEL_DECK_ANCHOR_ENABLED,
  carouselDeckAnchorPlan,
  carouselAiSlideBudgetMs,
  CAROUSEL_STORY_PICTURE_SETTINGS,
  resolveCarouselAiImageModel,
} from '@/lib/content/carousel-ai-models'
import {
  AUTO_GRAPHIC_LADDER,
  DEFAULT_GPT_IMAGE_MODEL,
  FALLBACK_RUNG_RESERVE_MS,
  GRAPHIC_MODEL_SELECTED_CEILING_MS,
  namedFallbackReserveMs,
} from '@/lib/ai/graphic-ladder-limits'
import { CAROUSEL_PAINT_HEDGE_MODELS } from '@/lib/content/carousel-paint-hedge'
import { startContentPaintInputSchema } from '@/lib/api/v1/content-paint-schemas'
import { RENDER_CAROUSEL_LEASE_SECONDS } from '@/lib/agent/effects/render-carousel-lease'

describe('carousel AI model defaults', () => {
  it('uses Seedream 5.0 Pro for reference-guided carousel generation', () => {
    expect(DEFAULT_CAROUSEL_AI_IMAGE_MODEL).toBe('seedream-pro')
  })

  it('keeps automatic first while exposing both GPT Image 2.5 choices and no GPT Image 2', () => {
    expect(CAROUSEL_AI_IMAGE_MODEL_OPTIONS[0].value).toBe('auto')
    const values = CAROUSEL_AI_IMAGE_MODEL_OPTIONS.map(option => option.value)
    expect(values).toEqual(expect.arrayContaining(['gpt-image-2.5-flare', 'gpt-image-2.5-sunburst']))
    expect(values).not.toContain('gpt-image-2')
  })
})

// ENG-1138 — one GPT default, read by every graphic feature; GPT Image 2 is not painted anywhere.
describe('the shared GPT image default', () => {
  it('is GPT Image 2.5 Flare', () => {
    expect(DEFAULT_GPT_IMAGE_MODEL).toBe('gpt-image-2.5-flare')
  })

  it('is what the painter, the story pictures, the hedge and the auto ladder use', () => {
    expect(DEFAULT_RAW_CAROUSEL_AI_IMAGE_MODEL).toBe(DEFAULT_GPT_IMAGE_MODEL)
    expect(CAROUSEL_STORY_PICTURE_SETTINGS.model).toBe(DEFAULT_GPT_IMAGE_MODEL)
    expect([...CAROUSEL_PAINT_HEDGE_MODELS]).toEqual([DEFAULT_GPT_IMAGE_MODEL])
    expect(AUTO_GRAPHIC_LADDER).toEqual([DEFAULT_GPT_IMAGE_MODEL, 'nano-banana-pro', 'seedream'])
  })

  it('keeps the Nano Banana Pro availability fallback, keyed from Flare', () => {
    expect(CAROUSEL_AI_AVAILABILITY_FALLBACK[DEFAULT_GPT_IMAGE_MODEL]).toBe('nano-banana-pro')
    expect(Object.keys(CAROUSEL_AI_AVAILABILITY_FALLBACK)).not.toContain('gpt-image-2')
    expect(Object.keys(GRAPHIC_MODEL_SELECTED_CEILING_MS)).not.toContain('gpt-image-2')
  })

  it('reads a retired gpt-image-2 choice as Flare, offered ones as themselves, and refuses the rest', () => {
    expect(resolveCarouselAiImageModel('gpt-image-2')).toBe('gpt-image-2.5-flare')
    expect(resolveCarouselAiImageModel('gpt-image-2.5-sunburst')).toBe('gpt-image-2.5-sunburst')
    expect(resolveCarouselAiImageModel('auto')).toBe('auto')
    expect(resolveCarouselAiImageModel('dall-e-3')).toBeUndefined()
    expect(resolveCarouselAiImageModel(undefined)).toBeUndefined()
  })

  it('accepts gpt-image-2 on /api/v1 and paints it on Flare', () => {
    expect(startContentPaintInputSchema.parse({ imageModel: 'gpt-image-2' })).toEqual({ imageModel: 'gpt-image-2.5-flare' })
    expect(startContentPaintInputSchema.parse({ imageModel: 'seedream' })).toEqual({ imageModel: 'seedream' })
    expect(startContentPaintInputSchema.safeParse({ imageModel: 'dall-e-3' }).success).toBe(false)
  })
})

describe('carousel AI per-slide budgets', () => {
  it('keeps automatic fallback on the bounded shared ladder budget', () => {
    expect(carouselAiPerSlideBudgetMs(1, 'auto')).toBe(65_000)
    expect(carouselAiPerSlideBudgetMs(20, 'auto')).toBe(65_000)
  })

  it('gives selected GPT Image 2.5 Flare more time for small carousels', () => {
    expect(carouselAiPerSlideBudgetMs(1, 'gpt-image-2.5-flare')).toBe(180_000)
    expect(carouselAiPerSlideBudgetMs(5, 'gpt-image-2.5-flare')).toBe(180_000)
  })

  it('gives both selected GPT Image 2.5 models the same bounded foreground window', () => {
    expect(carouselAiPerSlideBudgetMs(1, 'gpt-image-2.5-flare')).toBe(180_000)
    expect(carouselAiPerSlideBudgetMs(1, 'gpt-image-2.5-sunburst')).toBe(180_000)
  })

  // ENG-848 (A7) — the painter paints eight at once, so the window divides across eight-slide waves.
  it('divides the foreground provider window across eight-slide waves', () => {
    expect(CAROUSEL_AI_PAINT_CONCURRENCY).toBe(8)
    // An 8-slide deck is ONE wave now: the model's own cap, not half the window.
    expect(carouselAiPerSlideBudgetMs(6, 'gpt-image-2.5-flare')).toBe(180_000)
    expect(carouselAiPerSlideBudgetMs(8, 'gpt-image-2.5-flare')).toBe(180_000)
    expect(carouselAiPerSlideBudgetMs(9, 'gpt-image-2.5-flare')).toBe(120_000)
    expect(carouselAiPerSlideBudgetMs(17, 'gpt-image-2.5-flare')).toBe(80_000)
    expect(carouselAiPerSlideBudgetMs(25, 'gpt-image-2.5-flare')).toBe(60_000)
  })

  it('never lets the painter\'s waves spend more than the one provider window, whatever the deck size', () => {
    // The lease math (ENG-722/729): the painter's wall time is waves × per-slide budget, and that
    // must stay inside the 240 s window at any fan-out — a wider fan-out only reaches it sooner.
    for (let slides = 1; slides <= 30; slides++) {
      const waves = Math.ceil(slides / CAROUSEL_AI_PAINT_CONCURRENCY)
      const plan = carouselAiSlidePlan(slides, 'gpt-image-2.5-flare', { windowMs: 240_000 })
      expect(waves * plan.budgetMs, `${slides} slides`).toBeLessThanOrEqual(240_000)
    }
  })

  it('keeps the story-picture stage on its own fan-out of five', () => {
    expect(CAROUSEL_AI_MAX_CONCURRENCY).toBe(5)
  })

  it('uses provider-specific caps for explicit alternatives', () => {
    expect(carouselAiPerSlideBudgetMs(1, 'nano-banana-pro')).toBe(180_000)
    expect(carouselAiPerSlideBudgetMs(1, 'seedream')).toBe(150_000)
    expect(carouselAiPerSlideBudgetMs(25, 'seedream')).toBe(60_000)
  })

  // ENG-616 — the ladder plan: one availability fallback, with its reserve added to the budget,
  // only when the wave window can hold both; otherwise the primary alone on the wave's share.
  describe('carouselAiSlidePlan', () => {
    it('adds the fallback and its reserve when a wave of the caller\'s window has room — the primary keeps its full cap', () => {
      const w = { windowMs: 240_000 }
      expect(carouselAiSlidePlan(5, 'gpt-image-2.5-flare', w)).toEqual({ budgetMs: 225_000, fallbackModels: ['nano-banana-pro'] })
      expect(carouselAiSlidePlan(3, 'seedream', w)).toEqual({ budgetMs: 195_000, fallbackModels: ['nano-banana-pro'] })
      expect(carouselAiSlidePlan(1, 'nano-banana-pro', w)).toEqual({ budgetMs: 225_000, fallbackModels: ['seedream'] })
    })

    it('a caller with NO window gets the plan it always had and no fallback — a fallback is 45 s more work it cannot size', () => {
      expect(carouselAiSlidePlan(5, 'gpt-image-2.5-flare')).toEqual({ budgetMs: 180_000, fallbackModels: [] })
      expect(carouselAiSlidePlan(3, 'seedream')).toEqual({ budgetMs: 150_000, fallbackModels: [] })
      expect(carouselAiSlidePlan(20, 'auto')).toEqual({ budgetMs: 65_000, fallbackModels: [] })
    })

    it('every fallback is on a different vendor from its primary — a gateway outage takes every model behind it', () => {
      const vendor = (model: string) => (model.startsWith('gpt-image') ? 'openrouter' : model.startsWith('seedream') ? 'byteplus' : 'google')
      // Seedream Pro has no entry: 210 s + 45 s never fits the 240 s window, and a Lite rung after
      // it would inherit the ten-reference limit the ladder reads off the Pro model.
      expect(CAROUSEL_AI_AVAILABILITY_FALLBACK['seedream-pro']).toBeUndefined()
      for (const [primary, fallback] of Object.entries(CAROUSEL_AI_AVAILABILITY_FALLBACK)) {
        expect(vendor(fallback), `${primary} → ${fallback}`).not.toBe(vendor(primary))
        // …and it has to FINISH in the 45 s reserve: GPT Image 2 rarely did (2026-08-14 probe), so nothing falls to a GPT model.
        expect(fallback, `${primary} → ${fallback}`).not.toMatch(/^gpt-image/)
      }
    })

    it('names no fallback when the wave window cannot hold a real second attempt', () => {
      const w = { windowMs: 240_000 }
      // Two waves (nine slides at eight at once): 120 s per slide — below gpt-image-2's 180 s cap,
      // let alone cap + floor.
      expect(carouselAiSlidePlan(9, 'gpt-image-2.5-flare', w)).toEqual({ budgetMs: 120_000, fallbackModels: [] })
      // ENG-848 (A7) — an 8-slide deck is one wave now, so it has room for the fallback too.
      expect(carouselAiSlidePlan(8, 'gpt-image-2.5-flare', w)).toEqual({ budgetMs: 225_000, fallbackModels: ['nano-banana-pro'] })
      // Seedream Pro has no fallback entry.
      expect(carouselAiSlidePlan(1, 'seedream-pro', w)).toEqual({ budgetMs: 210_000, fallbackModels: [] })
    })

    it('plans on the window it is given — the fallback whenever the wave share leaves the ladder its floor above the cap', () => {
      // 228 s left holds the cap and one real attempt.
      expect(carouselAiSlidePlan(5, 'gpt-image-2.5-flare', { windowMs: 228_000 })).toEqual({ budgetMs: 225_000, fallbackModels: ['nano-banana-pro'] })
      // 220 s left (a 5-slide deck whose content-asset stage took 20 s): the fallback is still
      // named — the ladder reserves the 40 s of room, enough to catch a FAST primary failure —
      // and the primary keeps its whole cap.
      expect(carouselAiSlidePlan(5, 'gpt-image-2.5-flare', { windowMs: 220_000 })).toEqual({ budgetMs: 220_000, fallbackModels: ['nano-banana-pro'] })
      expect(namedFallbackReserveMs({ budgetMs: 220_000, primary: 'gpt-image-2.5-flare', fallbacks: 1 })).toBe(40_000)
      // 199 s left: below cap + floor, the primary alone on what is left, under its cap.
      expect(carouselAiSlidePlan(5, 'gpt-image-2.5-flare', { windowMs: 199_000 })).toEqual({ budgetMs: 180_000, fallbackModels: [] })
      // 140 s left: the primary alone on what is left.
      expect(carouselAiSlidePlan(5, 'gpt-image-2.5-flare', { windowMs: 140_000 })).toEqual({ budgetMs: 140_000, fallbackModels: [] })
      // Nothing left still starts the ladder at its 1 s floor rather than a zero budget.
      expect(carouselAiSlidePlan(5, 'gpt-image-2.5-flare', { windowMs: 0 })).toEqual({ budgetMs: 1_000, fallbackModels: [] })
      // `auto` keeps its fixed 65 s under any window at least the nominal one; a window SHRUNK
      // below it (a near deadline) binds it too, so one deadline does not mean opposite things.
      expect(carouselAiSlidePlan(20, 'auto', { windowMs: 240_000 })).toEqual({ budgetMs: 65_000, fallbackModels: [] })
      expect(carouselAiSlidePlan(5, 'auto', { windowMs: 100_000 })).toEqual({ budgetMs: 65_000, fallbackModels: [] })
      expect(carouselAiSlidePlan(32, 'auto', { windowMs: 100_000 })).toEqual({ budgetMs: 25_000, fallbackModels: [] })
      expect(carouselAiSlidePlan(5, 'auto', { windowMs: 0 })).toEqual({ budgetMs: 1_000, fallbackModels: [] })
    })
  })

  // ENG-722 — the stage in front of the painter takes a share of the deadline too.
  describe('carouselContentStagePlan', () => {
    const now = 1_700_000_000_000

    it('without a deadline every picture keeps the nominal budget, as the painter keeps its nominal plan', () => {
      expect(carouselContentStagePlan({ pictureCount: 8, nominalBudgetMs: 150_000, concurrency: 5, now })).toEqual({
        windowMs: undefined, perPictureBudgetMs: 150_000, stageDeadlineAt: undefined, waves: 2,
      })
    })

    it('with 300 s left an 8-slide deck gives its two waves half of what is left, and leaves the painter the other half', () => {
      // 300 s to the deadline (the old 330 s lease, a little in), less the minute of route headroom
      // = 240 s; half is the stage's.
      const plan = carouselContentStagePlan({ pictureCount: 8, nominalBudgetMs: 150_000, concurrency: 5, deadlineAt: now + 300_000, now })
      expect(plan).toEqual({ windowMs: 120_000, perPictureBudgetMs: 60_000, stageDeadlineAt: now + 120_000, waves: 2 })
      // …and what the painter then measures for itself, once the stage has spent its window, is
      // at least as much as the stage had: never the 41 s THR reached it with.
      expect(carouselAiProviderWindowMs({ deadlineAt: now + 300_000, now: plan.stageDeadlineAt })).toBe(120_000)
    })

    it('under the render effect\'s lease (ENG-729) an 8-slide deck gives each picture more than Seedream measured, and the painter its whole window', () => {
      // Seedream with references needed more than 62.5 s a picture on 2026-09-18 (0 of 7 drawn);
      // this is the number the lease was raised for, so a later change to the share, the headroom
      // or the lease that drops it back under fails here, not on a morning deck.
      const plan = carouselContentStagePlan({
        pictureCount: 8, nominalBudgetMs: 150_000, concurrency: 5, deadlineAt: now + RENDER_CAROUSEL_LEASE_SECONDS * 1000, now,
      })
      expect(plan).toEqual({ windowMs: 270_000, perPictureBudgetMs: 135_000, stageDeadlineAt: now + 270_000, waves: 2 })
      expect(carouselAiProviderWindowMs({ deadlineAt: now + RENDER_CAROUSEL_LEASE_SECONDS * 1000, now: plan.stageDeadlineAt })).toBe(240_000)
      // The plan is really taken after the search, matcher and photo fetches — a minute in, on a
      // slow morning — and each picture still has 120 s then.
      const aMinuteIn = carouselContentStagePlan({
        pictureCount: 8, nominalBudgetMs: 150_000, concurrency: 5, deadlineAt: now + RENDER_CAROUSEL_LEASE_SECONDS * 1000, now: now + 60_000,
      })
      expect(aMinuteIn.perPictureBudgetMs).toBeGreaterThanOrEqual(120_000)
    })

    it('a five-picture deck on the manual route keeps the nominal budget — the share is larger than it', () => {
      const plan = carouselContentStagePlan({ pictureCount: 5, nominalBudgetMs: 150_000, concurrency: 5, deadlineAt: now + 600_000, now })
      expect(plan).toMatchObject({ windowMs: 270_000, perPictureBudgetMs: 150_000, waves: 1 })
    })

    it('rounds the window down to the second and never goes negative', () => {
      expect(carouselContentStagePlan({ pictureCount: 1, nominalBudgetMs: 150_000, concurrency: 5, deadlineAt: now + 121_999, now }).windowMs).toBe(30_000)
      expect(carouselContentStagePlan({ pictureCount: 1, nominalBudgetMs: 150_000, concurrency: 5, deadlineAt: now + 30_000, now })).toMatchObject({ windowMs: 0, perPictureBudgetMs: 0 })
    })

    it('a deck too big for its window gives each picture less than one real attempt (45 s) — the caller then skips, it does not start', () => {
      // 100 s left after headroom → 50 s window → 10 pictures in two waves → 25 s; 15 → 3 waves → 16 s.
      // Both are under the caller's 45 s floor, which `resolve-ai-asset.test.ts` pins at the boundary.
      expect(carouselContentStagePlan({ pictureCount: 10, nominalBudgetMs: 150_000, concurrency: 5, deadlineAt: now + 160_000, now }).perPictureBudgetMs).toBe(25_000)
      expect(carouselContentStagePlan({ pictureCount: 15, nominalBudgetMs: 150_000, concurrency: 5, deadlineAt: now + 160_000, now }).perPictureBudgetMs).toBe(16_666)
    })

    it('the plan\'s waves are the loop\'s waves — a serial caller gets a serial share', () => {
      // 8 pictures drawn one at a time on a 120 s window: eight waves of 15 s, not two of 60.
      expect(carouselContentStagePlan({ pictureCount: 8, nominalBudgetMs: 150_000, concurrency: 1, deadlineAt: now + 300_000, now }))
        .toMatchObject({ windowMs: 120_000, perPictureBudgetMs: 15_000, waves: 8 })
    })
  })

  describe('carouselAiProviderWindowMs', () => {
    it('is no window at all without a deadline — the plan is then the nominal one, with no fallback', () => {
      expect(carouselAiProviderWindowMs()).toBeUndefined()
    })

    it('a deadline only ever SHRINKS the window: what is left minus the route headroom, never more than 240 s', () => {
      const now = 1_700_000_000_000
      // The manual route (600 s) at its start: 540 s left — capped at the constant.
      expect(carouselAiProviderWindowMs({ deadlineAt: now + 600_000, now })).toBe(240_000)
      // A 300 s route reached 80 s in: 220 s left, less the minute of headroom.
      expect(carouselAiProviderWindowMs({ deadlineAt: now + 220_000, now })).toBe(160_000)
      // Rounded down to the second, so a window taken at once is the nominal one.
      expect(carouselAiProviderWindowMs({ deadlineAt: now + 220_999, now })).toBe(160_000)
      // Past the headroom: nothing, not a negative window.
      expect(carouselAiProviderWindowMs({ deadlineAt: now + 30_000, now })).toBe(0)
    })

    it('carouselAiPerSlideBudgetMs divides the same window the plan does', () => {
      expect(carouselAiPerSlideBudgetMs(9, 'gpt-image-2.5-flare', { windowMs: 160_000 })).toBe(80_000)
      expect(carouselAiPerSlideBudgetMs(1, 'seedream-pro', { windowMs: 160_000 })).toBe(160_000)
      // The 1 s floor lives in the function, for every caller of it.
      expect(carouselAiPerSlideBudgetMs(5, 'gpt-image-2.5-flare', { windowMs: 0 })).toBe(1_000)
    })

    it('leaves the shared automatic ladder alone', () => {
      expect(carouselAiSlidePlan(5, 'auto')).toEqual({ budgetMs: 65_000, fallbackModels: [] })
      expect(carouselAiSlidePlan(5, 'auto', { windowMs: 240_000 })).toEqual({ budgetMs: 65_000, fallbackModels: [] })
    })

    it('the plan\'s budget yields exactly one real attempt for the fallback under the ladder\'s own reserve arithmetic', () => {
      for (const model of ['gpt-image-2.5-flare', 'nano-banana-pro', 'seedream'] as const) {
        const plan = carouselAiSlidePlan(5, model, { windowMs: 240_000 })
        expect(plan.fallbackModels).toHaveLength(1)
        expect(plan.budgetMs).toBe(GRAPHIC_MODEL_SELECTED_CEILING_MS[model] + FALLBACK_RUNG_RESERVE_MS)
        expect(namedFallbackReserveMs({ budgetMs: plan.budgetMs, primary: model, fallbacks: 1 })).toBe(FALLBACK_RUNG_RESERVE_MS)
      }
    })
  })

  // The two halves of a per-model window live in different files, and only the SMALLER one binds:
  // `rungBudget` in generate-graphic-image.ts takes min(its own ceiling, the caller's budget). When
  // Nano moved to a direct Google call its ladder ceiling was raised and this cap was not, so the
  // new ceiling was unreachable and direct Gemini stayed on OpenRouter-era headroom — a config
  // change that read as a behaviour change and was neither.
  it('does not let a per-model carousel cap sit below the ladder ceiling it feeds', () => {
    // ONE table: the plan and the ladder both read `GRAPHIC_MODEL_SELECTED_CEILING_MS`.
    expect(carouselAiPerSlideBudgetMs(1, 'nano-banana-pro')).toBe(GRAPHIC_MODEL_SELECTED_CEILING_MS['nano-banana-pro'])
    expect(GRAPHIC_MODEL_SELECTED_CEILING_MS['nano-banana-pro']).toBe(180_000)
  })
})

describe('ENG-889 — the deck anchor plan', () => {
  const NOW = 1_000_000

  it('is on by default for a raw deck; with no deadline the provider window bounds the wait', () => {
    expect(CAROUSEL_DECK_ANCHOR_ENABLED).toBe(true)
    // Five slides, no deadline: 180 s a slide, the four after the cover one wave on seven workers.
    const five = carouselAiSlidePlan(5, 'gpt-image-2.5-flare')
    expect(five.budgetMs).toBe(180_000)
    expect(carouselDeckAnchorPlan({ referenceMode: 'raw', slideCount: 5, slideBudgetMs: five.budgetMs }))
      .toEqual({ use: true, waitMs: 60_000, spareMs: 60_000 })
    // Nine slides, no deadline: 120 s a slide and two waves after the cover fill the 240 s window —
    // no wait fits, so the deck paints at once rather than run past the window it was sized to.
    const nine = carouselAiSlidePlan(9, 'gpt-image-2.5-flare')
    expect(nine.budgetMs).toBe(120_000)
    expect(carouselDeckAnchorPlan({ referenceMode: 'raw', slideCount: 9, slideBudgetMs: nine.budgetMs }))
      .toEqual({ use: false, reason: 'no_time_to_wait' })
  })

  it.each([9, 10])('a %i-slide deck: slides 2..n are two waves on the SEVEN workers the cover leaves, each at its whole budget', (slideCount) => {
    // Two waves of a 240 s window, 120 s a slide.
    const plan = carouselAiSlidePlan(slideCount, 'gpt-image-2.5-flare', { windowMs: 240_000 })
    expect(plan).toEqual({ budgetMs: 120_000, fallbackModels: [] })
    const anchor = (deadlineMs: number) => carouselDeckAnchorPlan({
      referenceMode: 'raw', slideCount, slideBudgetMs: plan.budgetMs, deadlineAt: NOW + deadlineMs, now: NOW,
    })
    // 8 or 9 slides after the cover on 7 workers: two waves, 240 s owed. 360 s left is 300 s above
    // the route's 60 s headroom: 60 s to spare, and the wait is bound by it.
    expect(anchor(360_000)).toEqual({ use: true, waitMs: 60_000, spareMs: 60_000 })
    // 340 s: 280 s above headroom, 240 s owed — a 40 s wait.
    expect(anchor(340_000)).toEqual({ use: true, waitMs: 40_000, spareMs: 40_000 })
    // 300 s: nothing to spare. (Counted on all eight workers, a 9-slide deck's eight later slides were
    // one wave and this deadline "had" a full minute — the wait its second wave then paid for.)
    expect(anchor(300_000)).toEqual({ use: false, reason: 'no_time_to_wait' })
  })

  it('a plan with a fallback keeps its reserve on top of the primary: the wait is sized on the whole budget', () => {
    // Eight GPT slides with a named fallback: 180 s primary + 45 s reserve; the seven after the cover, one wave.
    const plan = carouselAiSlidePlan(8, 'gpt-image-2.5-flare', { windowMs: 240_000 })
    expect(plan.budgetMs).toBe(225_000)
    expect(carouselDeckAnchorPlan({ referenceMode: 'raw', slideCount: 8, slideBudgetMs: plan.budgetMs, deadlineAt: NOW + 300_000, now: NOW }))
      .toEqual({ use: false, reason: 'no_time_to_wait' })
    expect(carouselDeckAnchorPlan({ referenceMode: 'raw', slideCount: 8, slideBudgetMs: plan.budgetMs, deadlineAt: NOW + 345_000, now: NOW }))
      .toEqual({ use: true, waitMs: 60_000, spareMs: 60_000 })
  })

  it('waits as long as the cover itself may take (its word repaint included), never past what the deadline spares', () => {
    const plan = carouselAiSlidePlan(8, 'gpt-image-2.5-flare', { windowMs: 240_000 })
    expect(plan.budgetMs).toBe(225_000)
    const anchor = (deadlineMs: number, startedMs = 0) => carouselDeckAnchorPlan({
      referenceMode: 'raw', slideCount: 8, slideBudgetMs: plan.budgetMs, deadlineAt: NOW + deadlineMs, now: NOW + startedMs,
    })
    // 375 s: 315 s above headroom, 225 s owed — the wait is the 90 s spare.
    expect(anchor(375_000)).toEqual({ use: true, waitMs: 90_000, spareMs: 90_000 })
    // A render effect's lease (600 s) at the painter's start: the cover's whole budget, 225 s (a
    // cover needing its repaint, ~85 s, is well inside it; the cover settles the wait when decided).
    expect(anchor(600_000)).toEqual({ use: true, waitMs: 225_000, spareMs: 315_000 })
    // The same lease after a content stage that took 270 s: 45 s spare — recorded, and the wait.
    expect(anchor(600_000, 270_000)).toEqual({ use: true, waitMs: 45_000, spareMs: 45_000 })
  })

  it('is off when switched off, in structured mode, and on a one-slide piece', () => {
    expect(carouselDeckAnchorPlan({ enabled: false, referenceMode: 'raw', slideCount: 5, slideBudgetMs: 225_000 })).toEqual({ use: false, reason: 'disabled' })
    expect(carouselDeckAnchorPlan({ referenceMode: 'structured', slideCount: 5, slideBudgetMs: 225_000 })).toEqual({ use: false, reason: 'structured_mode' })
    expect(carouselDeckAnchorPlan({ referenceMode: 'raw', slideCount: 1, slideBudgetMs: 225_000 })).toEqual({ use: false, reason: 'single_slide' })
  })
})

describe('ENG-889 — what a slide starting now may spend', () => {
  const NOW = 1_000_000

  it('its plan budget, never past the deadline\'s route headroom; with no deadline, the plan budget', () => {
    expect(carouselAiSlideBudgetMs({ planBudgetMs: 120_000 })).toBe(120_000)
    expect(carouselAiSlideBudgetMs({ planBudgetMs: 120_000, deadlineAt: NOW + 400_000, now: NOW })).toBe(120_000)
    // A worker's later slide with 110 s to its deadline: 50 s above the route headroom.
    expect(carouselAiSlideBudgetMs({ planBudgetMs: 120_000, deadlineAt: NOW + 110_000, now: NOW })).toBe(50_000)
    expect(carouselAiSlideBudgetMs({ planBudgetMs: 120_000, deadlineAt: NOW + 30_000, now: NOW })).toBe(0)
  })
})

// ENG-2244 (27 Nov) — a slide may wait up to a minute for its style examples, only out of what the
// deadline spares after its own budget and the waves still queued behind it.
describe('ENG-2244 — carouselReferencesAllowanceMs', () => {
  const now = 1_000_000
  const headroom = 60_000
  it('gives a minute when the deadline spares it after this slide and the waves behind it', async () => {
    const { carouselReferencesAllowanceMs, CAROUSEL_REFERENCES_ALLOWANCE_MS } = await import('@/lib/content/carousel-ai-models')
    expect(CAROUSEL_REFERENCES_ALLOWANCE_MS).toBe(60_000)
    // 99e4cbb8 shape: 327 s left above the headroom when slides 2..9 start, a 120 s budget, one slide queued behind.
    expect(carouselReferencesAllowanceMs({ slideBudgetMs: 120_000, slidesQueuedAfter: 1, concurrency: 8, deadlineAt: now + headroom + 327_000, now })).toBe(60_000)
  })
  it('gives only what is spare, and none when nothing is', async () => {
    const { carouselReferencesAllowanceMs } = await import('@/lib/content/carousel-ai-models')
    // 260 s left: 120 s for this slide, 120 s for the wave behind it, 20 s spare.
    expect(carouselReferencesAllowanceMs({ slideBudgetMs: 120_000, slidesQueuedAfter: 3, concurrency: 8, deadlineAt: now + headroom + 260_000, now })).toBe(20_000)
    // The last wave: only this slide's own budget is owed.
    expect(carouselReferencesAllowanceMs({ slideBudgetMs: 120_000, slidesQueuedAfter: 0, concurrency: 8, deadlineAt: now + headroom + 150_000, now })).toBe(30_000)
    // Two waves still queued behind it: nothing spare, no wait.
    expect(carouselReferencesAllowanceMs({ slideBudgetMs: 120_000, slidesQueuedAfter: 9, concurrency: 8, deadlineAt: now + headroom + 300_000, now })).toBe(0)
  })
  it('gives none without a deadline: there is nothing to size it on', async () => {
    const { carouselReferencesAllowanceMs } = await import('@/lib/content/carousel-ai-models')
    expect(carouselReferencesAllowanceMs({ slideBudgetMs: 120_000, slidesQueuedAfter: 0 })).toBe(0)
  })
})
