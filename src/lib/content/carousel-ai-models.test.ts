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
} from '@/lib/content/carousel-ai-models'
import { FALLBACK_RUNG_RESERVE_MS, GRAPHIC_MODEL_SELECTED_CEILING_MS, namedFallbackReserveMs } from '@/lib/ai/graphic-ladder-limits'
import { RENDER_CAROUSEL_LEASE_SECONDS } from '@/lib/agent/effects/render-carousel-lease'

describe('carousel AI model defaults', () => {
  it('uses Seedream 5.0 Pro for reference-guided carousel generation', () => {
    expect(DEFAULT_CAROUSEL_AI_IMAGE_MODEL).toBe('seedream-pro')
  })

  it('keeps raw and automatic defaults unchanged while exposing both GPT Image 2.5 choices', () => {
    expect(DEFAULT_RAW_CAROUSEL_AI_IMAGE_MODEL).toBe('gpt-image-2')
    expect(CAROUSEL_AI_IMAGE_MODEL_OPTIONS[0].value).toBe('auto')
    expect(CAROUSEL_AI_IMAGE_MODEL_OPTIONS.map(option => option.value)).toEqual(expect.arrayContaining([
      'gpt-image-2.5-flare',
      'gpt-image-2.5-sunburst',
    ]))
  })
})

