import {
  DEFAULT_GPT_IMAGE_MODEL,
  FALLBACK_RUNG_RESERVE_MS,
  GRAPHIC_MODEL_SELECTED_CEILING_MS,
  MIN_LADDER_RUNG_MS,
  type GraphicModel,
} from '@/lib/ai/graphic-ladder-limits'

export const CAROUSEL_AI_IMAGE_MODEL_OPTIONS = [
  {
    value: 'auto',
    label: 'Automatic fallback',
    description: 'GPT Image 2.5 Flare, then Nano Banana Pro, then Seedream 5.0.',
  },
  {
    value: 'gpt-image-2.5-flare',
    label: 'GPT Image 2.5 Flare',
    description: 'Fast GPT Image 2.5 generation through OpenRouter. The default painter.',
  },
  {
    value: 'gpt-image-2.5-sunburst',
    label: 'GPT Image 2.5 Sunburst',
    description: 'Higher-quality GPT Image 2.5 generation through OpenRouter.',
  },
  {
    value: 'nano-banana-pro',
    label: 'Nano Banana Pro',
    description: 'Reference-guided Google Gemini generation, direct.',
  },
  {
    value: 'seedream',
    label: 'Seedream 5.0',
    description: 'Direct BytePlus generation with reference URLs.',
  },
  {
    value: 'seedream-pro',
    label: 'Seedream 5.0 Pro',
    description: 'Reference-faithful BytePlus generation with up to 10 references and targeted editing.',
  },
] as const

export type CarouselAiImageModel = typeof CAROUSEL_AI_IMAGE_MODEL_OPTIONS[number]['value']
export type ExplicitCarouselAiImageModel = Exclude<CarouselAiImageModel, 'auto'>

/**
 * Reference-guided carousel generation defaults to the most reference-faithful provider.
 * Operators can still choose another explicit model or the shared automatic fallback ladder.
 */
export const DEFAULT_CAROUSEL_AI_IMAGE_MODEL: CarouselAiImageModel = 'seedream-pro'

/**
 * Raw whole-slide generation is intentionally carousel-scoped. Do not reuse the shared `auto`
 * ladder here: one painter for the deck, and any operator-chosen retry recorded explicitly instead
 * of silently changing visual engines between slides. The one availability fallback ENG-616 adds
 * is Nano Banana Pro, prompted for its own canvas, and a slide that used it says so in
 * `fell_back_from` — never a silent change. The painter is the shared GPT default (ENG-1138).
 */
export const DEFAULT_RAW_CAROUSEL_AI_IMAGE_MODEL: CarouselAiImageModel = DEFAULT_GPT_IMAGE_MODEL

/**
 * ENG-1138 — ids no longer offered that stored intents and API callers may still send, each read as
 * the model that replaced it. GPT Image 2 is not painted anywhere any more.
 */
const RETIRED_CAROUSEL_AI_IMAGE_MODELS: Readonly<Record<string, CarouselAiImageModel>> = {
  'gpt-image-2': DEFAULT_GPT_IMAGE_MODEL,
}

/**
 * ENG-848 — the model for the carousel's STORY PICTURES (`ai_call_usage.tag`
 * `carousel.content-picture`): the text-free pictures `loadHtmlCarouselContext` draws for slides no
 * researched photo covered. Read by BOTH render paths: `renderAiReferenceCarouselForRun` (the
 * whole-slide painter is handed them as content references) and `renderHtmlCarouselForRun` (the
 * "use real photos" layered template places them on the slide, resized to 1080×1350). The painter
 * itself is NOT this setting.
 *
 * Was Seedream 5.0 Lite at 2K. Measured 26 Sept 2026 on the exact Seedream requests (prompt and
 * masked references) of three real production carousels, two pictures each, twice:
 *
 * | | Seedream 2K | this |
 * |---|---|---|
 * | typical / slow one in ten | 57 s / 71 s | **17 s / 21 s** |
 * | succeeded | 11 of 12 (one timeout) | **12 of 12** |
 * | cost per picture | $0.035 | $0.056 |
 * | Andre's blind review | | **won 2 of 2** |
 *
 * Medium quality (the ladder's default), 1K, 4:5 asked (GPT Image serves 3:4; the picture is
 * cropped to the slide), single rung — exactly how the bake-off called it. A moderation refusal
 * still stops the picture (the slide goes text-only); it never tries another model (ENG-616).
 *
 * The layered path joined this setting later (was GPT Image 2 at 2K, Seedream 5.0 Lite behind it;
 * the fallback was dropped with the move). There the picture is shown on the slide itself, so a 1K
 * picture (expected about 1,024 px on its long side — Flare at 2K measured 864×1536 on staging) is
 * ENLARGED to fill 1080×1350, about 1.4×, where the 2K one was reduced. If those slides look soft,
 * give that path `resolution: '2K'` on its own.
 *
 * To revert, set this to `{ model: 'seedream' }` — one line. (`resolution` is read by the GPT rungs
 * only; Seedream keeps its own 2K size.)
 */
