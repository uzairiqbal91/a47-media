/**
 * ENG-2326 / ENG-2241 — several slides of one product brand's deck show the same exact product, each in its own view.
 *
 * A product slide carries the saved photo as CONTENT, so ENG-2241's picture plan took it for a slide with a real photo:
 * never planned, never flagged as a repeat, never redrawn. Staging 25 Nov (variant 6c4593d8, "Tree Runner in Jet
 * Black"): five of five slides came out as one shoe at one angle on one stone, the repeat check said so
 * ("the same black Tree Runner shoe", slides 1–5), and nothing was done. With two or more such slides, each is now
 * planned a view with the deck's other pictures, held to it as the painter's last word, and redrawn in another one
 * when the repeat check still finds it repeats. What the product IS stays with `brandProductPromptRules`.
 */

/** A slide painting the brand's own product from its saved photo, as the picture plan is told of it. */
export interface ProductViewSlide {
  position: number
  product: string
  closing?: boolean
}

/** Added to the picture plan's rules on a deck with product slides; a deck without them is asked exactly as before. */
export const PRODUCT_VIEW_PLAN_RULES = `PRODUCT SLIDES: the slides listed under PRODUCT SLIDES picture the brand's own product, named there, on purpose: the rules above against one main thing on two slides do not apply BETWEEN them, and they never get an empty subject. Each one's subject is its own VIEW of that exact product. Every other slide still shows something else: never that product.
- Slide 1: a hero shot of the whole product, from the side that shows it best. A closing slide ("closing"): a hero shot of the whole product seen from above, looking down on it at an angle, turned diagonally in the picture, on another kind of surface.
- A slide whose words name one part, material or feature of the product: a close-up of exactly that part on the product, filling the picture, the rest out of frame; or that part beside the raw material its words name (a knit upper among fresh eucalyptus leaves).
- A slide whose words are about the product as a whole, or its use: all of it in view, where it is used, carried or kept, with nobody in it.
- The product or that part of it is in every one of these pictures: never the material alone, never another product, another colour or version of it, two of it, a cut-away or an exploded view. Only the sides a photo of it would show: never its underside or back, and never straight down into it.
- No two views share a setting (the surface and what is behind it), a camera angle or a part: vary them all, and the distance (very close, medium, far with space around it). A close-up has its own too: what shows, out of focus, behind and beside it. A setting is plain and real, and claims nothing the words do not say.
For these slides "subject" is 8 to 24 words: how much of the product, the angle and distance, the setting. "main" is the part's plainest name for a close-up, and the product's plainest name for the whole of it. Add "whole": true when all of the product is in view, else false, and "setting": the setting in 1 to 4 words, its own for every view.`

/** What one planned view is told apart by. */
export interface PlannedProductView {
  subject: string
  main: string
  whole?: boolean
  setting?: string
}

/** Two views of one product are the same picture: the same words, one setting, or one part close up. PURE. */
export function sameProductView(a: PlannedProductView, b: PlannedProductView, sameThing: (a: string | undefined, b: string | undefined) => boolean): boolean {
  return a.subject.toLowerCase() === b.subject.toLowerCase()
    || sameThing(a.setting, b.setting)
    || (a.whole === false && b.whole === false && sameThing(a.main, b.main))
}

const OPENING_VIEW = 'the whole product, large, from the side that shows it best, on a plain surface'
const CLOSING_VIEW = 'the whole product alone, seen from above looking down on it at an angle, turned diagonally in the picture, on a plain surface unlike the cover\'s'
const MIDDLE_VIEWS = [
  'a close-up that fills the picture with the part or material of the product this slide\'s words name, or else its most telling detail, the rest of it out of frame',
  'the whole product small in a wide, quiet view of the place it is used, nobody in it',
  'the product large and cropped by the picture\'s edge, seen from the front corner, on a plain ground lighter or darker than the cover\'s',
  'the part of the product this slide\'s words name, seen close from the side, beside the raw material or everyday thing they name',
]

/** A view for a product slide the plan gave none (it failed, or the slide is redone alone): by its place in the deck. PURE. */
export function fallbackProductView(place: number, options: { closing?: boolean; attempt?: number } = {}): string {
  const attempt = options.attempt ?? 0
  if (attempt === 0 && place === 0) return OPENING_VIEW
  if (attempt === 0 && options.closing) return CLOSING_VIEW
  return MIDDLE_VIEWS[(Math.max(0, place - 1) + attempt) % MIDDLE_VIEWS.length]
}

const said = (value: string, max: number) => value.replace(/["“”]/g, '').replace(/\s+/g, ' ').trim().slice(0, max).replace(/[.;,\s]+$/, '')

/**
 * The last word on a product slide's picture: its own view. It comes after the product's own last word, which says
 * which product it is; `repeated` is what other slides were seen to show, on a redraw of a view that repeated.
 */
export function productViewClosingNote(view: string, others: readonly string[], repeated: readonly string[] = []): string {
  const list = (values: readonly string[]) => [...new Set(values.map((value) => said(value, 110)).filter(Boolean))].slice(0, 9).join('; ')
  const elsewhere = list(others)
  const seen = list(repeated)
  return [
    `THIS SLIDE'S OWN VIEW OF THE PRODUCT: ${said(view, 240)}.`,
    'The deck shows this same product on several slides, and each picture has its own setting, background, light, camera angle, distance and crop. CONTENT says only what the product IS (shape, proportions, colours, materials, every mark on it): its camera angle, crop and background are never this picture\'s unless this view asks for them. Move the camera as this view says, the product turned with it: a three-quarter view is never CONTENT\'s flat side view.',
    'The DECK ANCHOR gives type, palette and margins only: never its words, and never its picture (its surface, backdrop, plants, props, shadows, light, or the product\'s angle, size or place in it). This view\'s own setting and light fill the whole background, edge to edge, behind the words too, calm enough there to read them, in the deck\'s palette.',
    ...(elsewhere ? [`The other slides show: ${elsewhere}. This picture is none of those.`] : []),
    ...(seen ? [`This slide's first picture looked like another slide's. The slides now show: ${seen}. Paint none of those settings or angles again.`] : []),
    'A close-up is filled by that part of this exact product, its material and colour as CONTENT shows them, the rest out of frame: never the whole product made small. Where the view shows the whole product, all of it is in the picture. A side CONTENT does not show stays out of view. Nobody in it, no invented writing. The only words on this slide are its VISIBLE COPY, set as STYLE sets them.',
  ].join(' ')
}

/** The repeat check's rule for slides that show one product on purpose: the VIEW is what must differ. */
export function productRepeatRule(positions: readonly number[]): string {
  return `
Slides ${positions.join(', ')} show ONE PRODUCT ON PURPOSE (the brand's own): between two of them the same product is no
repeat, and "shows" says how much of it is in view (the whole, or which part), the surface it stands on and the camera
angle. Two that show the whole product repeat only when the surface AND the backdrop AND the camera angle are all the
same: one of the three clearly different is another picture (a shared leaf, prop, shadow, wall or light is not enough).
Two close-ups repeat only when the same part fills both. A close-up never repeats the whole product.
Where one of these slides needs a new subject, it is another VIEW of that same product (which part or the whole, angle,
surface), never another thing; and its picture always fits its words.`
}

/** The same rule for the tie-break of two looks that disagreed. */
export function productTieBreakRule(positions: readonly number[]): string {
  return `
Slides ${positions.join(', ')} show one product on purpose: between two of them "same" is true only when the VIEW is: the whole product on the same surface, against the same backdrop AND at the same camera angle, or the same part filling both. One of those clearly different is false.`
}
