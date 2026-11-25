/**
 * ENG-976 + ENG-453 — change some slides of a painted carousel from chat: ADD slides to the deck, or
 * REDO named slides. Either way the result is a NEW render of the SAME piece: every other slide keeps
 * the source render's image exactly as it was, and only the added or redone slides are painted, in
 * the deck's look (its style set, its cover as the deck anchor, its type scale).
 *
 * This module is the pure half: the deck with slides added, the slide mapping, the copy checks that
 * need no model. It imports nothing: the workflow-safe tool registry reads its constants.
 */

export const CAROUSEL_SLIDE_CHANGE_ACTIONS = ['add', 'redo'] as const
export type CarouselSlideChangeAction = (typeof CAROUSEL_SLIDE_CHANGE_ACTIONS)[number]

/** At most this many slides are added, or redone, in one call. */
export const MAX_CHANGED_SLIDES = 3
/** A deck never grows past this (the pipeline's own ceiling). */
export const MAX_DECK_SLIDES = 20

export interface AddedSlideCopy {
  headline: string
  body: string
}

type Copy = Record<string, unknown>

/** ENG-975 — the deck is the operator's copy word for word (as `isExactCopyDeck` reads it). */
function isExactCopyDeck(copy: Copy): boolean {
  const meaning = copy.copy_meaning
  return Boolean(meaning && typeof meaning === 'object' && (meaning as Record<string, unknown>).version === 1
    && (meaning as Record<string, unknown>).exactCopy === true)
}
type Slide = Record<string, unknown> & { position?: unknown; content?: Record<string, unknown>; copy_policy?: Record<string, unknown> }

function slidesOf(copy: Copy): Slide[] {
  return Array.isArray(copy.slides) ? (copy.slides as Slide[]) : []
}

function roleOf(slide: Slide | undefined): unknown {
  return slide?.copy_policy && typeof slide.copy_policy === 'object' ? slide.copy_policy.archetype_role : undefined
}

/**
 * Does the deck close on a call to action — the brand end card, or a closing call-to-action slide?
 * Read as the renderer reads it (`readCarouselCopyMeaning`): the last slide's saved role, else the
 * stored end-card flag.
 */
export function deckClosesOnCallToAction(copy: Copy): boolean {
  const slides = slidesOf(copy)
  if (slides.length < 2) return false
  const meaning = copy.copy_meaning && typeof copy.copy_meaning === 'object' ? copy.copy_meaning as Record<string, unknown> : {}
  // ENG-2330 — a product brand's deck that ends on a story slide, whatever layout its style closes on.
  if (meaning.closing === 'story') return false
  return meaning.endCard === true || (roleOf(slides.at(-1)) === 'close_cta' && slides.length >= 3)
}

/**
 * Where added slides go when the operator named no place ("at the end"): after the last STORY slide —
 * so a deck that closes on its brand end card or a call to action still closes on it — else last.
 */
export function defaultInsertAfter(copy: Copy): number {
  const total = slidesOf(copy).length
  return deckClosesOnCallToAction(copy) ? total - 1 : total
}

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth',
  'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth']

/**
 * Staging proof (2 Oct) — "add one slide at the end" came back as slide 2: the model sent
 * `insert_after: 1` for a place the operator never named. A place is taken only when the operator's
 * own words name it: slide N or N+1 ("after slide 3", "make it slide 4", "before the fourth slide").
 * Otherwise the slides go "at the end" (`defaultInsertAfter`). Deterministic: the model is not asked.
 */
export function operatorNamedPlace(operatorWords: string | undefined, insertAfter: number): boolean {
  const text = (operatorWords ?? '').toLowerCase()
  /** "slide 3", "slide #3", "3", "the third slide" — a reference to slide `n`. */
  const slide = (n: number) => {
    const ordinal = ORDINALS[n - 1]
    return `(?:(?:slide\\s*(?:no\\.?|number|#)?\\s*)?${n}\\b${ordinal ? `|${ordinal}\\s+(?:slide|one|card)\\b` : ''})`
  }
  const the = '(?:the\\s+)?(?:new\\s+)?'
  return [
    // after slide N
    new RegExp(`\\b(?:after|following)\\s+${the}${slide(insertAfter)}`),
    // before slide N+1
    new RegExp(`\\bbefore\\s+${the}${slide(insertAfter + 1)}`),
    // as / make it / becomes slide N+1
    new RegExp(`\\b(?:as|be|becomes?|make\\s+it|making\\s+it)\\s+${the}${slide(insertAfter + 1)}`),
  ].some((pattern) => pattern.test(text))
}