export const CAROUSEL_STORY_PICTURE_SETTINGS: {
  model: GraphicModel
  resolution?: '512' | '1K' | '2K' | '4K'
} = { model: DEFAULT_GPT_IMAGE_MODEL, resolution: '1K' }

export const CAROUSEL_AI_REFERENCE_MODES = ['structured', 'raw'] as const
export type CarouselAiReferenceMode = typeof CAROUSEL_AI_REFERENCE_MODES[number]
export const DEFAULT_CAROUSEL_AI_REFERENCE_MODE: CarouselAiReferenceMode = 'raw'

export function isCarouselAiReferenceMode(value: unknown): value is CarouselAiReferenceMode {
  return CAROUSEL_AI_REFERENCE_MODES.includes(value as CarouselAiReferenceMode)
}

/**
 * The render route has a 300s ceiling. Keep the provider portion within 240s so reference loading,
 * storage uploads, variant selection, and the final response retain roughly one minute of headroom.
 * Slides render concurrently, so larger carousels divide this window across processing waves.
 *
 * TWO fan-outs, deliberately separate:
 *  - `CAROUSEL_AI_MAX_CONCURRENCY` (5) — the STORY-PICTURE stage in front of the painter
 *    (`loadHtmlCarouselContext`: Seedream through BytePlus, and the layered path's GPT
 *    backgrounds). Unchanged.
 *  - `CAROUSEL_AI_PAINT_CONCURRENCY` (8) — the whole-slide PAINTER (`renderAiReferenceCarouselForRun`)
 *    and the slide plan it is sized on.
 */
export const CAROUSEL_AI_MAX_CONCURRENCY = 5
/**
 * ENG-848 (A7) — whole-slide paints at once: 8, up from 5.
 *
 * Prod, 26 Sep (ENG-808, 12 decks): on 6–8-slide decks the slides past the fifth waited ~48 s for a
 * free painter, 9% of all render time. At 8 an 8-slide deck — the largest routine deck — paints in
 * ONE wave.
 *
 * Why this does not stretch the lease (`RENDER_CAROUSEL_LEASE_SECONDS`, 600 s — ENG-722/729): the
 * painter's WALL time is bounded by its provider window (≤ 240 s, `carouselAiProviderWindowMs`),
 * not by the fan-out. Waves divide that same window: an 8-slide deck was two waves of 120 s a
 * slide and is now one wave of up to the model's cap plus its fallback (225 s) — the same 240 s
 * ceiling, reached sooner. The story-picture stage's half of the lease is computed from its own
 * concurrency and is untouched, so the ENG-722 split between the two stages does not move.
 * (ENG-889's deck anchor puts the cover's wait in front of that wave, and the wait is only ever what
 * the deadline spares after slides 2..n's budgets, so the painter still ends inside the deadline.)
 *
 * Why 8 and not more: GPT Image goes through OpenRouter (and its availability fallback, Nano
 * Banana Pro, straight to Google). Both retry a 429 (`callOpenRouterImageGen`, `callGeminiImageGen`),
 * and a render's paints are its only image calls while it paints — 8 in flight is far inside
 * either provider's image rate limits, and one render per workspace runs at a time (the morning
 * brief renders its picks one after another; ENG-848 A9 is where that would change). The shared
 * describe/face-scan caches make every slide's style reference ONE vision call, whatever the
 * fan-out. Memory: 8 slides × (4 inlined references + one 2K PNG) stays well under the function's.
 */
