/**
 * The numbers the graphic ladder (`generate-graphic-image.ts`) and the callers that size budgets
 * for it (`carousel-ai-models.ts`, the carousel renderers) both read. ONE home, sharp-free, so a
 * client component can import the carousel plan without pulling in the ladder's image stack, and
 * neither side mirrors the other's constants (ENG-616).
 */

/** Which model produced the bytes. Recorded on the ladder's output, never assumed. */
export type GraphicModel =
  | 'gpt-image-2.5-flare'
  | 'gpt-image-2.5-sunburst'
  | 'nano-banana-pro'
  | 'seedream'
  | 'seedream-pro'

/**
 * ENG-1138 — the GPT image model every graphic feature paints and edits with: carousels, graphics,
 * story pictures, clean plates and media layers, the MCP connector, agent-video keyframes. A new
 * graphic content type reads THIS, never a model id of its own. GPT Image 2.5 Flare replaced GPT
 * Image 2 on 7 Oct 2026: Andre's blind review of 42 matched carousel slides, Flare 20 · GPT Image 2
 * 7 · same 15; median paint 28 s vs 53 s; 4.8¢ vs 8.5¢ a slide; word checks equal.
 */
export const DEFAULT_GPT_IMAGE_MODEL = 'gpt-image-2.5-flare' satisfies GraphicModel
export const DEFAULT_GPT_IMAGE_MODEL_LABEL = 'GPT Image 2.5 Flare'

/** The shared `auto` ladder, in order — one list for the ladder and the render record that names it. */
export const AUTO_GRAPHIC_LADDER: readonly GraphicModel[] = [DEFAULT_GPT_IMAGE_MODEL, 'nano-banana-pro', 'seedream']

/** Floor below which a ladder rung is not worth starting — better to fall through than to start and be cut. */
export const MIN_LADDER_RUNG_MS = 20_000

/**
 * ENG-616 — what one availability fallback needs to actually run: one real attempt.
 *
 * The ladder reserves, per later rung, whatever room the caller's budget leaves ABOVE the
 * primary's ceiling, clamped between the start floor and this — so a caller that budgets
 * `primary ceiling + 45 s` (`carouselAiSlidePlan`) has the primary keep its whole window and the
 * fallback a real one, and a caller that budgets less (the layered carousel's 150 s) has the
 * primary keep the window it had and the fallback reached only on a fast failure, as before.
 * Reference fetching, resizing, describing and face-masking run on the ladder's clock; every
 * rung fixes its deadline only after them, so the reserve for the rung after it is whole. The
 * `auto` ladder keeps the floor as its reservation: raising it would starve auto's primary for
 * every small-budget caller (`body-images` at 90 s would hand GPT one second).
 */
export const FALLBACK_RUNG_RESERVE_MS = 45_000

/** Per-reference byte ceiling. GPT Image rejects references above ~4.5MB; downscale rather than drop. */
export const MAX_REFERENCE_BYTES = 4_000_000

/**
 * What the ladder reserves out of the primary's window for EACH of its named fallbacks: the room
 * the budget leaves above the primary's ceiling, shared among them, clamped between the start
 * floor and one real attempt. The inverse of a caller's `ceiling + reserve × fallbacks` budget
 * (`carouselAiSlidePlan`), so the two cannot disagree — this is the arithmetic, written once.
 */
export function namedFallbackReserveMs(params: { budgetMs: number; primary: GraphicModel; fallbacks: number }): number {
  if (params.fallbacks <= 0) return MIN_LADDER_RUNG_MS
  const room = Math.floor((params.budgetMs - GRAPHIC_MODEL_SELECTED_CEILING_MS[params.primary]) / params.fallbacks)
  return Math.min(FALLBACK_RUNG_RESERVE_MS, Math.max(MIN_LADDER_RUNG_MS, room))
}

/**
 * Each model's measured safe window when it is the SELECTED primary (or the last rung, with
 * nothing to reserve for). Ceilings, not reservations: the ladder takes the smaller of this and
 * what is left of the caller's budget, and the carousel plan caps its per-slide budget with it.
 * ONE table: when Nano moved to a direct Google call, a raised ladder ceiling with an unmoved
 * carousel cap was unreachable and read as a behaviour change that was neither. The AI Images
 * studio does NOT come through the ladder; it calls `callGeminiImageGen` directly with its own
 * 240 s window against a 300 s route.
 */
export const GRAPHIC_MODEL_SELECTED_CEILING_MS: Record<GraphicModel, number> = {
  'gpt-image-2.5-flare': 180_000,
  'gpt-image-2.5-sunburst': 180_000,
  'nano-banana-pro': 180_000,
  seedream: 150_000,
  'seedream-pro': 210_000,
}

/** Hard cap on how many references a paint is sent. Four is GPT Image 2's practical limit. */
export const MAX_REFERENCES = 4