describe('carousel AI per-slide budgets', () => {
  it('keeps automatic fallback on the bounded shared ladder budget', () => {
    expect(carouselAiPerSlideBudgetMs(1, 'auto')).toBe(65_000)
    expect(carouselAiPerSlideBudgetMs(20, 'auto')).toBe(65_000)
  })

  it('gives selected GPT Image 2 more time for small carousels', () => {
    expect(carouselAiPerSlideBudgetMs(1, 'gpt-image-2')).toBe(180_000)
    expect(carouselAiPerSlideBudgetMs(5, 'gpt-image-2')).toBe(180_000)
  })

  it('gives both selected GPT Image 2.5 models the same bounded foreground window', () => {
    expect(carouselAiPerSlideBudgetMs(1, 'gpt-image-2.5-flare')).toBe(180_000)
    expect(carouselAiPerSlideBudgetMs(1, 'gpt-image-2.5-sunburst')).toBe(180_000)
  })

  // ENG-848 (A7) — the painter paints eight at once, so the window divides across eight-slide waves.
  it('divides the foreground provider window across eight-slide waves', () => {
    expect(CAROUSEL_AI_PAINT_CONCURRENCY).toBe(8)
    // An 8-slide deck is ONE wave now: the model's own cap, not half the window.
    expect(carouselAiPerSlideBudgetMs(6, 'gpt-image-2')).toBe(180_000)
    expect(carouselAiPerSlideBudgetMs(8, 'gpt-image-2')).toBe(180_000)
    expect(carouselAiPerSlideBudgetMs(9, 'gpt-image-2')).toBe(120_000)
    expect(carouselAiPerSlideBudgetMs(17, 'gpt-image-2')).toBe(80_000)
    expect(carouselAiPerSlideBudgetMs(25, 'gpt-image-2')).toBe(60_000)
  })

  it('never lets the painter\'s waves spend more than the one provider window, whatever the deck size', () => {
    // The lease math (ENG-722/729): the painter's wall time is waves × per-slide budget, and that
    // must stay inside the 240 s window at any fan-out — a wider fan-out only reaches it sooner.
    for (let slides = 1; slides <= 30; slides++) {
      const waves = Math.ceil(slides / CAROUSEL_AI_PAINT_CONCURRENCY)
      const plan = carouselAiSlidePlan(slides, 'gpt-image-2', { windowMs: 240_000 })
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
      expect(carouselAiSlidePlan(5, 'gpt-image-2', w)).toEqual({ budgetMs: 225_000, fallbackModels: ['nano-banana-pro'] })
      expect(carouselAiSlidePlan(3, 'seedream', w)).toEqual({ budgetMs: 195_000, fallbackModels: ['nano-banana-pro'] })
      expect(carouselAiSlidePlan(1, 'nano-banana-pro', w)).toEqual({ budgetMs: 225_000, fallbackModels: ['seedream'] })
    })

    it('a caller with NO window gets the plan it always had and no fallback — a fallback is 45 s more work it cannot size', () => {
      expect(carouselAiSlidePlan(5, 'gpt-image-2')).toEqual({ budgetMs: 180_000, fallbackModels: [] })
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
        // …and it has to FINISH in the 45 s reserve: GPT Image 2 rarely does, so nothing falls to it.
        expect(fallback, `${primary} → ${fallback}`).not.toMatch(/^gpt-image/)
      }
    })

    it('names no fallback when the wave window cannot hold a real second attempt', () => {
      const w = { windowMs: 240_000 }
      // Two waves (nine slides at eight at once): 120 s per slide — below gpt-image-2's 180 s cap,
      // let alone cap + floor.
      expect(carouselAiSlidePlan(9, 'gpt-image-2', w)).toEqual({ budgetMs: 120_000, fallbackModels: [] })
      // ENG-848 (A7) — an 8-slide deck is one wave now, so it has room for the fallback too.
      expect(carouselAiSlidePlan(8, 'gpt-image-2', w)).toEqual({ budgetMs: 225_000, fallbackModels: ['nano-banana-pro'] })
      // Seedream Pro has no fallback entry.
      expect(carouselAiSlidePlan(1, 'seedream-pro', w)).toEqual({ budgetMs: 210_000, fallbackModels: [] })
    })

    it('plans on the window it is given — the fallback whenever the wave share leaves the ladder its floor above the cap', () => {
      // 228 s left holds the cap and one real attempt.
      expect(carouselAiSlidePlan(5, 'gpt-image-2', { windowMs: 228_000 })).toEqual({ budgetMs: 225_000, fallbackModels: ['nano-banana-pro'] })
      // 220 s left (a 5-slide deck whose content-asset stage took 20 s): the fallback is still
      // named — the ladder reserves the 40 s of room, enough to catch a FAST primary failure —
      // and the primary keeps its whole cap.
      expect(carouselAiSlidePlan(5, 'gpt-image-2', { windowMs: 220_000 })).toEqual({ budgetMs: 220_000, fallbackModels: ['nano-banana-pro'] })
      expect(namedFallbackReserveMs({ budgetMs: 220_000, primary: 'gpt-image-2', fallbacks: 1 })).toBe(40_000)
      // 199 s left: below cap + floor, the primary alone on what is left, under its cap.
      expect(carouselAiSlidePlan(5, 'gpt-image-2', { windowMs: 199_000 })).toEqual({ budgetMs: 180_000, fallbackModels: [] })
      // 140 s left: the primary alone on what is left.
      expect(carouselAiSlidePlan(5, 'gpt-image-2', { windowMs: 140_000 })).toEqual({ budgetMs: 140_000, fallbackModels: [] })
      // Nothing left still starts the ladder at its 1 s floor rather than a zero budget.
      expect(carouselAiSlidePlan(5, 'gpt-image-2', { windowMs: 0 })).toEqual({ budgetMs: 1_000, fallbackModels: [] })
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
      expect(carouselAiPerSlideBudgetMs(9, 'gpt-image-2', { windowMs: 160_000 })).toBe(80_000)
      expect(carouselAiPerSlideBudgetMs(1, 'seedream-pro', { windowMs: 160_000 })).toBe(160_000)
      // The 1 s floor lives in the function, for every caller of it.
      expect(carouselAiPerSlideBudgetMs(5, 'gpt-image-2', { windowMs: 0 })).toBe(1_000)
    })

    it('leaves the shared automatic ladder alone', () => {
      expect(carouselAiSlidePlan(5, 'auto')).toEqual({ budgetMs: 65_000, fallbackModels: [] })
      expect(carouselAiSlidePlan(5, 'auto', { windowMs: 240_000 })).toEqual({ budgetMs: 65_000, fallbackModels: [] })
    })

    it('the plan\'s budget yields exactly one real attempt for the fallback under the ladder\'s own reserve arithmetic', () => {
      for (const model of ['gpt-image-2', 'nano-banana-pro', 'seedream'] as const) {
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