/**
 * Per slide of the deck with `count` slides added after slide `insertAfter` (index = position − 1):
 * the source slide it keeps, or null for an added slide (painted now).
 */
export function insertionKeptFrom(total: number, insertAfter: number, count: number): Array<number | null> {
  return [
    ...Array.from({ length: insertAfter }, (_, index) => index + 1),
    ...Array.from({ length: count }, () => null),
    ...Array.from({ length: total - insertAfter }, (_, index) => insertAfter + index + 1),
  ]
}

/** The added slides' positions in the new deck. */
export function addedPositions(insertAfter: number, count: number): number[] {
  return Array.from({ length: count }, (_, index) => insertAfter + index + 1)
}

/** The story slide whose writing contract an added slide copies: the nearest one before it, else after. */
function siblingStorySlide(slides: Slide[], insertAfter: number): Slide | undefined {
  const isStory = (slide: Slide, index: number) => index > 0 && roleOf(slide) !== 'close_cta'
  for (let index = insertAfter - 1; index >= 0; index -= 1) if (isStory(slides[index], index)) return slides[index]
  return slides.find(isStory) ?? slides[insertAfter - 1] ?? slides[0]
}

/** What the writer recorded about ITS slide, which says nothing about one added in chat. */
const WRITER_ONLY_POLICY_KEYS = [
  'status', 'reason_codes', 'narrative_job', 'rewrite_attempts', 'attempted_reasons', 'operator_claim_unsupported',
  'meaning_notes', 'dropped_figures', 'cover_scope', 'repeats', 'headline_fallback', 'headline_fallbacks', 'operator_fields',
]

function addedSlidePolicy(sibling: Slide | undefined, exact: boolean): Record<string, unknown> {
  const policy: Record<string, unknown> = { ...(sibling?.copy_policy ?? {}) }
  for (const key of WRITER_ONLY_POLICY_KEYS) delete policy[key]
  // An added slide is a story slide, whatever its neighbour closes on.
  if (policy.archetype_role === 'close_cta') delete policy.archetype_role
  return {
    ...policy,
    status: 'pass',
    reason_codes: [],
    // ENG-975 — on an exact-copy deck the words are the operator's, word for word.
    ...(exact ? { operator_fields: ['headline', 'body'] } : {}),
    added_in_chat: true,
  }
}

/**
 * The piece's copy with `slides` added after slide `insertAfter`, every slide renumbered. Every other
 * field of the copy is kept as it is; `copy_meaning.totalSlides` follows the new count.
 */
export function copyWithAddedSlides(copy: Copy, params: { insertAfter: number; slides: readonly AddedSlideCopy[] }): Copy {
  const slides = slidesOf(copy)
  const exact = isExactCopyDeck(copy)
  const sibling = siblingStorySlide(slides, params.insertAfter)
  const added: Slide[] = params.slides.map((slide) => {
    const content = { headline: slide.headline, body: slide.body, eyebrow: '', highlight_phrase: '' }
    return { position: 0, content, source_content: { ...content }, copy_policy: addedSlidePolicy(sibling, exact) }
  })
  const next = [...slides.slice(0, params.insertAfter), ...added, ...slides.slice(params.insertAfter)]
    .map((slide, index) => ({ ...slide, position: index + 1 }))
  const meaning = copy.copy_meaning && typeof copy.copy_meaning === 'object' && !Array.isArray(copy.copy_meaning)
    ? { copy_meaning: { ...(copy.copy_meaning as Record<string, unknown>), totalSlides: next.length } }
    : {}
  return { ...copy, slides: next, ...meaning }
}

const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length
const normalised = (text: string) => text
  .replace(/[‘’]/g, "'")
  .replace(/[“”]/g, '"')
  .replace(/\s+/g, ' ')
  .trim()
  .toLowerCase()

function maxWords(policy: unknown, field: 'headline' | 'body'): number | undefined {
  const slot = policy && typeof policy === 'object' ? (policy as Record<string, unknown>)[field] : undefined
  const max = slot && typeof slot === 'object' ? (slot as { max_words?: unknown }).max_words : undefined
  return typeof max === 'number' && max > 0 ? max : undefined
}

/**
 * The copy checks an added slide must pass before anything is painted; each problem says what to
 * change, in words the assistant can act on. Deterministic: no model is asked whether it complied.
 *  - every slide has words;
 *  - ENG-975 — on an exact-copy deck, each field is the operator's own words, verbatim
 *    (`operatorWords` holds them): never shortened, never one the assistant wrote;
 *  - otherwise each field fits the word count the deck's own slides were written to.
 */
