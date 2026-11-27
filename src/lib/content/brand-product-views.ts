/**
 * ENG-2326 / ENG-2241 — several slides of one product brand's deck show the same exact product, each in its own view.
 *
 * A product slide carries the saved photo as CONTENT, so ENG-2241's picture plan took it for a slide with a real photo:
 * never planned, never flagged as a repeat, never redrawn. Staging 25 Nov (variant 6c4593d8, "Tree Runner in Jet
 * Black"): five of five slides came out as one shoe at one angle on one stone, the repeat check said so
 * ("the same black Tree Runner shoe", slides 1–5), and nothing was done. With two or more such slides, each is now
 * planned a view with the deck's other pictures, held to it as the painter's last word, and redrawn in another one
 * when the repeat check still finds it repeats. What the product IS stays with `brandProductPromptRules`.
 *
 * The plan only picks fields; the view is put together here: the whole product or a close-up of one part, its angle,
 * and what tells one slide from another: the surface, what is behind and beside it, the light, how close it is.
 *
 * ENG-2424 (Andre, 27 Nov) — the photo anchors what the product looks like, never where the camera stands. Each slide
 * shows it from the angle, or the part, that best fits its words (front, side, top, back, underside, inside, a detail),
 * imagined consistently with the photo where the photo does not show it; the slides of a deck vary. Small colour or
 * style shifts to suit a scene are fine; it never reads as another product.
 */

/** A slide painting the brand's own product from its saved photo, as the picture plan is told of it. */
export interface ProductViewSlide {
  position: number
  product: string
  /** The parts its photo plainly shows: a hint to the planner, never a limit (ENG-2424). */
  parts?: readonly string[]
  closing?: boolean
  /** ENG-2421 — its words are about something else, set around the whole product: never a close-up. */
  scene?: boolean
  /** ENG-2421 — the part its words are about that its photo does not show: the whole product, framed toward it. */
  focus?: string
}

/** Added to the picture plan's rules on a deck with product slides; a deck without them is asked exactly as before. */
export const PRODUCT_VIEW_PLAN_RULES = `PRODUCT SLIDES: the slides listed under PRODUCT SLIDES picture the brand's own product, named there, on purpose: the rules above against one main thing on two slides do not apply BETWEEN them, and they get no "subject". Every other slide still shows something else: never that product.
Its photo says what the product looks like, never where the camera stands. For each, choose:
- "angle": the view of the product that best fits its words, in 1 to 4 words: "front", "side", "three-quarter", "top", "back", "underside", "inside", or a detail's own angle. Its words decide it (a slide about grip shows the sole, one about cleaning the inside shows the inside); vary it across these slides.
- "part": the part or feature its words are about ("sole", "lid", "lining", "heel tab"), 1 to 3 words, for a close-up of it, whether or not its photo shows it; "" for the whole product. "" on slide 1 and on a slide marked "closing", "scene" or "toward" (that one shows the whole product, turned toward the part named there).
- "surface": what it stands on, in 1 to 3 words. "behind": what is behind it, 1 to 6 words. "light": 2 to 4 words. No two of these slides share a surface or a background: another kind of place each time, plain and real, that fits the words and claims nothing they do not say. Never a person or a hand, never writing, never a second product.
- "beside": the natural raw material or ingredient its own words name (leaves, cane, fruit, ice, wool), in 1 to 4 words; "" for anything else. Never a part, layer or accessory of the product, and never a made thing (a ring, a sheet of metal, a strap, a bottle).
- "distance": "close", "medium" or "far". Vary it.
- "main": the product's plainest name, or the part's.
Example row: {"position":3,"angle":"three-quarter","part":"","surface":"slate ledge","behind":"pine trees out of focus","light":"low morning sun","beside":"","distance":"far","main":"bottle"}`

/** What the plan picks for one product slide, as its reply gives it. */
export interface ProductViewChoice {
  /** ENG-2424 — how the product is seen: front, side, three-quarter, top, back, underside, inside, a detail. */
  angle?: string | null
  part?: string | null
  surface?: string | null
  behind?: string | null
  light?: string | null
  beside?: string | null
  distance?: string | null
}