export const CAROUSEL_AI_PAINT_CONCURRENCY = 8
const CAROUSEL_AI_PROVIDER_WINDOW_MS = 240_000
/** The minute the 240 s window leaves a 300 s route — what a caller's deadline is held back by. */
export const CAROUSEL_AI_ROUTE_HEADROOM_MS = 60_000
const AUTO_PER_SLIDE_BUDGET_MS = 65_000

/**
 * ENG-616 — the provider window a caller actually has, when it knows its deadline.
 *
 * The 240 s constant is sized for a 300 s route measured from the START of the render; a caller
 * that reaches the whole-slide stage late (the reference renderer's content-asset stage runs its
 * own Seedream ladder first) has less than that, and one on a longer route (the manual
 * render-carousel route, 600 s) has no more — the window is only ever SHRUNK by the deadline,
 * never widened, so no rung anywhere gets more than it has today. Without a deadline there is
 * no window to plan on (`undefined`): the plan is then the nominal one with NO fallback, because
 * a fallback is 45 s more work in the same route and only a caller that can say how much time
 * it has may buy that. Rounded down to the second so a window taken at once is the nominal one.
 */
export function carouselAiProviderWindowMs(opts: { deadlineAt?: number; now?: number } = {}): number | undefined {
  if (opts.deadlineAt === undefined) return undefined
  const leftMs = carouselAiRemainingMs(opts.deadlineAt, opts.now ?? Date.now())
  return Math.min(CAROUSEL_AI_PROVIDER_WINDOW_MS, Math.floor(leftMs / 1000) * 1000)
}

/**
 * What a caller's deadline leaves above the route headroom, never negative — the one place that
 * subtraction is spelled, so the content stage's half and the painter's window are halves of the
 * SAME remainder (ENG-722).
 */
function carouselAiRemainingMs(deadlineAt: number, now: number): number {
  return Math.max(0, deadlineAt - now - CAROUSEL_AI_ROUTE_HEADROOM_MS)
}

/**
 * ENG-722 — the content-picture stage's share of what the render has left.
 *
 * Before the whole-slide painter runs, `loadHtmlCarouselContext` draws a CONTENT picture for every
 * slide with no real photo (Seedream, five at a time). That stage used to take the ladder's full
 * 150 s per picture regardless of the deadline, so an 8-slide deck under the durable effect's
 * lease (then 330 s; `RENDER_CAROUSEL_LEASE_SECONDS` since ENG-729) spent two waves — up to
 * 300 s — before the painter started, reached it with 41 s,
 * and shipped eight template slides (THR, 2026-09-18 03:07 and 03:18 UTC). The painter's plan was
 * sized against the deadline (ENG-616); the stage in front of it was not.
 *
 * The split is half: the stage may spend half of what is left above the route headroom, divided
 * across its waves; the painter keeps the other half, which `carouselAiProviderWindowMs` then
 * measures for itself. Half because neither stage can have its nominal budget inside one lease
 * and neither is worth more than the other — a deck of real pictures on template slides is as
 * broken as a deck of painted slides with no pictures. A caller with no deadline (the layered
 * html path, the legacy pipeline) keeps the nominal budget, as it does for the painter.
 *
 * `perPictureBudgetMs` is what the plan can give; whether it is worth starting is the caller's
 * call — `resolveAiAsset` skips below one real attempt (its `CONTENT_PICTURE_MIN_BUDGET_MS`) with
 * a reason code rather than starting a picture it will abort, and sets the figure check's floor
 * aside out of it on a named-person slide. The plan does not repeat that floor.
 */
