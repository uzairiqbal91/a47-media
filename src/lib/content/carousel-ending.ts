import type { BrandEndCardSetting } from '@/lib/brand/end-card-setting'
import type { CarouselEnding } from '@/lib/brand/carousel-ending-setting'
import { ownCopyEndsOnCard } from '@/lib/content/own-copy'

/**
 * ENG-2330 — how a PRODUCT brand's carousel ends: on the product with its name, on the last point, or on the follow
 * card. Andre, 25 Nov: Brand Setup's choice, "on the product" when a product brand never chose; an instruction that
 * names the ending wins for that run. News and every other brand never reach this file (`BrandEndCardSetting.ending`
 * is set for a product brand only): their decks end as `brandEndCardAsked` says.
 *
 * Production, 21–24 Nov: no brand has the follow switch on. Fish's decks ended "Follow us for more" because the chat
 * agent's one closing-card flag (`end_card`) means a follow card, and it was set for "an end slide with the box",
 * "close with the full wordmark" and "5 slides with one end card. No "Follow for more" slide." On a product brand
 * that flag alone therefore means "a card was asked for", never "a follow card": the follow card comes from Brand
 * Setup or from words that name it.
 */
export interface DeckEnding {
  /** `as_asked`: the instruction describes the last slide itself ("the care card as the last slide"). */
  kind: CarouselEnding | 'as_asked'
  from: 'instruction' | 'brand'
}

/** What an instruction says about the last slide. PURE. */
export interface NamedEnding {
  kind?: CarouselEnding | 'as_asked'
  /** "No 'Follow for more' slide": never the follow card on this run. */
  noFollow?: true
  /** A closing card is asked for, whatever it shows ("with one end card"). */
  card?: true
}