const tidy = (value: string | null | undefined, max: number) => (value ?? '').replace(/["“”]/g, '').replace(/\s+/g, ' ').trim().slice(0, max).replace(/[.;,\s]+$/, '')
const partKey = (value: string) => (value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ')

/** A part no photo of a product's outside shows. */
const UNSEEN_PART = /\b(?:insides?|interiors?|inner|linings?|insoles?|footbeds?|undersides?|underneath|bottoms?|outsoles?|treads?|backs?|rear|reverse|contents?|threads?|seals?|gaskets?)\b/i

/** ENG-2421 — a part that comes in several kinds or is swapped (a lid, a cap, a strap): its photo's one is the product's. */
const SWAPPED_PART = /\b(?:lids?|caps?|tops?|closures?|straws?|spouts?|stoppers?|straps?|sleeves?|loops?|handles?)\b/i

/** A planner's way of saying "no part": the whole product. */
const NO_PART = /^(?:none|no part|n a|na|null|nil|all|whole|whole product|the whole product|entire product|full product|product|the product|item|it)$/

/** The parts a photo was seen to show, without any it could not. PURE. */
export function shownParts(parts: readonly string[] | null | undefined): string[] {
  return [...new Set((parts ?? []).map((part) => tidy(part, 40).toLowerCase()).filter((part) => part && !UNSEEN_PART.test(part)))].slice(0, 10)
}

/** One planned view: the painter's words, the part when it is a close-up, and the surface it is told apart by. */
export interface ProductView {
  subject: string
  part?: string
  surface: string
}

/**
 * A product slide's view from what the plan picked: the whole product, or a close-up of the part its words are about,
 * from the angle that fits them (ENG-2424: any side, the photo's own or not). A part already shown up close on another
 * slide, or on the cover or closing slide, is the whole product; no surface is no view. PURE.
 */
export function productViewFrom(choice: ProductViewChoice, slide: Pick<ProductViewSlide, 'parts' | 'closing' | 'scene' | 'position' | 'product' | 'focus'>, usedParts: ReadonlySet<string> = new Set()): ProductView | null {
  const surface = tidy(choice.surface, 40)
  const behind = tidy(choice.behind, 60)
  const light = tidy(choice.light, 40)
  const beside = tidy(choice.beside, 50)
  const angle = tidy(choice.angle?.replace(/,/g, ' '), 40)
  if (!surface) return null
  const wanted = partKey(choice.part ?? '')
  const asked = wanted && !NO_PART.test(wanted) && wanted !== partKey(slide.product) && slide.position !== 1 && !slide.closing && !slide.scene && !usedParts.has(wanted)
  const shown = asked ? (slide.parts ?? []).find((entry) => partKey(entry) === wanted) : undefined
  // ENG-2421 (Andre, 27 Nov) — a lid, cap or strap its photo is known not to show is never drawn on its own (it would be
  // a made-up part): the whole product, turned toward it. Any other part, shown or not, may be a close-up (ENG-2424).
  // Unknown parts (the parts look failed): a close-up as before.
  const part = slide.focus ? undefined : shown ?? (asked && (!slide.parts?.length || !SWAPPED_PART.test(wanted)) ? tidy(choice.part?.replace(/,/g, ' '), 40).toLowerCase() : undefined)
  const toward = slide.focus ? tidy(slide.focus, 40) : asked && !part ? tidy(choice.part?.replace(/,/g, ' '), 40).toLowerCase() : undefined
  return {
    subject: composeView({ part, toward, angle, surface, behind, light, beside, distance: choice.distance }),
    ...(part ? { part: partKey(part) } : {}),
    surface,
  }
}

function composeView(view: { part?: string; toward?: string; angle?: string; surface: string; behind?: string; light?: string; beside?: string; distance?: string | null }): string {
  const product = view.part
    ? `a close-up of its ${view.part}`
    : view.toward ? `the whole product, all of it in the picture, framed toward its ${view.toward}`
    : view.distance === 'far' ? 'the whole product, small, with clear space around it' : view.distance === 'close' ? 'the whole product, large, nearly filling the picture' : 'the whole product, all of it in the picture'
  return [
    `${product}, ${view.angle ? `angle: ${view.angle}` : 'from the angle that best fits the slide'}, on ${view.surface}`,
    ...(view.behind ? [`${view.behind} behind it`] : []),
    ...(view.beside ? [`${view.beside} beside it`] : []),
    ...(view.light ? [`light: ${view.light}`] : []),
  ].join(', ')
}

/** Settings for a product slide the plan gave none (it failed, or the slide is redone alone): more than a deck has slides, twice. */
const PLAIN_SETTINGS: ReadonlyArray<readonly [surface: string, behind: string, light: string]> = [
  ['a pale stone slab', 'a plain light wall', 'soft daylight'],
  ['a dark slate top', 'a plain charcoal wall', 'one warm side light'],
  ['a light oak table', 'a blurred bright room', 'window light'],
  ['a concrete step', 'a plain grey wall', 'hard midday sun'],
  ['a white plinth', 'a plain coloured wall', 'even studio light'],
  ['a patch of dry sand', 'a clear pale sky', 'low golden light'],
  ['a linen cloth', 'a plain warm wall', 'soft morning light'],
  ['a mossy rock', 'blurred green leaves', 'shaded daylight'],
  ['a terracotta tile', 'a sunlit plaster wall', 'late afternoon light'],
  ['a brushed steel counter', 'a blurred dark room', 'cool light'],
  ['a wooden crate', 'a plain brick wall', 'overcast light'],
  ['a sheet of coloured paper', 'the same paper curving up', 'crisp studio light'],
  ['a marble top', 'a plain pale green wall', 'soft side light'],
  ['a gravel path', 'a blurred hedge', 'bright daylight'],
  ['a painted window sill', 'a blurred garden', 'backlight'],
  ['a dark walnut shelf', 'a plain cream wall', 'one warm lamp'],
  ['a wet black stone', 'a plain dark wall', 'cool side light'],
  ['a woven mat', 'a plain white wall', 'dappled sun'],
  ['a low grass lawn', 'a blurred line of trees', 'early evening light'],
  ['a cork block', 'a plain blue wall', 'even daylight'],
]
const DISTANCES = ['medium', 'far', 'close'] as const
/** ENG-2424 — a plain setting's angle, by the slide's place in the deck: the slides vary, and none hides a front label. */
const ANGLES = ['three-quarter front', 'side', 'front'] as const

/** The whole product in a plain setting, by its place in the deck, never one of `taken`. PURE. */
export function fallbackProductView(place: number, taken: readonly (string | undefined)[] = []): string {
  const at = (turn: number) => {
    const [surface, behind, light] = PLAIN_SETTINGS[(place + turn * 10) % PLAIN_SETTINGS.length]
    return composeView({ surface, behind, light, angle: ANGLES[(place + turn) % ANGLES.length], distance: DISTANCES[place % DISTANCES.length] })
  }
  // Its own setting, then the one ten on (no other slide's of a deck of ten), then any other: never a surface taken.
  const order = [at(0), at(1), ...PLAIN_SETTINGS.map(([surface, behind, light]) => composeView({ surface, behind, light, distance: 'medium' }))]
  const used = taken.filter((view): view is string => typeof view === 'string')
  return order.find((view) => !used.some((other) => other === view || `${other},`.includes(` on ${view.match(/ on ([^,]+),/)?.[1]},`))) ?? order[0]
}

/** ENG-2424 — a view stored before any angle was allowed, in today's words: never held to the photo's own side again. PURE. */
export function currentProductView(view: string): string {
  return view.replace(/, as its photo shows it/g, '').replace(/from the same side as its photo/g, 'from the angle that best fits the slide')
}

/**
 * The last word on a product slide's picture: its own view. It comes after the product's own last word, which says
 * which product it is; `repeated` is what must not come back: the pictures of the other slides on a redraw of a view
 * that repeated, or the one an editor asked to be rid of.
 */
export function productViewClosingNote(view: string, others: readonly string[], repeated: readonly string[] = []): string {
  // Another view's setting is what this picture must not share: how its product is seen is the same on all of them.
  const list = (values: readonly string[]) => [...new Set(values.map((value) => tidy(value.replace(/^.*?, (?:angle: [^,]*|from the angle that best fits the slide|from the same side as its photo), /, ''), 120)).filter(Boolean))].slice(0, 9).join('; ')
  const elsewhere = list(others)
  const seen = list(repeated)
  return [
    `THIS SLIDE'S OWN VIEW OF THE PRODUCT: ${tidy(view, 320)}.`,
    'The deck shows this same product on several slides; each picture has its own angle, surface, background, light, distance and crop. CONTENT is the anchor for what the product looks like (shape, proportions, materials, colours, every mark on it), never for where the camera stands: show it from THIS view\'s angle, and draw any side or part CONTENT does not show (the back, the sole, the inside) consistently with it. A small shift in colour or finish to suit this light is fine; it always reads as the same product, never another. Its background is never CONTENT\'s.',
    'The DECK ANCHOR gives type, palette and margins only: never its words, and never its picture (its surface, backdrop, plants, props, shadows or light). This view\'s own setting and light fill the whole background, edge to edge, behind the words too, calm enough there to read them, in the deck\'s palette.',
    ...(elsewhere ? [`The other slides show: ${elsewhere}. This picture has none of those settings.`] : []),
    ...(seen ? [`Never again, or close to it: ${seen}.`] : []),
    'A close-up fills the frame with that part of this same product, the rest out of frame: never the whole product made small. Where the view shows the whole product, all of it is in the picture. Nobody in it, no invented writing. The only words on this slide are its VISIBLE COPY, set as STYLE sets them.',
  ].join(' ')
}

/** The repeat check's rule for slides that show one product on purpose: the VIEW is what must differ. */
export function productRepeatRule(positions: readonly number[]): string {
  return `
Slides ${positions.join(', ')} show ONE PRODUCT ON PURPOSE (the brand's own), each from the angle its words need: between two of
them neither the same product nor the same angle is a repeat by itself, and "shows" says how much of it is in view (the
whole, or which part), what it stands on and what is behind it. Two of them repeat when what it stands on AND what is
behind it look the same on both, also when one is a tighter or wider crop of the other; or when the same part fills
both. Clearly different surfaces, or clearly different backgrounds, are different pictures, and so is a close-up that
shows one part only beside the whole product. A shared leaf, prop, shadow or light is no repeat by itself.
Where one of these slides needs a new subject, it is the same product in another setting, never another thing; and its
picture always fits its words.`
}

/** The same rule for the tie-break of two looks that disagreed. */
export function productTieBreakRule(positions: readonly number[]): string {
  return `
Slides ${positions.join(', ')} show one product on purpose, each from the angle its words need: between two of them "same" is true only when what it stands on and what is behind it look the same on both (a tighter or wider crop of one picture is the same), or the same part fills both. A clearly different surface or background, or one part only beside the whole product, is false.`
}