export interface CarouselContentStagePlan {
  /** The stage's window, or undefined when the caller gave no deadline (nominal budgets). */
  windowMs: number | undefined
  /** What each picture's ladder may spend: the nominal budget, or the window's share per wave. */
  perPictureBudgetMs: number
  /** When the stage must be finished, or undefined without a deadline. */
  stageDeadlineAt: number | undefined
  waves: number
}

const CONTENT_STAGE_SHARE = 0.5

/** See the note above `CarouselContentStagePlan`. */
export function carouselContentStagePlan(opts: {
  pictureCount: number
  nominalBudgetMs: number
  /** How many pictures the caller draws at once — the plan's waves must be the loop's waves. */
  concurrency: number
  deadlineAt?: number
  now?: number
}): CarouselContentStagePlan {
  const waves = carouselAiWaves(opts.pictureCount, opts.concurrency)
  if (opts.deadlineAt === undefined) {
    return { windowMs: undefined, perPictureBudgetMs: opts.nominalBudgetMs, stageDeadlineAt: undefined, waves }
  }
  const now = opts.now ?? Date.now()
  const leftMs = carouselAiRemainingMs(opts.deadlineAt, now)
  const windowMs = Math.floor((leftMs * CONTENT_STAGE_SHARE) / 1000) * 1000
  return {
    windowMs,
    perPictureBudgetMs: Math.min(opts.nominalBudgetMs, carouselAiWaveBudgetMs(opts.pictureCount, windowMs, opts.concurrency)),
    stageDeadlineAt: now + windowMs,
    waves,
  }
}

/** How many waves a deck takes at a concurrency — the one place that arithmetic is spelled. */
function carouselAiWaves(count: number, concurrency: number = CAROUSEL_AI_PAINT_CONCURRENCY): number {
  const normalizedCount = Math.max(1, Math.ceil(count))
  return Math.ceil(normalizedCount / Math.max(1, concurrency))
}

/** One wave's share of the window: the painter's fan-out renders at once, larger decks divide it across waves. */
function carouselAiWaveBudgetMs(slideCount: number, windowMs: number, concurrency: number = CAROUSEL_AI_PAINT_CONCURRENCY): number {
  return Math.floor(Math.max(0, windowMs) / carouselAiWaves(slideCount, concurrency))
}
export function carouselAiPerSlideBudgetMs(
  slideCount: number,
  model: CarouselAiImageModel,
  opts: { windowMs?: number } = {},
): number {
  // `auto` is a fixed per-slide figure, as it always was, under any window at least the nominal
  // one — it is not wave-planned. A window SHRUNK below nominal (a caller's deadline is near)
  // binds it like any model, so one deadline does not mean opposite things by picker choice.
  if (model === 'auto') {
    return opts.windowMs === undefined || opts.windowMs >= CAROUSEL_AI_PROVIDER_WINDOW_MS
      ? AUTO_PER_SLIDE_BUDGET_MS
      : Math.max(1_000, Math.min(AUTO_PER_SLIDE_BUDGET_MS, carouselAiWaveBudgetMs(slideCount, opts.windowMs)))
  }
  return Math.max(1_000, Math.min(
    GRAPHIC_MODEL_SELECTED_CEILING_MS[model],
    carouselAiWaveBudgetMs(slideCount, opts.windowMs ?? CAROUSEL_AI_PROVIDER_WINDOW_MS),
  ))
}

/**
 * ENG-616 — the one AVAILABILITY fallback for each explicit model: a DIFFERENT VENDOR wherever
 * one exists, because a gateway outage takes every model behind it — a GPT sibling is no fallback
 * for an OpenRouter failure. The renderer builds the prompt per rung (`generateGraphicImage`'s
 * `prompt(model)`), so the fallback is told ITS canvas and margins (ENG-711: GPT paints 2:3 with
 * rows trimmed; Nano and Seedream paint 4:5 exactly), not the primary's. The fallback also has
 * to FINISH in the 45 s it is reserved: Nano falls to Seedream, not GPT, because GPT Image 2
 * rarely returns inside 45 s (5/5 timeouts at ~45 s, 2026-08-14 probe) while Seedream does.
 * A moderation refusal never reaches this rung — the ladder stops on it — and the HTML template
 * stays the terminal fallback (ENG-615).
 */