export function addedSlideProblems(copy: Copy, params: { insertAfter: number; slides: readonly AddedSlideCopy[]; operatorWords?: string }): string[] {
  const problems: string[] = []
  const exact = isExactCopyDeck(copy)
  const sibling = siblingStorySlide(slidesOf(copy), params.insertAfter)
  const said = normalised(params.operatorWords ?? '')
  const meaning = copy.copy_meaning && typeof copy.copy_meaning === 'object' ? copy.copy_meaning as Record<string, unknown> : {}
  const painted = meaning.painted === true
  params.slides.forEach((slide, index) => {
    const name = params.slides.length === 1 ? 'The new slide' : `New slide ${index + 1}`
    if (!slide.headline.trim() && !slide.body.trim()) {
      problems.push(`${name} has no words. Pass its headline and body.`)
      return
    }
    if (exact) {
      for (const field of ['headline', 'body'] as const) {
        const text = normalised(slide[field])
        if (text && !said.includes(text)) {
          problems.push(`This deck is the operator's copy word for word, so ${name.toLowerCase()}'s ${field} must be their own words, exactly as they wrote them: pass their message in operator_words, and copy the ${field} from it unchanged.`)
        }
      }
      return
    }
    for (const field of ['headline', 'body'] as const) {
      // Staging proof (2 Oct) — on a painted deck the operator's own words are set smaller, never cut
      // or sent back (the deck pass's rule for a verbatim passage of their copy).
      if (painted && normalised(slide[field]) && said.includes(normalised(slide[field]))) continue
      const cap = maxWords(sibling?.copy_policy, field)
      const count = words(slide[field])
      if (cap && count > cap) problems.push(`${name}'s ${field} is ${count} words; this deck's slides hold at most ${cap}. Shorten it and call again.`)
    }
  })
  return problems
}

/** ENG-1500 — the new words for ONE redone slide: only the fields given change. */
export interface RewrittenSlideCopy {
  headline?: string
  body?: string
}

/**
 * ENG-1500 — the piece's copy with slide `position`'s words replaced (only the fields given), in both
 * its painted and its source text. Its place, its writing contract and every other slide are kept.
 */
export function copyWithRewrittenSlide(copy: Copy, params: { position: number; words: RewrittenSlideCopy }): Copy {
  const all = slidesOf(copy)
  // ENG-1581 — a slide with no phrase of its own, in a deck whose story slides split their headlines
  // (another story slide has one), takes the length of the first such phrase. Never the cover's or the
  // end card's (the end card always carries the handle): that would add an accent the deck has not.
  const endCard = deckClosesOnCallToAction(copy) ? all.length - 1 : -1
  const isStory = (slide: Slide, index: number) => index > 0 && index !== endCard && roleOf(slide) !== 'close_cta'
  const deckPhrase = all
    .map((slide, index) => (index + 1 === params.position || !isStory(slide, index) ? '' : slide.content?.highlight_phrase))
    .find((phrase): phrase is string => typeof phrase === 'string' && phrase.trim().length > 0)
  const slides = all.map((slide, index) => {
    if (index + 1 !== params.position) return slide
    const changed: Record<string, string> = {}
    if (params.words.headline !== undefined) {
      changed.headline = params.words.headline
      // Staging, 21 Oct — the old headline's highlighted phrase stayed ("regained control"), and the
      // painter set it under the new headline. It follows the new headline instead.
      // ENG-1581 — and it is always written, '' included: with none stored the painter filled the second
      // banner from the body ("CNY6,000 PER TONNE."), so the phrase comes only from the new headline.
      const highlight = slide.content?.highlight_phrase
      changed.highlight_phrase = typeof highlight === 'string' && highlight.trim()
        ? followingHighlight(highlight, params.words.headline)
        : deckPhrase && isStory(slide, index) ? lastWords(params.words.headline, words(deckPhrase)) : ''
      // An older slide's `accent_text` stands in for a missing phrase (render-html-carousel), so it follows too.
      if (typeof slide.content?.accent_text === 'string') changed.accent_text = changed.highlight_phrase
    }
    if (params.words.body !== undefined) changed.body = params.words.body
    const source = slide.source_content && typeof slide.source_content === 'object' ? slide.source_content as Record<string, unknown> : null
    return { ...slide, content: { ...(slide.content ?? {}), ...changed }, ...(source ? { source_content: { ...source, ...changed } } : {}) }
  })
  return { ...copy, slides }
}

/**
 * ENG-1500 — the highlighted phrase for a slide's new headline: the old one when the new headline still
 * has it, else the new headline's last words (as many as the old phrase had, never the whole headline).
 */
