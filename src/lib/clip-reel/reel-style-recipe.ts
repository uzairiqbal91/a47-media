/**
 * ENG-1174 (A5) / ENG-1175 (A6) — a reel STYLE, as a recipe: what the publisher's own layer looks
 * like, learned from a brand's example reels (Andre, 9 Oct: "the AI analyses pacing, headline,
 * on-screen captions/text boxes, placement, colour and shape").
 *
 * A fixed vocabulary on purpose: the reel maker can only draw what it knows, so the learner is asked
 * to choose from these words, and anything else is dropped rather than half-drawn. The three Phase 1
 * templates are built-in recipes, so a brand with no examples keeps today's look.
 *
 * Colours are brand ROLES (`accent`, `ground`, `ink`) or fixed `white` / `black` — never a learned hex:
 * a reel is drawn in the brand's own colours, and what an example teaches is where they go.
 *
 * Credit stays in the caption only (Andre, 5 Oct): a source tag seen on screen in an example is
 * recorded, never drawn.
 */
import { z } from 'zod'

import { DEFAULT_REEL_TEMPLATE, REEL_TEMPLATES, type ReelTemplateId } from './brand-reel-layout'

export const RECIPE_COLOURS = ['accent', 'ground', 'ink', 'white', 'black'] as const
export type RecipeColour = (typeof RECIPE_COLOURS)[number]

export const reelStyleRecipeSchema = z.object({
  /** full = the video fills the screen; boxed = the video sits in a box on the brand's ground; framed = a brand-coloured frame around it. */
  layout: z.enum(['full', 'boxed', 'framed']).catch('full'),
  headline: z.object({
    show: z.boolean().catch(true),
    position: z.enum(['top', 'bottom', 'auto']).catch('auto'),
    /** whole = on screen throughout; first_seconds = only at the start. */
    timing: z.enum(['whole', 'first_seconds']).catch('whole'),
    seconds: z.number().min(1).max(15).catch(4),
    box: z.object({
      shape: z.enum(['square', 'rounded', 'none']).catch('square'),
      fill: z.enum(RECIPE_COLOURS).catch('black'),
      opacity: z.number().min(0.3).max(1).catch(0.85),
      /** A bar of colour down the box's left edge. */
      bar: z.enum([...RECIPE_COLOURS, 'none']).catch('none'),
    }).catch({ shape: 'square', fill: 'black', opacity: 0.85, bar: 'none' }),
    text: z.object({
      colour: z.enum([...RECIPE_COLOURS, 'auto']).catch('auto'),
      case: z.enum(['as_written', 'upper']).catch('as_written'),
    }).catch({ colour: 'auto', case: 'as_written' }),
  }).catch({ show: true, position: 'auto', timing: 'whole', seconds: 4, box: { shape: 'square', fill: 'black', opacity: 0.85, bar: 'none' }, text: { colour: 'auto', case: 'as_written' } }),
  logo: z.object({
    show: z.boolean().catch(true),
    corner: z.enum(['top_left', 'top_right', 'bottom_left', 'bottom_right', 'auto']).catch('auto'),
  }).catch({ show: true, corner: 'auto' }),
  /** A closing card in the brand's colour with the logo. */
  endCard: z.object({ show: z.boolean().catch(false), seconds: z.number().min(1).max(4).catch(2) }).catch({ show: false, seconds: 2 }),
  pacing: z.object({
    /** The longest reel this style runs to. */
    maxSeconds: z.number().min(10).max(90).catch(60),
  }).catch({ maxSeconds: 60 }),
  /** Recorded from the examples, never drawn (credit is in the caption only). */
  seenOnScreenSourceTag: z.boolean().catch(false),
  /**
   * ENG-1180 (A10) — subtitles of what people SAY, burned in (Instagram ignores subtitle files on
   * Reels). Off unless the brand's examples show the brand adding them. lines = a few words at a
   * time; word_highlight = the same, with the word being spoken lit up in `highlight`.
   */
  subtitles: z.object({
    show: z.boolean().catch(false),
    style: z.enum(['lines', 'word_highlight']).catch('lines'),
    /** box = on a dark box; none = bare text with a dark outline. */
    box: z.enum(['box', 'none']).catch('none'),
    highlight: z.enum(RECIPE_COLOURS).catch('accent'),
    case: z.enum(['as_written', 'upper']).catch('as_written'),
  }).catch({ show: false, style: 'lines', box: 'none', highlight: 'accent', case: 'as_written' }),
})

export const NO_SUBTITLES: ReelStyleRecipe['subtitles'] = { show: false, style: 'lines', box: 'none', highlight: 'accent', case: 'as_written' }
export type ReelStyleRecipe = z.infer<typeof reelStyleRecipeSchema>