export const CAROUSEL_AI_AVAILABILITY_FALLBACK: Partial<Record<ExplicitCarouselAiImageModel, ExplicitCarouselAiImageModel>> = {
  'gpt-image-2.5-flare': 'nano-banana-pro',
  'gpt-image-2.5-sunburst': 'nano-banana-pro',
  'nano-banana-pro': 'seedream',
  seedream: 'nano-banana-pro',
  // Seedream Pro has none: its 210 s cap plus a 45 s reserve never fits the 240 s window.
}


export type CarouselAiSlidePlan = Readonly<{
  /** The ladder budget for one slide: the primary's cap plus the fallback's reserve when there is room. */
  budgetMs: number
  /** The availability fallback, or none when the wave window cannot hold a real second attempt. */
  fallbackModels: ExplicitCarouselAiImageModel[]
}>

/**
 * ENG-616 — the per-slide ladder plan the carousel renderer hands to `generateGraphicImage`.
 *
 * `carouselAiPerSlideBudgetMs` alone could not carry a fallback: the ladder reserves its 20 s
 * start floor per later rung out of the same budget, so naming a fallback without adding room for
 * it shortened the primary (on a 180 s GPT cap, 180 s → 160 s) and left the fallback a floor it
 * could not draw in. This sizes the budget as `primary cap + 45 s` when the wave window has room
 * for both — the primary keeps its full cap and the fallback has a real window — and names the
 * fallback only then. When the window is tight (two or more waves of eight for GPT; Seedream Pro
 * always) the plan is what it was: the primary alone, on the wave's share, with the HTML
 * template as the only fallback.
 *
 * The window is `windowMs` — what `carouselAiProviderWindowMs` says a caller with a deadline has
 * left, capped at the 240 s constant — so no route ceiling moves (render-carousel 600 s,
 * editorial-sweep 300 s, the render effect's lease — `RENDER_CAROUSEL_LEASE_SECONDS`): the
 * fallback is named when the wave's share of THAT window holds the primary's cap plus at least
 * the ladder's floor (the budget is that share, up to cap + one real attempt), and otherwise the
 * primary alone on that share. A caller with NO window (no deadline to size on) gets the nominal
 * plan it always had and no fallback.
 */
export function carouselAiSlidePlan(
  slideCount: number,
  model: CarouselAiImageModel,
  opts: { windowMs?: number } = {},
): CarouselAiSlidePlan {
  if (model === 'auto') return { budgetMs: carouselAiPerSlideBudgetMs(slideCount, model, opts), fallbackModels: [] }
  const fallback = CAROUSEL_AI_AVAILABILITY_FALLBACK[model]
  const cap = GRAPHIC_MODEL_SELECTED_CEILING_MS[model]
  if (fallback && opts.windowMs !== undefined) {
    const wave = carouselAiWaveBudgetMs(slideCount, opts.windowMs)
    // Named whenever the wave's share leaves the ladder at least its start floor above the
    // primary's cap: the ladder sizes the reserve from that room (`namedFallbackReserveMs`), so
    // a full share buys one real 45 s attempt and a tighter one still catches a FAST primary
    // failure — an outage, the case the fallback exists for — without shortening the primary.
    if (wave >= cap + MIN_LADDER_RUNG_MS) {
      return { budgetMs: Math.min(cap + FALLBACK_RUNG_RESERVE_MS, wave), fallbackModels: [fallback] }
    }
  }
  // No room above the primary's cap, or no window to know: the primary alone on the wave's share.
  return { budgetMs: carouselAiPerSlideBudgetMs(slideCount, model, opts), fallbackModels: [] }
}

/**
 * ENG-889 — paint the cover first and hand it to slides 2..n as their DECK ANCHOR (a second STYLE
 * reference: "match its type and colours exactly"). ON by default; set false to paint every slide
 * at once, as before. The render records whether the anchor was used and why not.
 */