export function followingHighlight(previous: string, headline: string): string {
  if (normalised(headline).includes(normalised(previous))) return previous
  return lastWords(headline, words(previous))
}

/** The headline's last `count` words, never the whole headline ('' for a one-word headline). */
function lastWords(headline: string, count: number): string {
  const headlineWords = headline.trim().split(/\s+/).filter(Boolean)
  const kept = Math.min(count, headlineWords.length - 1)
  return kept > 0 ? headlineWords.slice(-kept).join(' ') : ''
}

/**
 * ENG-1500 — why the new words for a redone slide cannot be painted, or none: a field left empty that
 * the operator did not ask to clear, words longer than this slide holds, or (an exact-copy deck) words
 * that are not the operator's own.
 */
export function rewrittenSlideProblems(copy: Copy, params: { position: number; words: RewrittenSlideCopy; operatorWords?: string }): string[] {
  const problems: string[] = []
  const slide = slidesOf(copy)[params.position - 1]
  const fields = (['headline', 'body'] as const).filter((field) => params.words[field] !== undefined)
  if (fields.length === 0 || fields.every((field) => !String(params.words[field]).trim())) {
    return ['Pass the slide\'s new words (new_copy: its headline, its body, or both).']
  }
  const said = normalised(params.operatorWords ?? '')
  const meaning = copy.copy_meaning && typeof copy.copy_meaning === 'object' ? copy.copy_meaning as Record<string, unknown> : {}
  const exact = isExactCopyDeck(copy)
  for (const field of fields) {
    const text = normalised(String(params.words[field]))
    if (!text) continue
    if (exact) {
      if (!said.includes(text)) problems.push(`This deck is the operator's copy word for word, so the slide's new ${field} must be their own words, exactly as they wrote them: pass their message in operator_words, and copy the ${field} from it unchanged.`)
      continue
    }
    // On a painted deck the operator's own words are set smaller, never cut or sent back.
    if (meaning.painted === true && said.includes(text)) continue
    const cap = maxWords(slide?.copy_policy, field)
    const count = words(String(params.words[field]))
    if (cap && count > cap) problems.push(`The slide's new ${field} is ${count} words; this slide holds at most ${cap}. Shorten it and call again.`)
  }
  return problems
}

/** ENG-2040 — a carousel keeps at least this many slides (Instagram's carousel minimum). */
export const MIN_DECK_SLIDES = 2

/**
 * ENG-2040 (Andre, 11 Nov) — why these slides cannot be removed, or null: the cover stays, and at least
 * {@link MIN_DECK_SLIDES} slides are left. PURE.
 */
export function slideRemovalProblem(total: number, positions: readonly number[]): string | null {
  const unique = Array.from(new Set(positions))
  if (unique.length === 0) return 'Choose a slide to remove.'
  if (unique.some((position) => !Number.isInteger(position) || position < 1 || position > total)) return `This carousel has ${total} slides.`
  if (unique.includes(1)) return 'The cover (slide 1) cannot be removed. Change its words or picture instead.'
  if (total - unique.length < MIN_DECK_SLIDES) return `A carousel keeps at least ${MIN_DECK_SLIDES} slides, so ${unique.length === 1 ? 'that slide' : 'all of those slides'} cannot be removed.`
  return null
}

/**
 * ENG-2040 — the piece's copy without the slides at `positions`, every slide renumbered;
 * `copy_meaning.totalSlides` follows the new count. Every other field is kept. PURE.
 */
export function copyWithoutSlides(copy: Copy, positions: readonly number[]): Copy {
  const removed = new Set(positions)
  const next = slidesOf(copy)
    .filter((_, index) => !removed.has(index + 1))
    .map((slide, index) => ({ ...slide, position: index + 1 }))
  const meaning = copy.copy_meaning && typeof copy.copy_meaning === 'object' && !Array.isArray(copy.copy_meaning)
    ? { copy_meaning: { ...(copy.copy_meaning as Record<string, unknown>), totalSlides: next.length } }
    : {}
  return { ...copy, slides: next, ...meaning }
}

/** ENG-2040 — per slide of the deck left after removing `positions`: the old position it keeps. PURE. */
export function removalKeptFrom(total: number, positions: readonly number[]): number[] {
  const removed = new Set(positions)
  return Array.from({ length: total }, (_, index) => index + 1).filter((position) => !removed.has(position))
}

/** ENG-2040 — a fix's slide number in the deck before removal, read in the deck after it (null: removed). PURE. */
export function positionAfterRemoval(position: number, removed: readonly number[]): number | null {
  if (removed.includes(position)) return null
  return position - removed.filter((gone) => gone < position).length
}