/** The three Phase 1 templates, as recipes. */
export const BUILT_IN_RECIPES: Record<ReelTemplateId, ReelStyleRecipe> = {
  headline_top: {
    layout: 'full',
    headline: { show: true, position: 'top', timing: 'whole', seconds: 4, box: { shape: 'square', fill: 'ground', opacity: 0.85, bar: 'none' }, text: { colour: 'auto', case: 'as_written' } },
    logo: { show: true, corner: 'auto' },
    endCard: { show: false, seconds: 2 },
    pacing: { maxSeconds: 60 },
    seenOnScreenSourceTag: false,
    subtitles: NO_SUBTITLES,
  },
  headline_strip: {
    layout: 'boxed',
    headline: { show: true, position: 'bottom', timing: 'whole', seconds: 4, box: { shape: 'square', fill: 'black', opacity: 0.68, bar: 'accent' }, text: { colour: 'auto', case: 'as_written' } },
    logo: { show: true, corner: 'auto' },
    endCard: { show: false, seconds: 2 },
    pacing: { maxSeconds: 60 },
    seenOnScreenSourceTag: false,
    subtitles: NO_SUBTITLES,
  },
  brand_frame: {
    layout: 'framed',
    headline: { show: true, position: 'bottom', timing: 'whole', seconds: 4, box: { shape: 'square', fill: 'accent', opacity: 0.94, bar: 'none' }, text: { colour: 'auto', case: 'as_written' } },
    logo: { show: true, corner: 'auto' },
    endCard: { show: false, seconds: 2 },
    pacing: { maxSeconds: 60 },
    seenOnScreenSourceTag: false,
    subtitles: NO_SUBTITLES,
  },
}

/** `builtin:<template>` or a learned style's uuid. */
export type ReelStyleRef = `builtin:${ReelTemplateId}` | string

export function builtInRef(template: ReelTemplateId): ReelStyleRef {
  return `builtin:${template}`
}

export function builtInTemplateOf(ref: string | null | undefined): ReelTemplateId | null {
  if (!ref?.startsWith('builtin:')) return null
  const template = ref.slice('builtin:'.length)
  return (REEL_TEMPLATES as readonly string[]).includes(template) ? (template as ReelTemplateId) : null
}

/**
 * The layout planner's template that places this recipe's video and headline: the planner keeps the
 * clip's faces and text clear and the safe zone honest; the recipe then paints over its choices. PURE.
 */
export function plannerTemplateFor(recipe: ReelStyleRecipe): ReelTemplateId {
  if (recipe.layout === 'framed') return 'brand_frame'
  if (recipe.layout === 'boxed') return 'headline_strip'
  return recipe.headline.position === 'bottom' ? 'headline_strip' : DEFAULT_REEL_TEMPLATE
}

/** The planner's preferences for this recipe (the safe zone, faces and the clip's text still win). PURE. */
export function plannerPrefsFor(recipe: ReelStyleRecipe): { headline?: 'upper' | 'lower'; logo?: 'top_left' | 'top_right' | 'bottom' } {
  const headline = recipe.headline.position === 'top' ? 'upper' : recipe.headline.position === 'bottom' ? 'lower' : undefined
  const corner = recipe.logo.corner
  const logo = corner === 'top_left' || corner === 'top_right' ? corner : corner === 'bottom_left' || corner === 'bottom_right' ? 'bottom' : undefined
  return { ...(headline ? { headline } : {}), ...(logo ? { logo } : {}) }
}

/** One plain sentence a person can check against their examples. PURE. */
export function describeRecipe(recipe: ReelStyleRecipe): string {
  const where = recipe.layout === 'full' ? 'Full-screen video' : recipe.layout === 'boxed' ? 'The video in a box on your brand colour' : 'The video in a frame of your brand colour'
  const h = recipe.headline
  const headline = !h.show
    ? 'no headline'
    : `${h.text.case === 'upper' ? 'an UPPERCASE' : 'a'} headline in a ${h.box.shape === 'none' ? 'plain' : h.box.shape} ${h.box.fill === 'accent' ? 'accent-colour' : h.box.fill === 'ground' ? 'brand-colour' : h.box.fill} box ${h.position === 'auto' ? 'where the picture is clear' : `at the ${h.position}`}${h.timing === 'first_seconds' ? ` for the first ${h.seconds} seconds` : ''}`
  const logo = recipe.logo.show ? `, the logo ${recipe.logo.corner === 'auto' ? 'in a clear corner' : `${recipe.logo.corner.replace('_', ' ')}`}` : ', no logo'
  const end = recipe.endCard.show ? `, and a ${recipe.endCard.seconds}-second end card` : ''
  const sub = recipe.subtitles.show
    ? ` Subtitles of what people say${recipe.subtitles.style === 'word_highlight' ? ', the spoken word lit up' : ''}${recipe.subtitles.box === 'box' ? ', on a dark box' : ''}.`
    : ''
  return `${where}, ${headline}${logo}${end}.${sub}`
}