export const CAROUSEL_DECK_ANCHOR_ENABLED = true
/** A wait shorter than this cannot hold a cover paint; the deck paints at once instead. */
export const CAROUSEL_DECK_ANCHOR_MIN_WAIT_MS = 30_000

export type CarouselDeckAnchorPlan =
  /** `spareMs`: what the deadline (or window) spares after slides 2..n's own budgets — recorded. */
  | { use: true; waitMs: number; spareMs: number }
  | { use: false; reason: 'disabled' | 'structured_mode' | 'single_slide' | 'no_time_to_wait' }

/**
 * ENG-889 — whether this render paints its cover first, and how long the rest may wait for it.
 *
 * The wait is as long as the cover itself may take — its own slide budget, its word repaint
 * included — within what is spare: the anchor is only ever a paint that PASSED its word check, and
 * the cover settles the wait the moment it is decided on every path (an anchor, or none: refused,
 * off the safe area, failed its words), so slides 2..n never idle past the cover's own answer. A
 * fixed minute missed every cover that needed its repaint (Torchlight 10, 29 Sep: 34 s paint + 38 s
 * repaint + checks = 84 s; the deck split between two headline fonts) and every slow first paint
 * (8 of 32 GPT paints ran past 60 s, ENG-860).
 *
 * Slides 2..n keep their WHOLE per-slide plan budget (the primary's cap and, when the plan names
 * one, the fallback's reserve on top): the anchor never shortens a paint. The wait comes out of what
 * the painter has left instead — the render's deadline above the route headroom or, with no
 * deadline, the provider window its wall time is sized to (the lease note on
 * {@link CAROUSEL_AI_PAINT_CONCURRENCY}) — less what slides 2..n still owe, wave by wave, on the
 * workers the cover leaves free: one fewer than the fan-out while it finishes. Too little left and
 * the anchor is off. Raw mode only — it is the prompt the anchor is written for.
 */
export function carouselDeckAnchorPlan(opts: {
  enabled?: boolean
  referenceMode: CarouselAiReferenceMode
  slideCount: number
  /** The slide plan's per-slide budget (`carouselAiSlidePlan(...).budgetMs`). */
  slideBudgetMs: number
  /** The caller's route deadline (epoch ms), when it has one. */
  deadlineAt?: number
  now?: number
}): CarouselDeckAnchorPlan {
  if (!(opts.enabled ?? CAROUSEL_DECK_ANCHOR_ENABLED)) return { use: false, reason: 'disabled' }
  if (opts.referenceMode !== 'raw') return { use: false, reason: 'structured_mode' }
  if (opts.slideCount < 2) return { use: false, reason: 'single_slide' }
  const leftMs = opts.deadlineAt === undefined
    ? CAROUSEL_AI_PROVIDER_WINDOW_MS
    : carouselAiRemainingMs(opts.deadlineAt, opts.now ?? Date.now())
  const owedMs = opts.slideBudgetMs * carouselAiWaves(opts.slideCount - 1, CAROUSEL_AI_PAINT_CONCURRENCY - 1)
  const spareMs = leftMs - owedMs
  const waitMs = Math.min(opts.slideBudgetMs, spareMs)
  if (waitMs < CAROUSEL_DECK_ANCHOR_MIN_WAIT_MS) return { use: false, reason: 'no_time_to_wait' }
  return { use: true, waitMs, spareMs }
}

/**
 * ENG-889 — what a slide starting NOW may spend, its review steps (the word check, its one repaint,
 * the picture checks) included: its plan budget, and never past the deadline's route headroom — a
 * worker's later slide, after the anchor's wait and its own earlier slides, gets what is left. With
 * no deadline, the plan budget: sized on the provider window, it caps nothing new.
 */
export function carouselAiSlideBudgetMs(opts: { planBudgetMs: number; deadlineAt?: number; now?: number }): number {
  if (opts.deadlineAt === undefined) return opts.planBudgetMs
  return Math.min(opts.planBudgetMs, carouselAiRemainingMs(opts.deadlineAt, opts.now ?? Date.now()))
}