const PRODUCT_WORD = '(?:products?|pack(?:shots?|age|aging|s)?|bottles?|cans?|tins?|box(?:es)?|jars?|pouch(?:es)?|sachets?|tubes?|cartons?|tubs?)'
const LAST_SLIDE = '(?:last|final|closing|end(?:ing)?)[\\s-]+(?:slide|card|page|frame)'
const CLOSES = '(?:end|close|finish|conclude)(?:s|es|ed|ing)?'
const FOLLOW = new RegExp(`\\bfollow\\b[^.\\n]{0,40}\\bfor\\s+more\\b|\\bfollow[\\s-]+(?:us[\\s-]+)?(?:card|slide|line)\\b|\\b${CLOSES}\\b[^.\\n]{0,24}\\b(?:on|with)\\b[^.\\n]{0,16}\\bfollow\\b|\\b${LAST_SLIDE}\\b[^.\\n]{0,40}\\bfollow\\b`, 'iu')
const LAST_POINT = new RegExp(`\\b${CLOSES}\\b[^.\\n]{0,24}\\b(?:on|with)\\s+(?:the\\s+|our\\s+|its\\s+)?(?:last|final)\\s+(?:story\\s+)?(?:point|tip|step|fact|takeaway|item|idea|reason|flavou?r)\\b|\\b(?:last|final)\\s+slide\\s+(?:is|should\\s+be|must\\s+be|=)\\s+the\\s+(?:last|final)\\s+(?:point|tip|step|fact|takeaway|item|idea|reason)\\b`, 'iu')
const NO_CARD = /\b(?:no|without(?:\s+(?:an?|any|the))?|skip\s+the|never\s+(?:an?|any)|do\s+not\s+add\s+an?|don['’]t\s+add\s+an?)\s+(?:\w+\s+)?(?:end|closing|ending)[\s-]+(?:card|slide)\b/iu
const PRODUCT = new RegExp(`\\b${CLOSES}\\b[^.\\n]{0,24}\\b(?:on|with)\\b[^.\\n,]{0,40}\\b${PRODUCT_WORD}\\b|\\b${LAST_SLIDE}\\b[^.\\n]{0,40}\\b${PRODUCT_WORD}\\b|\\b${PRODUCT_WORD}\\b[^.\\n,]{0,24}\\b(?:as|for|on)\\s+(?:the\\s+|its\\s+)?${LAST_SLIDE}\\b`, 'iu')
const CARD = /\b(?:end|closing|ending)[\s-]+(?:card|slide)s?\b/iu
/** "then close with the full wordmark": an order, so "a coat that closes with a press-on lid" is never one. */
const AS_ASKED = new RegExp(`\\b(?:last|final|closing)\\s+(?:slide|card|page|frame)\\s*(?:[:=–—-]|\\b(?:is|shows?|should|must|will|carries|has|reads?|says?|contains?|features?|includes?)\\b)|\\bas\\s+(?:the\\s+|a\\s+|its\\s+)?(?:last|final|closing)\\s+(?:slide|card|page|frame)\\b|(?:^|[,;:]\\s*|\\b(?:then|and|always|must|should|please)\\s+)(?:end|close|finish|conclude)(?:\\s+(?:the\\s+|this\\s+|each\\s+|every\\s+)?(?:carousel|deck|post|set))?\\s+(?:on|with)\\b(?!\\s*:)`, 'iu')
/** "… with an end card", "ending with one closing slide": a card, with nothing said of what it shows. */
const CLOSES_WITH_CARD = new RegExp(`\\b${CLOSES}\\b[^.\\n]{0,24}\\b(?:on|with)\\s+(?:an?\\s+|one\\s+|the\\s+)?(?:brand\\s+)?(?:end|closing)[\\s-]+(?:card|slide)\\b`, 'iu')
/** The words just before a match say NOT to: "No 'Follow for more' slide". */
const NEGATED = /\b(?:no|not|never|without|avoid|skip|don['’]t|do\s+not|instead\s+of|rather\s+than)\b[^.\n,;]{0,24}$/iu
const SLIDE_WORD = /\b(?:slides?|cards?|carousel|deck|frame)\b/iu

/** The instruction's own words about the last slide; the latest wins. What it says of the CAPTION's end is left out. */
export function readNamedEnding(instruction: string | null | undefined): NamedEnding {
  const named: NamedEnding = {}
  for (const line of (instruction ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    let caption = false
    for (const clause of line.split(/(?<=[.;!?])\s+/)) {
      if (/\bcaption\b/iu.test(clause)) caption = true
      // "Write the caption: … End with: Save it or send it to someone." is the caption's end, not the deck's.
      if (caption && !SLIDE_WORD.test(clause)) continue
      const follow = FOLLOW.exec(clause)
      if (follow) {
        if (NEGATED.test(clause.slice(0, follow.index))) named.noFollow = true
        else if (!caption || /\b(?:slide|card)\b/iu.test(clause)) named.kind = 'follow'
        continue
      }
      const at = (pattern: RegExp): boolean => {
        const match = pattern.exec(clause)
        return match !== null && !NEGATED.test(clause.slice(0, match.index))
      }
      if (NO_CARD.test(clause)) named.kind = 'last_point'
      else if (at(LAST_POINT)) named.kind = 'last_point'
      else if (at(PRODUCT)) named.kind = 'product'
      else if (at(AS_ASKED) && !CLOSES_WITH_CARD.test(clause)) named.kind = 'as_asked'
      if (!NO_CARD.test(clause) && at(CARD)) named.card = true
    }
  }
  return named
}

/**
 * How this deck ends, or null when the brand is not a product brand (the caller keeps its own rule). Instruction
 * first (the operator's own words, else the chat agent's account of them), then the brand's choice.
 * `hasSavedPhoto`: the brand has a saved photo at all. With none, "on the product" cannot show it, so a deck nobody
 * asked to close on a card ends on its last point instead.
 */
export function resolveDeckEnding(params: {
  setting: Pick<BrandEndCardSetting, 'ending'> | null | undefined
  intent: { endCard?: true; description?: string; instructions?: string } | null | undefined
  brief?: string | null
  hasSavedPhoto: boolean
  /** One slide of the operator's copy (ENG-997 review): a one-slide post stays one unless a card is asked for. */
  oneStorySlide?: boolean
}): DeckEnding | null {
  const chosen = params.setting?.ending
  if (!chosen) return null
  const own = readNamedEnding(params.brief)
  const told = readNamedEnding([params.intent?.description, params.intent?.instructions].filter(Boolean).join('\n'))
  const noFollow = own.noFollow ?? told.noFollow
  const card = Boolean(own.card || told.card || params.intent?.endCard)
  // The agent's account never turns a card into a follow card the operator's words do not name.
  const kind = own.kind ?? (told.kind === 'follow' && (noFollow || params.brief) ? undefined : told.kind)
  if (kind && !(kind === 'follow' && noFollow)) return { kind, from: 'instruction' }
  const fallback: CarouselEnding = chosen === 'follow' && noFollow ? 'last_point' : chosen
  // A card was asked for, whatever it shows: the brand's kind of card, the product where it has none.
  if (card) return { kind: fallback === 'last_point' ? 'product' : fallback, from: 'instruction' }
  if (params.oneStorySlide || (fallback === 'product' && !params.hasSavedPhoto)) return { kind: 'last_point', from: 'brand' }
  return { kind: fallback, from: fallback === chosen ? 'brand' : 'instruction' }
}

/**
 * The slide count the operator's own words state, the last slide included ("Exactly 5 slides with one end card" is
 * 5), or null: none, two different ones, or a card stated on top of the count ("5 slides plus an end card"). PURE.
 */
export function statedSlideCount(brief: string | null | undefined): number | null {
  const text = brief ?? ''
  if (/\bslides?\b[^.\n]{0,12}(?:\bplus\b|\+)[^.\n]{0,12}\b(?:end|closing|follow)\b/iu.test(text)) return null
  const counts = new Set([...text.matchAll(/(?<![\d–-])(\d{1,2})\s*[-–]?\s*slides?\b/giu)].map((match) => Number(match[1])).filter((count) => count >= 2 && count <= 20))
  return counts.size === 1 ? [...counts][0] : null
}

export interface ProductDeckPlan {
  ending: DeckEnding
  /** The count the deck has, the last slide included, where the instruction states one other than the run's. */
  slides?: number
  /** Own copy that lays out its slides: the deck is exactly those slides, or the closing card is one more. */
  ownCopySlides?: number
}

/**
 * The deck's ending and count together, so the storyboard and the writer's deck cannot disagree. A count the
 * instruction states includes the last slide: the chat agent's one more for the card is taken back, and own copy
 * that already lays out that many slides gets no slide of ours on top (it keeps its own last slide, or that slide is
 * the closing card). Own copy laid out with no card asked for is the deck as it is.
 */
export function planProductDeck(params: {
  ending: DeckEnding
  intent: { endCard?: true; slides?: number } | null | undefined
  brief?: string | null
  operatorCopy?: string | null
  ownCopySlides: number | null
}): ProductDeckPlan {
  const { ending, ownCopySlides } = params
  const card = ending.kind === 'product' || ending.kind === 'follow'
  const stated = statedSlideCount(params.brief)
  const total = stated ?? params.intent?.slides ?? null
  if (ownCopySlides !== null) {
    if (!card) return { ending, ownCopySlides }
    if (ownCopyEndsOnCard(params.operatorCopy)) return { ending, ownCopySlides }
    const asked = ending.from === 'instruction' || params.intent?.endCard === true
    if (!asked || (total !== null && ownCopySlides >= total)) return { ending: { kind: 'as_asked', from: 'instruction' }, ownCopySlides }
    return { ending, ownCopySlides: ownCopySlides + 1 }
  }
  const asked = params.intent?.slides
  const overCounted = stated !== null && asked === stated + 1 && params.intent?.endCard === true
  // A deck of two with no card asked for is a cover and its story: nothing of it is given to a closing slide.
  const slides = overCounted ? stated : asked
  if (card && ending.from === 'brand' && slides === 2 && params.intent?.endCard !== true) {
    return { ending: { kind: 'last_point', from: 'brand' }, ...(overCounted ? { slides: stated } : {}) }
  }
  return { ending, ...(overCounted ? { slides: stated } : {}) }
}

/** The deck closes on a card of fixed words (the product's name, or the follow line). */
export function endsOnCard(ending: DeckEnding): boolean {
  return ending.kind === 'product' || ending.kind === 'follow'
}

// ── The closing product slide's words ────────────────────────────────────────────────────────────

const PRODUCT_NAME_MAX_WORDS = 8
const PRODUCT_NAME_MAX_CHARS = 56

/** "Kettle & Co (MCP)" → "Kettle & Co". PURE. */
const publicName = (name: string | undefined): string => (name ?? '').replace(/\s*\([^)]*\)\s*$/, '').trim()
const nameWords = (value: string): string[] => value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

/**
 * The words of the closing product slide, whatever else the writer returned: the product's name, and the brand's own
 * short line when one is saved. The name is taken only when every word of it is in what the deck was made from
 * (`evidence`: the request, the copy, the article) or the brand's own names, and it is a name, not a line or a call
 * to action; else the brand's name stands. PURE.
 */
export function productCloseCopy(
  written: { headline?: unknown },
  options: { brandNames?: readonly string[]; evidence: string; line?: string | null },
): { headline: string; highlight_phrase: string; body: string; secondary_body: string; eyebrow: string } {
  const said = typeof written.headline === 'string' ? written.headline.replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '').trim() : ''
  const brand = publicName(options.brandNames?.[0])
  const known = new Set(nameWords([options.evidence, ...(options.brandNames ?? [])].join('\n')))
  const words = nameWords(said)
  const isName = words.length > 0
    && said.split(' ').length <= PRODUCT_NAME_MAX_WORDS && said.length <= PRODUCT_NAME_MAX_CHARS
    && !/[?:;!]|[.](?:\s|$)/u.test(said)
    && !/\b(?:follow|save|share|shop|buy|order|tap|click|swipe|link|comment|subscribe|sign\s+up|us|you|your|now|today)\b/iu.test(said)
    && words.every((word) => known.has(word))
  return {
    headline: isName ? said : brand,
    highlight_phrase: '',
    body: options.line ?? '',
    secondary_body: '',
    eyebrow: '',
  }
}

/** What the writer is told about the last slide. */
export function productCloseWriterRule(slideCount: number): string {
  return `Slide ${slideCount} is the CLOSING PRODUCT SLIDE: its headline is ONLY the name of the one product this carousel is about, as the request or the article writes it, with the version the request names for the whole carousel (its flavour, colour or size) and no other; where the carousel is about several products, the brand's own name. Its highlight_phrase, eyebrow, body and secondary_body are empty strings. NO facts, numbers or claims, no follow line, no call to action. Slide ${slideCount - 1} is therefore the LAST story slide and must complete the story on its own: its own new fact, then its takeaway — a short sentence that says in words what it means for the reader. Never a bare figure, never a recap of what earlier slides said.`
}

/** The last slide is the one the request describes. */
export const ENDING_AS_ASKED_WRITER_RULE =
  'The final slide is the one the operator\'s request describes as the last slide: write it as they describe it, from the facts they gave. Never a follow line or a call to action unless their own words ask for one on that slide.'