/** ENG-2244 (27 Nov) — the most a slide waits for its style examples before its paint clock starts. */
export const CAROUSEL_REFERENCES_ALLOWANCE_MS = 60_000

/**
 * ENG-2244 (27 Nov) — how long a slide starting NOW may wait for its STYLE examples on top of its plan
 * budget (`awaitPreparedReferences`): up to {@link CAROUSEL_REFERENCES_ALLOWANCE_MS}, and only out of
 * what the deadline spares after this slide's own budget and the waves still queued behind it, so
 * neither the route headroom nor a later wave's budget is touched. With no deadline there is nothing
 * to size it on: none, as before.
 */
export function carouselReferencesAllowanceMs(opts: {
  /** This slide's budget (`carouselAiSlidePlan(...).budgetMs`), which the slides queued behind it also need. */
  slideBudgetMs: number
  /** Slides not yet started behind this one. */
  slidesQueuedAfter: number
  /** How many paint at once. */
  concurrency?: number
  deadlineAt?: number
  now?: number
}): number {
  if (opts.deadlineAt === undefined) return 0
  const leftMs = carouselAiRemainingMs(opts.deadlineAt, opts.now ?? Date.now())
  const wavesAfter = opts.slidesQueuedAfter > 0 ? carouselAiWaves(opts.slidesQueuedAfter, opts.concurrency) : 0
  const spareMs = leftMs - opts.slideBudgetMs * (1 + wavesAfter)
  return Math.max(0, Math.min(CAROUSEL_REFERENCES_ALLOWANCE_MS, spareMs))
}

export function isCarouselAiImageModel(value: unknown): value is CarouselAiImageModel {
  return CAROUSEL_AI_IMAGE_MODEL_OPTIONS.some((option) => option.value === value)
}

/**
 * A painter choice read from a request or a stored intent: an offered model as itself, a retired one
 * as its replacement (ENG-1138), anything else undefined. Readers of a choice use this, not
 * `isCarouselAiImageModel`, so an old saved `gpt-image-2` paints on Flare instead of being refused.
 */
export function resolveCarouselAiImageModel(value: unknown): CarouselAiImageModel | undefined {
  if (isCarouselAiImageModel(value)) return value
  return typeof value === 'string' ? RETIRED_CAROUSEL_AI_IMAGE_MODELS[value] : undefined
}

/**
 * ENG-616 — what the operator is told about a fallback for an explicit model: it is taken only
 * when the render has time for a second attempt (a render of eight slides or fewer), it is
 * never silent (`fell_back_from` names it), and a refusal never reaches it.
 */
export function carouselAiAvailabilityFallbackNote(value: CarouselAiImageModel): string {
  if (value === 'auto') return 'Automatic uses GPT Image 2.5 Flare → Nano Banana Pro → Seedream 5.0.'
  const fallback = CAROUSEL_AI_AVAILABILITY_FALLBACK[value]
  if (!fallback) return `${carouselAiImageModelLabel(value)} only — no provider fallback; its window leaves no room for one.`
  // The largest deck whose single wave of the nominal window still holds the primary's cap and
  // one real attempt — the most any render can carry; one that reaches its slides late has less.
  const maxSlides = Math.min(
    CAROUSEL_AI_PAINT_CONCURRENCY,
    Math.floor(CAROUSEL_AI_PROVIDER_WINDOW_MS / (GRAPHIC_MODEL_SELECTED_CEILING_MS[value] + FALLBACK_RUNG_RESERVE_MS)) * CAROUSEL_AI_PAINT_CONCURRENCY,
  )
  return `${carouselAiImageModelLabel(value)} first. If it is unavailable and the render still has time for a second attempt (up to ${maxSlides} slides), ${carouselAiImageModelLabel(fallback)} paints the slide and the record says so.`
}

export function carouselAiImageModelLabel(value: CarouselAiImageModel): string {
  return CAROUSEL_AI_IMAGE_MODEL_OPTIONS.find((option) => option.value === value)?.label ?? value
}
