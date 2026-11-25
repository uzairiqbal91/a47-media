import { ruleFor } from '@/lib/content/slop/rules'
import { splitSentences } from '@/lib/content/slop/sentences'
import { MAX_CITED_SET_SIZE } from '@/lib/content/source-budget'
import { hostnameOf, type Source } from '@/lib/content/sources'

/**
 * ENG-890 — what a carousel's copy must MEAN, whatever the style set's boxes allow.
 *
 * The style set's reference boxes set every slot's word limits (`resolveCarouselCopySlots`). Drawn
 * as a one-word poster ("GANG" at 180px), a cover became a 1–2 word headline limit, and the writer
 * obeyed it: "SA clinch", "Stokes", "Hasmah dies", "Papar builds big" (prod, 27–28 Sept 2026). Aurum's
 * set left story slides with no body, or 4–9 words, so every slide read as a thin hook. This module
 * holds the floors that beat the design cap and the deterministic checks that route a cover which
 * does not stand alone to the fresh-headline rewrite. It never talks to a model.
 *
 * The owner's rule (29 Sept): match the design, but still clear — keep the set's text size where
 * possible, and make the writer find a SHORT headline that still stands alone ("England clear Stokes
 * to play"). Where the box cannot hold that, the type is set smaller: the painted path already
 * does so ("If the copy will not fit, set it smaller"), the layered path through ENG-866's
 * `smaller_type` fallback.
 */

/** A cover headline shorter than this cannot say who did what. */
export const COVER_HEADLINE_MIN_WORDS = 4
/** A single card's cover carries the whole story, so its headline gets one word more. */
export const SINGLE_CARD_COVER_HEADLINE_MIN_WORDS = 5
/** Room above a raised floor, so the writer is not handed a one-number window. */
export const HEADLINE_FLOOR_ROOM_WORDS = 2
/** A story slide says less than this across headline + body and reads as a hook, not a beat. */
export const STORY_SLIDE_MIN_WORDS = 15
/** A body opened on a slide whose reference had none: a subhead / one supporting sentence. */
export const OPENED_BODY_MIN_WORDS = 6
export const OPENED_BODY_MAX_WORDS = 24

export interface CarouselCopyMeaningPolicy {
  /** Slides in the deck. A one-slide deck, or a card + brand end card, is a single card. */
  totalSlides: number
  /** The last slide is the brand end card (ENG-609). */
  endCard?: boolean
  /**
   * ENG-2330 — a product brand's deck, absent on every other brand's: its last slide is the product with its name
   * (`endCard`), the follow card (`endCard`), the slide the request describes (`as_written`), or a story slide whatever
   * layout the style closes on.
   */
  closing?: 'product' | 'follow' | 'as_written' | 'story'
  /** ENG-2330 — with `closing: 'product'`: the saved photo it shows, matched before the deck was written. */
  closingProduct?: { assetId: string; product: string; why: string; labelWords?: string[] }
  /** ENG-2330 — with `closing: 'as_written'`: the request's own words for the last slide. */
  closingText?: string
  /**
   * The painter draws its own type (`ai_reference`): a slot may carry more words than its measured
   * box, set smaller. The layered path (`html_css`) opens a slot only where its box has room.
   */
  painted?: boolean
  /** The headline the morning plan confirmed (`generation_context.plannedHeadline`), when one exists. */
  plannedHeadline?: string
  /**
   * The research query (the run's protected topic, else the article's `search_keyword`): a cover
   * that merely restates it is keywords. Never the article title — a good headline overlaps that.
   */
  topicTexts?: readonly string[]
  /**
   * The operator's own draft (`format_intent.operatorCopy`). On a painted deck a slot that carries a
   * verbatim passage of it is not re-cut to the design's word range.
   */
  operatorCopy?: string
  /**
   * Review round 3, finding 2 — THIS slide's fields that carry the operator's own words, marked ONCE
   * when the slide's inputs are built (`markOperatorWordFields`) and handed to every checkpoint, never
   * recomputed from rewritten text. Per slide: the caller sets it on the slide's own copy of the
   * policy. Never serialized with the deck's policy (the deck pass stores it per slide).
   */
  operatorFields?: readonly OperatorWordsField[]
  /**
   * The deck's ONE content language code (`resolveRunLanguage`: "en", "ms", "zh", …), when known.
   * The English word lists (verbs, function words, caveat phrasing) run only on an English deck —
   * an unknown language is the product default, English — and a CJK deck is measured in characters.
   */
  language?: string
  /**
   * PR #1254 review, findings 11 and 15 — does the deck close on a call to action (the brand end card,
   * or the style's own CTA closer)? Resolved ONCE per deck (`deckClosesOnCallToAction`) and stored,
   * so every check reads one decision and a re-render judges the slides the deck pass built.
   */
  closesOnCallToAction?: boolean
  /**
   * ENG-890 follow-up (staging d82c2c5d) — the names OUR stored sources go by (`carouselSourceNames`):
   * a slide whose subject is one of them and that says what it does not provide is a caveat slide,
   * however the writer names it ("UzDaily.uz provides no project values…").
   */
  sourceNames?: readonly string[]
  /**
   * ENG-975 — the operator asked for their copy exactly as written: every slide field is theirs, word for
   * word. No check asks for a rewrite and no rewrite, shortener or fallback runs, at the deck pass or at
   * any render; type is set smaller instead. Stored with the deck, so every re-render reads it.
   */
  exactCopy?: boolean
}

export function isSingleCardDeck(meaning: Pick<CarouselCopyMeaningPolicy, 'totalSlides' | 'endCard'>): boolean {
  return meaning.totalSlides <= 1 || (meaning.endCard === true && meaning.totalSlides === 2)
}

/** English, or not stated (the product default): the English word lists may run. */
export function isEnglishDeck(meaning: Pick<CarouselCopyMeaningPolicy, 'language'> | undefined): boolean {
  const language = meaning?.language?.trim().toLowerCase()
  return !language || language === 'en' || language.startsWith('en-')
}

const CJK_LANGUAGES = new Set(['zh', 'ja', 'ko'])
const CJK_CHARACTER = /[぀-ヿ㐀-䶿一-鿿가-힯豈-﫿]/u

/** A deck written in characters, not space-separated words: floors are counted in characters. */
export function isCjkDeck(meaning: Pick<CarouselCopyMeaningPolicy, 'language'> | undefined, sample = ''): boolean {
  const language = meaning?.language?.trim().toLowerCase().slice(0, 2) ?? ''
  return CJK_LANGUAGES.has(language) || CJK_CHARACTER.test(sample)
}

/** A CJK cover shorter than this many characters cannot say who did what (≈ 4 words). */
export const COVER_HEADLINE_MIN_CJK_CHARACTERS = 8
/** A CJK story slide says less than this many characters across headline and body (≈ 15 words). */
export const STORY_SLIDE_MIN_CJK_CHARACTERS = 30

/** Letters and digits, whitespace and punctuation aside — how a CJK floor is counted. */
export function meaningCharacterCount(text: string): number {
  return (text.match(/[\p{L}\p{N}]/gu) ?? []).length
}

/**
 * The cover headline's floor: 4 words (5 for a single card). The morning plan's headline guides what
 * the cover SAYS (see `carouselCoverHeadlineRule`), never how long it must be: the owner chose
 * "match the design, but still clear", so a one-word poster cover gets a short headline that stands
 * alone ("England clear Stokes to play"), not the plan's 10-word sentence set small.
 */
export function coverHeadlineFloorWords(meaning: CarouselCopyMeaningPolicy): number {
  return isSingleCardDeck(meaning) ? SINGLE_CARD_COVER_HEADLINE_MIN_WORDS : COVER_HEADLINE_MIN_WORDS
}

/**
 * PR #1254 review, round 3 finding 8 — the deck's final STORY slide as the policy alone decides it (the
 * rule `finalStorySlidePosition` applies): the slide before a closing call to action — the brand end
 * card, or the style's closer the deck pass stored — else the last slide; a deck of fewer than three
 * slides never reserves its closer. Null when the cover is the whole story; undefined when the policy
 * stores no decision (the caller then reads the style profile).
 */
export function finalStoryPositionFromPolicy(
  meaning: Pick<CarouselCopyMeaningPolicy, 'totalSlides' | 'endCard' | 'closesOnCallToAction' | 'closing'>,
): number | null | undefined {
  const total = meaning.totalSlides
  // ENG-2330 — the slide the request describes carries none of the story: it ends on the one before.
  if (isAsWrittenClosing(total, meaning)) return total >= 3 ? total - 1 : null
  const closes = total < 2
    ? false
    : meaning.endCard === true
      ? true
      : total < 3 ? false : meaning.closesOnCallToAction
  if (closes === undefined) return undefined
  const position = closes ? total - 1 : total
  return position >= 2 ? position : null
}

/**
 * Is this position the brand end card (or any closing call-to-action slide)? PR #1254 review, round 3
 * finding 8 — a close_cta LAYOUT that is the deck's final story slide (a 2-slide deck's closer) carries
 * the story's end: it is no call to action, and gets a story slide's slots, floors and prose.
 */
export function isCarouselEndCardSlide(
  slide: { position: number; styleArchetypeRole?: string },
  meaning: Pick<CarouselCopyMeaningPolicy, 'totalSlides' | 'endCard' | 'closesOnCallToAction' | 'closing'>,
): boolean {
  // ENG-2330 — a product brand's deck that closes on no card has none, whatever its style's last layout.
  if (meaning.closing === 'story' || meaning.closing === 'as_written') return false
  if (meaning.endCard === true && meaning.totalSlides >= 2 && slide.position === meaning.totalSlides) return true
  if (slide.styleArchetypeRole !== 'close_cta') return false
  return finalStoryPositionFromPolicy(meaning) !== slide.position
}

/** ENG-2330 — the last slide is the one the request describes: it has that slide's few words, and no story to fit. */
export function isAsWrittenClosing(position: number, meaning: Pick<CarouselCopyMeaningPolicy, 'totalSlides' | 'closing'> | undefined): boolean {
  return meaning?.closing === 'as_written' && meaning.totalSlides >= 2 && position === meaning.totalSlides
}

/** A story slide: not the cover, not the close, not a call-to-action / end card. */
export function isCarouselStorySlide(
  slide: { position: number; kind: string; styleArchetypeRole?: string },
  meaning: Pick<CarouselCopyMeaningPolicy, 'totalSlides' | 'endCard' | 'closing'>,
): boolean {
  if (isAsWrittenClosing(slide.position, meaning)) return false
  if (slide.position === 1 || slide.kind === 'cover' || slide.kind === 'close') return false
  return !isCarouselEndCardSlide(slide, meaning)
}

// ── Words ────────────────────────────────────────────────────────────────────────────────────────

/** The headline's words, stripped of the punctuation around them ("Stokes," → "Stokes"). */
function meaningTokens(text: string): string[] {
  return text
    .replace(/[“”"«»‘’]/g, ' ')
    .split(/\s+/)
    .map((token) => token.replace(/^[^\p{L}\p{N}$£€¥]+|[^\p{L}\p{N}%]+$/gu, ''))
    .filter(Boolean)
}

const FUNCTION_WORDS = new Set([
  'a', 'an', 'the', 'of', 'to', 'in', 'on', 'for', 'and', 'or', 'but', 'with', 'at', 'by', 'from',
  'after', 'before', 'as', 'into', 'over', 'under', 'than', 'amid', 'about', 'against', 'vs', 'via',
  'is', 'are', 'was', 'were', 'be', 'been', 'its', 'their', 'his', 'her', 'this', 'that', 'these',
  'those', 'how', 'why', 'what', 'who', 'when', 'where', 'which', 'not', 'no', 'has', 'have', 'had',
  'will', 'can', 'could', 'may', 'you', 'your', 'we', 'our', 'it', 'they', 'he', 'she', 'up', 'out',
  'off', 'down', 'again', 'still', 'now', 'just', 'more', 'most', 'less', 'first', 'new',
])

/** ENG-893 — the same function-word list, for the own-copy subject and topic checks. */
export const isFunctionWord = (word: string): boolean => FUNCTION_WORDS.has(word.toLocaleLowerCase())

const AUXILIARIES = new Set([
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'am', 'has', 'have', 'had', 'will', 'would',
  'can', 'could', 'may', 'might', 'must', 'should', 'shall', 'do', 'does', 'did', "isn't", "aren't",
  "wasn't", "won't", "can't", "don't", "doesn't", "didn't", "it's", "that's", "here's", "there's",
])

/**
 * ENG-1651 — everyday terms written with a capital that are never a name to check ("Wi-Fi" in "food,
 * Wi-Fi, and quieter chairs"). Read beside the function words and auxiliaries by the claim name rule;
 * a brand or product name never belongs here.
 */
const EVERYDAY_CAPITALISED = new Set([
  'wi-fi', 'wifi', 'tv', 'internet', 'e-mail', 'email', 'atm', 'gps', 'usb', 'sms', 'pdf', 'faq', 'qr', 'diy',
])

/** ENG-1651 — interjections and discourse words that may open a quote ("Okay, …"); never a name there. */
const QUOTE_OPENERS = new Set([
  'okay', 'ok', 'honestly', 'maybe', 'well', 'yes', 'no', 'so', 'look', 'listen', 'wait', 'oh', 'hey', 'sure',
  'right', 'fine', 'please', 'thanks', 'hmm', 'ah', 'wow', 'seriously', 'actually', 'imagine', 'remember',
])

/**
 * Irregular FINITE forms a headline uses — simple past and third person. Past participles ("taken",
 * "given") are not here: on their own they do not make a sentence.
 */
const IRREGULAR_FINITE_VERBS = new Set([
  'won', 'held', 'sold', 'bought', 'made', 'took', 'got', 'gave', 'led', 'left', 'lost', 'met',
  'paid', 'rose', 'fell', 'spent', 'told', 'went', 'came', 'became', 'ran', 'saw', 'grew', 'drew',
  'drove', 'wrote', 'chose', 'broke', 'spoke', 'stood', 'struck', 'sank', 'hid', 'kept', 'sent',
  'built', 'found', 'brought', 'thought', 'sought', 'taught', 'caught', 'fought', 'said', 'says',
  'dies', 'died', 'flew', 'shook', 'swept', 'slid', 'spun', 'overtook', 'withdrew', 'upheld',
  'overcame', 'rebuilt', 'began',
])

/** Base forms of the English verbs headlines are built from; `lexiconBase` reads their inflections. */
const BASE_VERBS = [
  'win', 'beat', 'seal', 'clinch', 'clear', 'raise', 'block', 'build', 'bring', 'cut', 'hike', 'hold',
  'keep', 'launch', 'list', 'lose', 'make', 'open', 'plan', 'post', 'reach', 'rise', 'fall', 'drop',
  'sign', 'take', 'face', 'get', 'give', 'join', 'lead', 'leave', 'miss', 'name', 'need', 'pass', 'pay',
  'push', 'rule', 'save', 'see', 'ship', 'show', 'slam', 'slip', 'snap', 'spend', 'start', 'stop',
  'tell', 'top', 'turn', 'unveil', 'vote', 'warn', 'want', 'back', 'ban', 'buy', 'sell', 'call',
  'claim', 'close', 'drive', 'earn', 'end', 'expand', 'extend', 'file', 'find', 'fire', 'grow', 'hire',
  'jump', 'kill', 'land', 'lift', 'move', 'own', 'probe', 'prove', 'rally', 'rebound', 'recall',
  'reject', 'report', 'restore', 'return', 'reveal', 'review', 'scrap', 'secure', 'seek', 'slash',
  'soar', 'split', 'surge', 'target', 'tighten', 'trim', 'urge', 'weigh', 'play', 'change', 'matter',
  'mean', 'ask', 'answer', 'add', 'agree', 'allow', 'approve', 'arrest', 'attack', 'avoid', 'become',
  'begin', 'boost', 'break', 'charge', 'collapse', 'come', 'confirm', 'crash', 'crush', 'deliver',
  'deny', 'die', 'double', 'edge', 'enter', 'escape', 'expect', 'fail', 'feel', 'fight', 'finish',
  'fix', 'flag', 'go', 'hand', 'help', 'hope', 'host', 'hurt', 'kick', 'lack', 'like',
  'look', 'mark', 'meet', 'nab', 'order', 'outpace', 'overtake', 'pick', 'power', 'put', 'quit',
  'rate', 'read', 'record', 'reduce', 'remain', 'rename', 'replace', 'rescue', 'resign', 'respond',
  'rethink', 'run', 'score', 'settle', 'shake', 'sink', 'skip', 'slow', 'smash', 'spark', 'stall',
  'stay', 'steer', 'strike', 'struggle', 'stun', 'sue', 'support', 'swap', 'tackle', 'thrash', 'throw',
  'trail', 'try', 'unlock', 'use', 'wait', 'walk', 'watch', 'work', 'wrap', 'write', 'draw', 'eye',
  'set', 'let', 'hit', 'shut', 'bet', 'bid', 'tip', 'overhaul', 'ease', 'tumble', 'climb',
  'plunge', 'slump', 'dip', 'gain', 'shed', 'invest', 'acquire', 'merge', 'partner', 'debut', 'fund',
  'axe', 'halt', 'pause', 'resume', 'delay', 'defend', 'retain', 'regain', 'survive', 'suffer',
  'celebrate', 'mourn', 'honour', 'honor', 'accuse', 'deploy', 'announce', 'introduce', 'create',
  'employ', 'require', 'disclose', 'publish', 'account', 'decide', 'choose', 'learn', 'teach', 'think',
  'know', 'say', 'bowl', 'bat', 'chase', 'sweep', 'tie', 'crown',
]
const BASE_VERB_SET = new Set(BASE_VERBS)

/** The lexicon base an inflected form comes from, if any ("signs" → "sign", "planned" → "plan"). */
function lexiconBase(token: string, endings: readonly string[]): string | null {
  for (const ending of endings) {
    if (!token.endsWith(ending) || token.length <= ending.length + 1) continue
    const stem = token.slice(0, -ending.length)
    const candidates = [
      stem,
      `${stem}e`,
      stem.endsWith('i') ? `${stem.slice(0, -1)}y` : '',
      /(.)\1$/.test(stem) ? stem.slice(0, -1) : '',
    ]
    const base = candidates.find((candidate) => candidate && BASE_VERB_SET.has(candidate))
    if (base) return base
  }
  return null
}

const PRONOUNS = new Set(['i', 'we', 'you', 'they', 'he', 'she', 'it'])

/**
 * Does the headline carry a FINITE verb — one that makes it a sentence? Strict, for the keyword
 * test (ENG-890 review, finding 11): an `-ing` word never counts ("marketing", "reporting" and
 * "funding" are the nouns keyword strings are made of), a participle alone never counts. It does:
 * - an auxiliary or modal ("is", "will"), or an irregular finite form ("won", "says", "held");
 * - a third-person form of a headline verb ("signs", "seals", "struggles");
 * - a past form ("blocked", "announced") — except where a lowercase common noun follows it in a
 *   string with no function word at all, which makes it an adjective in a keyword list ("Malaysia
 *   listed company post IPO"); "Maybank announced record profit for Q3" keeps its verb;
 * - a bare headline verb after a plural noun or a pronoun ("centuries seal", "they win"), or in
 *   lowercase after a capitalised name ("England clear Stokes") — never after a singular common noun
 *   ("company post IPO").
 */
export function headlineHasFiniteVerb(text: string): boolean {
  const tokens = meaningTokens(text)
  const lower = tokens.map((token) => token.toLocaleLowerCase().replace(/’/g, "'"))
  const isCommonNoun = (index: number) => {
    const original = tokens[index]
    const token = lower[index]
    return Boolean(original && original === token && /^[a-z]/.test(original)
      && !FUNCTION_WORDS.has(token) && !AUXILIARIES.has(token))
  }
  const hasFunctionWord = lower.some((token) => FUNCTION_WORDS.has(token))
  for (let index = 0; index < lower.length; index++) {
    const token = lower[index]
    const original = tokens[index]
    if (token.endsWith('ing')) continue
    if (AUXILIARIES.has(token) || IRREGULAR_FINITE_VERBS.has(token)) return true
    if (lexiconBase(token, ['ies', 'es', 's'])) return true
    if (lexiconBase(token, ['ied', 'ed', 'd']) || (/^[a-z]{3,}ed$/.test(token) && original === token)) {
      if (hasFunctionWord || !isCommonNoun(index + 1)) return true
      continue
    }
    if (BASE_VERB_SET.has(token) && index > 0) {
      const previous = lower[index - 1]
      const pluralNoun = /[^s]s$/.test(previous) && tokens[index - 1] === previous && !FUNCTION_WORDS.has(previous)
      const afterName = /^[A-Z]/.test(tokens[index - 1]) && original === token
      if (pluralNoun || PRONOUNS.has(previous) || afterName) return true
    }
  }
  return false
}

/** English words a clipped headline ends on ("Bavuma and Miller seal the"). */
const DANGLING_ENDINGS = new Set([
  'a', 'an', 'the', 'of', 'to', 'in', 'on', 'for', 'and', 'or', 'but', 'with', 'at', 'by', 'from',
  'as', 'into', 'over', 'after', 'before', 'than', 'that', 'which', 'who', 'its', 'their',
])

/**
 * The owner's test for a cover (ENG-890 review round 2, finding 1): does it make sense on its own?
 * Deliberately NOT a grammar test — any grammar test is one language's. A cover stands alone when
 * it meets the word floor (4 words; 8 characters on a CJK deck) — which is what rules out a lone
 * name or initialism — and it is not a clipped fragment (ending "…", ":", "—", ",", or, English only,
 * on "the" / "and" / "of"). The keyword-string test is `headlineIsTopicKeywords`. "SA clinch",
 * "Stokes", "Hasmah dies" and "Papar builds big" fail the floor; "The quiet founder behind
 * Malaysia's ice cream empire", "Harga minyak sawit naik ke paras tertinggi" and "La BCE maintient
 * ses taux directeurs" stand alone.
 */
export function coverHeadlineStandsAlone(headline: string, meaning?: Pick<CarouselCopyMeaningPolicy, 'language'>): boolean {
  const text = headline.trim()
  if (isCjkDeck(meaning, text)) return meaningCharacterCount(text) >= COVER_HEADLINE_MIN_CJK_CHARACTERS
  const tokens = meaningTokens(text)
  if (tokens.length < COVER_HEADLINE_MIN_WORDS) return false
  if (/(?:…|\.\.\.|[:;,—–-])$/u.test(text)) return false
  return !(isEnglishDeck(meaning) && DANGLING_ENDINGS.has(tokens[tokens.length - 1].toLocaleLowerCase()))
}

const contentTokens = (text: string): string[] =>
  meaningTokens(text).map((token) => token.toLocaleLowerCase()).filter((token) => !FUNCTION_WORDS.has(token))

/** A keyword cover is at least this long; a shorter one is the stands-alone test's job. */
export const TOPIC_KEYWORDS_MIN_WORDS = 6

/**
 * RC3 — a cover that is the research query restated as a string of keywords. Production n=28
 * shipped "Malaysia listed company post IPO ongoing disclosure financial reporting investor relations
 * board governance founder CEO responsibilities" — the protected topic, inside its 14–22 word cap, so
 * nothing caught it (n=1, n=7 and n=35 the same).
 *
 * Flagged only when ALL of: 80%+ of its content words are in the research query, it is at least
 * {@link TOPIC_KEYWORDS_MIN_WORDS} words, and it has no finite verb (`headlineHasFiniteVerb`). Only
 * the query is compared — never the article title, which a good headline naturally overlaps
 * ("Malaysia blocked 101 million scam calls" under "Malaysia blocked 101 million scam calls in 2025,
 * MCMC says"). A headline that restates the query as a sentence has a verb and passes.
 *
 * The verb and function-word lists are English (review round 2, finding 1): on any other deck the
 * only keyword cover is the research query copied verbatim.
 */
export function headlineIsTopicKeywords(
  headline: string,
  topicTexts: readonly string[] = [],
  meaning?: Pick<CarouselCopyMeaningPolicy, 'language'>,
): boolean {
  if (!isEnglishDeck(meaning)) {
    const normalise = (text: string) => meaningTokens(text).join(' ').toLocaleLowerCase()
    const cover = normalise(headline)
    return cover.length > 0 && topicTexts.some((topic) => normalise(topic) === cover)
  }
  if (meaningTokens(headline).length < TOPIC_KEYWORDS_MIN_WORDS) return false
  const content = contentTokens(headline)
  if (content.length === 0 || headlineHasFiniteVerb(headline)) return false
  return topicTexts.some((topic) => {
    const topicTokens = new Set(contentTokens(topic))
    if (topicTokens.size === 0) return false
    return content.filter((token) => topicTokens.has(token)).length / content.length >= 0.8
  })
}

/**
 * The texts a cover is checked against for RC3: the run's protected topic (the research query),
 * else the article's `search_keyword`. Resolved once by the deck pass and stored in
 * `carousel_copy.copy_meaning`, so the layered render checks the same thing.
 */
export function carouselTopicTexts(protectedTopic: string | null | undefined, searchKeyword: string | null | undefined): string[] {
  const topic = protectedTopic?.trim() || searchKeyword?.trim() || ''
  return topic ? [topic.slice(0, 400)] : []
}

/**
 * RC8 — "Oiltek listed. Now what?": a cover built from dramatic fragments, the pattern the slop
 * filter already detects (`dramatic-fragmentation`) and only recorded. On a cover it is now a reason
 * to write one complete headline instead.
 */
export function headlineIsFragmented(headline: string): boolean {
  const text = headline.trim()
  if (!text) return false
  return ruleFor('dramatic-fragmentation').scan(text).length > 0
}

/**
 * OUR research materials, named EXPLICITLY (review round 3, finding 11): "the supplied / provided /
 * available / cited sources" (report, excerpt, article, material, information, data), "the research",
 * and "the sources we were given". A bare "the report", "the audit report" or "Sources did not say
 * when…" is how news reports what somebody else's document or informants did not say — news, not a
 * caveat. So is "The company statement did not say how many jobs will be cut". ENG-890 follow-up — a
 * bare "the report" as the PRESENT-tense subject of what it does not say ("The report does not
 * specify…") is read as ours by `ourSourceAbsenceClauses` below: on prod (14 days to 29 Sept) every
 * one in the carousels and the research articles was; the past tense ("did not say") stays news.
 */
const OUR_NOUN = '(?:sources?|reports?|excerpts?|articles?|materials?|information|data)'
const OUR_MATERIALS = `(?:the\\s+(?:supplied|provided|available|cited)\\s+${OUR_NOUN}|the\\s+research(?:\\s+${OUR_NOUN})?|the\\s+${OUR_NOUN}\\s+(?:we|I)\\s+(?:were\\s+|was\\s+)?(?:given|provided|supplied))`
/**
 * ENG-915 — OUR materials called "supplied" or "provided", whatever the sentence then says about
 * them. No reporter calls a document that; only a writer describing its inputs does. Staging
 * 49bfe1cc: "The latest supplied trade figures cover Saudi–UAE flows, not the UAE's total…" (a
 * modifier before "supplied"), "Neither is included in the supplied July data" (one after it), and
 * the research title "UAE Non-Oil Trade: Latest Supplied Figures Cover Saudi Bilateral Flows".
 * The noun is closed, and so is the word that may stand before "supplied": "the ministry provided
 * data on…" and "Russia supplied gas" are a party acting, never a note.
 * Shared with the reader-note check (ENG-990), so slides, captions and posts read it alike.
 */
const SUPPLIED_NOUN = '(?:coverage|sources?|materials?|excerpts?|articles?|reports?|texts?|documents?|pages?|research|summar(?:y|ies)|information|announcements?|context|data|content|statements?|releases?|notes?|briefs?|stor(?:y|ies)|reporting|filings?|transcripts?|figures?|statistics|datasets?)'
const SUPPLIED_LEAD = '(?:latest|most\\s+recent|recent|available|single|same|original|full)'
/** A count is a modifier only after a determiner ("the two supplied articles"); opening a sentence it is a subject ("Five provided documents to the court"). */
const SUPPLIED_COUNT = '(?:two|three|four|five|six)'
// Never a verb with its own object: "the ministry provided the figures", "Those provided the first figures".
const SUPPLIED_PHRASE = `(?:supplied|provided)\\s+(?!(?:the|a|an|its|their|his|her)\\s)(?:[\\p{L}\\p{N}.'’&-]+\\s+){0,4}?${SUPPLIED_NOUN}(?![\\p{L}\\p{N}])`
const SUPPLIED_MODIFIERS = `(?:(?:${SUPPLIED_LEAD}|${SUPPLIED_COUNT})\\s+)?`
/** Where a sentence or clause opens: there "this / these / those" may be a pronoun subject. */
const CLAUSE_START = '(?:^|[.!?;:\\n])\\s*'
const OBJECT_PREPOSITION = '(?:to|for|on|about|with|from|in|into|by)'
export const SUPPLIED_MATERIALS = new RegExp(
  `(?:\\b(?:the|our|my)\\s+${SUPPLIED_MODIFIERS}|(?<!${CLAUSE_START})\\b(?:this|these|those)\\s+${SUPPLIED_MODIFIERS}|(?:^|[:—–]\\s*)${SUPPLIED_LEAD}\\s+)${SUPPLIED_PHRASE}`
  // Opening a clause, "this / these / those" can be a pronoun SUBJECT ("These provided data on the
  // outbreak to the WHO", "Those supplied information to investigators"): a note only when nothing
  // hangs off the noun. Mid-sentence ("in these supplied excerpts from Reuters") it is a determiner.
  + `|${CLAUSE_START}(?:this|these|those)\\s+${SUPPLIED_MODIFIERS}(?:supplied|provided)\\s+(?!(?:the|a|an|its|their|his|her)\\s)`
  + `(?:(?!${OBJECT_PREPOSITION}\\s)[\\p{L}\\p{N}.'’&-]+\\s+){0,4}?${SUPPLIED_NOUN}(?![\\p{L}\\p{N}])(?!\\s+${OBJECT_PREPOSITION}\\b)`,
  'iu',
)
const META_VERBS = [
  'say', 'state', 'establish', 'specify', 'identify', 'quantify', 'confirm', 'show', 'explain', 'detail',
  'reveal', 'indicate', 'address', 'mention', 'disclose', 'include', 'provide', 'give', 'clarify', 'name',
  'break\\s+down',
] as const
const META_VERB = `(?:${META_VERBS.join('|')})`
const NOT = "(?:does|do|did)\\s*(?:not|n['’]t)"

/**
 * META-SOURCE language only (ENG-890 review, finding 10): a sentence about what OUR research
 * materials do or do not say. A reported fact about the world stays a fact — "Terms of the deal were
 * not disclosed", "The cause of the crash is still unclear, police said". English phrasing: the check
 * runs on an English deck only.
 */
const CAVEAT_PATTERNS: readonly RegExp[] = [
  new RegExp(`\\b${OUR_MATERIALS}\\s+${NOT}\\s+${META_VERB}`, 'i'),
  new RegExp(`\\bnot\\s+(?:yet\\s+)?(?:established|specified|quantified|stated|confirmed|detailed|explained|mentioned|addressed)\\s+(?:in|by)\\s+${OUR_MATERIALS}`, 'i'),
  new RegExp(`\\b(?:unclear|unknown|unconfirmed)\\s+from\\s+${OUR_MATERIALS}`, 'i'),
  new RegExp(`\\b${OUR_MATERIALS}\\s+(?:is|are)\\s+silent\\b`, 'i'),
  SUPPLIED_MATERIALS,
]

/**
 * ENG-890 follow-up — the WRITER's own hedges. Staging run ffaf47da (Top Glove, GPT-6 Sol) wrote
 * none of the meta-source phrasing above; it wrote its caveats as statements about the world, and
 * all of them shipped — the cover among them:
 *   "…reports higher profits, but capacity use is not quantified"
 *   "…annual capacity is not actual output" / "Utilisation is unquantified, so installed capacity
 *   alone cannot establish profitable output"
 *   "…not a quantified utilisation outlook" / "Read the dated results alongside the capacity figure,
 *   not as a measure of output"
 *
 * The target is the WRITER speaking about what is unknown in our material or the numbers: "X is not
 * quantified", "remains to be seen", "not a measure of output", "not actual output", "installed
 * capacity alone cannot establish…", "Read X alongside Y, not as Z". A reporter's absences stay
 * facts — "Terms of the deal were not disclosed", "How the agent got in remains unclear", "The cause
 * is still unclear, police said" — so "disclosed", "unclear", "unknown", "confirmed" and "specified"
 * are NOT here (only on the cover, below). So are the lookalikes PR #1247's review found (finding 6):
 * "was not established until 1991" is a date, "Prosecutors cannot prove intent" is an actor's
 * position, "not evidence of a cover-up" is a claim, "Take the MRT as…" is an instruction about
 * something else. Each clause is read on its own, and one that names who said it is reporting.
 */
const WRITER_HEDGE_STATE = '(?:quantified|established|measured)'
/** "not established UNTIL 1991" is when something began, not what is unknown. */
const NOT_A_DATE = '(?!\\s+(?:until|till|before|since|in\\s+\\d|by\\s+\\d))'
const COPULA = '(?:is|are|was|were|remains?|stays?)'
/** What a hedge about the numbers is ABOUT when it says "X cannot establish": a figure, never a person. */
const METRIC_SUBJECT = '(?:figures?|numbers?|data|metrics?|capacity|results?|ratio|total|count|estimate)'
const WRITER_HEDGE_PATTERNS: readonly RegExp[] = [
  new RegExp(`\\b${COPULA}\\s+(?:still\\s+|yet\\s+)?not\\s+(?:yet\\s+)?${WRITER_HEDGE_STATE}\\b${NOT_A_DATE}`, 'i'),
  new RegExp(`\\b(?:has|have|had)\\s*(?:not|n['’]t)\\s+been\\s+${WRITER_HEDGE_STATE}\\b${NOT_A_DATE}`, 'i'),
  /\bun(?:quantified|measured)\b/i,
  // PR #1247 review, finding 10 — the NOUN only: "not a forecast", "not as a measure of", "not a
  // quantified outlook", "not actual output". The verb after an auxiliary ("analysts had not forecast
  // the loss", "the company has not quantified it") is someone's reported position, not a hedge.
  // PR #1247 review, round 3 finding 8 — "not actual footage / photos / video" is a fact-check of a
  // picture, not a hedge about the numbers.
  /(?<!\b(?:had|have|has|did|do|does|will|would|could|should|might|may)\s+)\bnot\s+(?:as\s+)?(?:an?\s+(?:measure\s+of|forecast|quantified)\b|actual\b(?!\s+(?:footage|photos?|photographs?|pictures?|videos?|images?|clips?|recordings?|audio|imagery)\b))/i,
  // A figure that "alone cannot establish" something — the metric, never an actor, is the subject.
  /\b(?:alone|by\s+itself|on\s+its\s+own)\s+(?:cannot|can['’]t|does\s+not|doesn['’]t)\s+(?:establish|prove|show|demonstrate|measure|tell)\b/i,
  /\bcan(?:not|['’]t)\s+(?:by\s+itself|alone|on\s+its\s+own)\s+(?:establish|prove|demonstrate|measure)\b/i,
  new RegExp(`\\b${METRIC_SUBJECT}\\s+can(?:not|['’]t)\\s+(?:establish|prove|show|demonstrate|measure|tell)\\b`, 'i'),
  /\bremains?\s+to\s+be\s+(?:seen|quantified|established)\b/i,
  // An instruction to the reader about how to read the numbers — "Read … alongside / not as" only.
  /^read\s+[^.!?;]{0,100}?\b(?:alongside|not\s+as)\b/i,
  /^(?:do\s+not|don['’]t)\s+read\s+[^.!?;]{0,100}?\bas\b/i,
]

/**
 * The cover says what happened; a cover built on an ABSENCE says nothing, whoever it is attributed
 * to. On the cover the reporter's absences count too — "…, but the outlook remains unclear",
 * "Terms were not disclosed" — and a named source does not excuse one.
 */
const COVER_ABSENCE_STATE = '(?:quantified|established|measured|clear|known|specified|stated|confirmed|disclosed|certain)'
const COVER_ABSENCE_PATTERNS: readonly RegExp[] = [
  new RegExp(`\\b${COPULA}\\s+(?:still\\s+|yet\\s+)?not\\s+(?:yet\\s+)?${COVER_ABSENCE_STATE}\\b${NOT_A_DATE}`, 'i'),
  new RegExp(`\\b${COPULA}\\s+(?:still\\s+|as\\s+yet\\s+)?un${COVER_ABSENCE_STATE}\\b`, 'i'),
  new RegExp(`\\b(?:has|have|had)\\s*(?:not|n['’]t)\\s+been\\s+${COVER_ABSENCE_STATE}\\b${NOT_A_DATE}`, 'i'),
  // ENG-915 — a cover about the SCOPE of the numbers is about the gap: "The latest figures cover
  // Saudi–UAE flows, not the UAE's total non-oil trade". The cover names the story at its real scope
  // ("Saudi–UAE non-oil trade hit SAR 9.75bn in July"); the caption says once what it covers.
  // Only "cover" and only the contrast: "Inflation data reflect higher energy costs, not wages" is news.
  /\b(?:figures?|data|numbers|statistics|totals?)\s+(?:only\s+)?covers?\b(?:[^.;!?,]|\d[.,]\d){1,100}(?:,\s*not|,?\s+rather\s+than)\s/i,
]

/**
 * A clause names who said it: reporting, not the writer's own hedge. PR #1247 review, finding 7 —
 * a reporting VERB with a subject in front of it, never a noun or a compound: "police said", "The Edge
 * Malaysia reported", "the company added that", "according to…" count; "Value-added output",
 * "Quarterly reports are…", "the reported quarter" and a clause that OPENS on the word do not.
 */
// PR #1247 review, round 3 finding 8 — and the verbs a finding is reported with: "…, the court ruled",
// "…, the study found", "…, regulators concluded / estimated / warned / confirmed / stated".
const REPORTING_VERB = '(?:said|says|told|tells|reported|reports|announced|announces|noted|notes|added|adds|wrote|writes|cited|quoted|found|finds|ruled|rules|confirmed|confirms|stated|states|concluded|concludes|estimated|estimates|warned|warns)'
const DETERMINER = '(?:the|a|an|its|their|this|that|these|those|any|no|some|his|her|our|your)'
const ATTRIBUTED_PATTERNS: readonly RegExp[] = [
  /\baccording\s+to\s+\S/i,
  new RegExp(
    // Never after "not" / "never": "the toll was not confirmed" is no one reporting it.
    `(?<=\\S\\s+)(?<!\\b${DETERMINER}\\s+)(?<!\\b(?:not|never)\\s+)\\b${REPORTING_VERB}\\b(?!\\s+(?:are|were|is|was|have|has|had|of|show|shows|suggest|suggests)\\b)`,
    'i',
  ),
]
const isAttributed = (clause: string): boolean => ATTRIBUTED_PATTERNS.some((pattern) => pattern.test(clause))

/**
 * The clauses a slide's text is read in: sentences, then the halves of a ";", a dash, a contrast and
 * a relative clause. "Top Glove reports higher profits, but capacity use is not quantified" is two
 * claims, and only the second is a hedge — the first one's "reports" must not excuse it: an
 * attribution covers the clause it governs, no more. PR #1247 review, finding 11 — the contrast
 * splits with or without its comma ("… profits but capacity use …"; "yet", "while" and "so" need the
 * comma, since "not yet quantified" and "for a while" are no contrast), and so does a relative clause
 * ("… 51 factories whose capacity is not actual output"). "That" does not split: "the company said
 * that X" is their clause, and theirs to report. PR #1266 review — a sentence ends after its closing
 * quote too when a new sentence starts there ("…getting “in the driver’s seat.” The available summary
 * does not identify…", prod 67437752), or that sentence never opens a clause of its own; a quote its
 * speaker follows stays whole ("“Capacity is not actual output!” he said."). Case-sensitive, so the
 * sentence split is its own pass.
 */
export function caveatClauses(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|(?<=[.!?]["”’)])\s+(?=[A-Z0-9“"‘(])/)
    .flatMap((sentence) => sentence.split(/\s*;\s*|\s+[—–]\s+|,?\s+(?=(?:but|although|though|whereas)\s)|,\s*(?=(?:yet|while|so)\s)|,?\s+(?=(?:whose|which)\s)/i))
    .map((clause) => clause.trim())
    .filter(Boolean)
}

// ── Our sources, named (ENG-890 follow-up, staging d82c2c5d) ─────────────────────────────────────

/** A source's fields its names are read from: the stored `content_outputs.sources` row. */
export type CarouselSourceNameInput = Pick<Source, 'url'> & Partial<Pick<Source, 'final_url' | 'title' | 'source_name' | 'source_class'>>

/**
 * The most names a deck keeps: every name of every cited source — up to four each (`source_name`,
 * two hosts, the title's outlet) for up to {@link MAX_CITED_SET_SIZE} sources — so none is dropped.
 */
export const CAROUSEL_SOURCE_NAMES_MAX = MAX_CITED_SET_SIZE * 4
const SOURCE_NAME_MAX_CHARS = 80
/** Words that cannot tell an outlet's own name from a section's ("Business | News"). */
const TITLE_SUFFIX_GENERIC = new Set(['the', 'and', 'of', 'news', 'com', 'net', 'org', 'www', 'online'])

/**
 * The outlet a title ends on ("… — UzDaily.uz", "… | TelecomTV", "… - KDnuggets"), only when its own
 * words spell the host: a title can end on a section or an event instead ("… | Artificial
 * Intelligence" on aws.amazon.com, "… – Zurich Summit" on deadline.com), and neither is our source.
 */
function titleOutletSuffix(title: string | undefined, host: string): string | null {
  if (!title || !host) return null
  const parts = title.split(/\s+[—–|-]\s+/)
  if (parts.length < 2) return null
  const suffix = parts[parts.length - 1].replace(/\s+/g, ' ').trim()
  if (!suffix || suffix.length > 60 || suffix.split(' ').length > 6) return null
  const hostLetters = host.toLocaleLowerCase().replace(/[^a-z0-9]/g, '')
  const spellsHost = suffix
    .toLocaleLowerCase()
    .split(/[^a-z0-9]+/)
    .some((word) => word.length >= 3 && !TITLE_SUFFIX_GENERIC.has(word) && hostLetters.includes(word))
  return spellsHost ? suffix : null
}

/**
 * The names OUR stored sources go by, for the named-source caveat check: each source's
 * `source_name`, the host of its `url` and `final_url` (`www.` off), and the outlet its title ends on
 * (`titleOutletSuffix`).
 *
 * A name that is a PARTY in the story is not our source's: a press release is left out (its outlet
 * is the company in the story), and so is any name the story's own words carry — `storyTexts`, the
 * deck's topic texts and the article's title, matched case-insensitively as whole words. A company's
 * own page (topglove.com/news/… — "… | Top Glove") would otherwise make "Top Glove does not specify
 * when the new lines will start" read as our source's gap rather than the company's.
 */
export function carouselSourceNames(
  sources: readonly CarouselSourceNameInput[] | null | undefined,
  options: { storyTexts?: readonly (string | null | undefined)[] } = {},
): string[] {
  const names: string[] = []
  const seen = new Set<string>()
  const story = (options.storyTexts ?? []).filter((text): text is string => Boolean(text?.trim()))
  const namesAParty = (name: string) => {
    const word = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(name)}(?![\\p{L}\\p{N}])`, 'iu')
    return story.some((text) => word.test(text))
  }
  const add = (value: string | null | undefined) => {
    const name = (value ?? '').replace(/\s+/g, ' ').trim().replace(/^www\./i, '')
    const key = name.toLocaleLowerCase()
    if (name.length < 3 || name.length > SOURCE_NAME_MAX_CHARS || seen.has(key)) return
    seen.add(key)
    if (!namesAParty(name)) names.push(name)
  }
  for (const source of sources ?? []) {
    if (!source || source.source_class === 'press_release') continue
    const host = hostnameOf(source.url ?? '')
    add(source.source_name)
    add(host)
    add(source.final_url ? hostnameOf(source.final_url) : '')
    add(titleOutletSuffix(source.title, host))
  }
  return names.slice(0, CAROUSEL_SOURCE_NAMES_MAX)
}

/**
 * What a writer calls OUR source when it names no outlet: "the account", "the article", … — and "the
 * supplied / available / cited / source" one of them. Never "the sources": unnamed informants are how
 * news reports ("The sources do not say how many jobs the plant will create", round 3, finding 11).
 * PR #1266 review — and "the (available) summaries", "the supplied research" (prod 67437752, 41380754).
 */
const OUR_DOCUMENT_NOUN = '(?:(?:supplied|provided|available|cited|source)\\s+)?(?:(?:account|article|interview|report|piece|coverage|excerpt|profile|page)s?|stor(?:y|ies)|summar(?:y|ies)|research)'
/** A clause's opening before its subject: a conjunction the splitter kept, or a short phrase and a comma. */
const CLAUSE_OPENING = "^(?:(?:but|and|yet|so|while|whereas|although|though|however|still|also|instead|meanwhile|notably)\\b[\\s,]*|[^,.;:]{1,40},\\s*)?"
const SOURCE_ADVERB = '(?:\\s+(?:also|still|itself|only|simply|actually|explicitly|clearly|directly|publicly|independently|yet|further|otherwise))?'
/**
 * The verbs of a source's absence are PRESENT tense only — the voice a writer describes a document in
 * ("UzDaily.uz provides no…", "The account documents no…", "The report does not specify…"). The past
 * tense is how news narrates a party ("The State Department provided no details", "The company
 * reported no change to guidance", "…, but did not specify what those updates were"): on prod research
 * prose (14 days to 29 Sept) every past-tense one was a party's, and every caveat was present tense.
 *
 * SUPPLY verbs also describe a product or an event ("Anthropic does not provide hosted virtual
 * machines", "The coverage does not include flood damage", "Gulf News reports no injuries"): a caveat
 * only when what is missing is information (`INFORMATION_WORDS`).
 */
const SUPPLY_NOT_VERBS = ['provide', 'give', 'include', 'contain', 'list', 'offer'] as const
const SUPPLY_NO = '(?:provides?|gives?|includes?|offers?|contains?|lists?|reports?)'
const SUPPLY_NOT = `(?:${SUPPLY_NOT_VERBS.join('|')})`
/**
 * INFORMATIONAL verbs speak only of information: the clause is a caveat whatever follows. PR #1266
 * review, finding 1 — after "does not", every meta-source verb `CAVEAT_PATTERNS` already reads
 * (`META_VERBS`) but the supply ones, and "document", "cite", "attribute", "substantiate": prod
 * shipped "The report does not establish whether…", "The summary does not attribute individual
 * remarks…" and "The available summary does not identify which participant…". Before "no", the
 * same family ("The supplied excerpt identifies no AI tools…", prod 4c19a49d).
 */
const INFORMATIONAL_NO = '(?:documents?|cites?|names?|identif(?:y|ies)|mentions?|specif(?:y|ies))'
const INFORMATIONAL_NOT = `(?:${[
  ...META_VERBS.filter((verb) => !(SUPPLY_NOT_VERBS as readonly string[]).includes(verb)),
  'document', 'cite', 'attribute', 'substantiate',
].join('|')})`
/** Groups: `no` (the verb before "no"), `not` (the verb after "does not"), `object` (what follows it). */
const SOURCE_ABSENCE = `(?:(?<no>${INFORMATIONAL_NO}|${SUPPLY_NO})\\s+no(?![\\p{L}\\p{N}-])|(?:does|do)\\s*(?:not|n['’]t)${SOURCE_ADVERB}\\s+(?<not>${INFORMATIONAL_NOT}|${SUPPLY_NOT})(?![\\p{L}\\p{N}-]))(?<object>[^.;:!?]*)`
const INFORMATIONAL_VERB = new RegExp(`^(?:${INFORMATIONAL_NO}|${INFORMATIONAL_NOT})$`, 'i')
/** What a caveat says is missing: a figure, a date, a detail, the evidence… */
const INFORMATION_WORDS = /\b(?:figures?|numbers?|values?|valuations?|data|dates?|dated|details?|specifics?|breakdowns?|timelines?|timetables?|timeframes?|schedules?|targets?|estimates?|forecasts?|projections?|guidance|evidence|proof|measures?|metrics?|comparisons?|comparable|baselines?|information|explanations?|rationale|context|sources?|citations?|names?|terms|costs?|prices?|pricing|amounts?|totals?|statistics|results|examples?|analysis|assessments?|confirmation|quantified|verified|specific)\b/i
/** How far into what follows the verb the missing information is looked for. */
const ABSENCE_OBJECT_WORDS = 8
/** Where a clause about somebody else starts inside ours: "Reuters reports THAT the ministry…". */
const EMBEDDED_CLAUSE = '\\b(?:that|who|when|which)\\b'

interface OurSourcePatterns {
  /** The clause OPENS on one of our sources as its subject; group `rest` is what follows it. */
  subject: RegExp
  /** What follows that subject: the absence at once ("provides no…"), or joined to it ("…and gives no…"). */
  predicates: readonly RegExp[]
  /** "…, but gives no evidence": the subject left out, carried over from the clause before. */
  elided: RegExp
}

const ourSourcePatternCache = new Map<string, OurSourcePatterns>()

function ourSourcePatterns(sourceNames: readonly string[]): OurSourcePatterns {
  const names = sourceNames.map((name) => name.trim()).filter(Boolean)
  const key = names.join('\n')
  const cached = ourSourcePatternCache.get(key)
  if (cached) return cached
  const named = names.length > 0 ? `(?:${[...names].sort((a, b) => b.length - a.length).map(escapeRegExp).join('|')})` : null
  // "the account", "UzDaily.uz", "UzDaily.uz's report", "the UzDaily.uz interview" — never a possessed
  // noun: "the ministry's report" is theirs.
  const subjects = [
    `the\\s+${OUR_DOCUMENT_NOUN}`,
    ...(named ? [`${named}(?:['’]s?)?(?:\\s+${OUR_DOCUMENT_NOUN})?`, `the\\s+${named}\\s+${OUR_DOCUMENT_NOUN}`] : []),
  ]
  const patterns: OurSourcePatterns = {
    subject: new RegExp(`${CLAUSE_OPENING}(?:${subjects.join('|')})(?![\\p{L}\\p{N}])(?<rest>.*)$`, 'iu'),
    predicates: [
      new RegExp(`^(?:\\s+itself)?${SOURCE_ADVERB}\\s+${SOURCE_ABSENCE}`, 'iu'),
      // PR #1266 review, finding 3 — never across an embedded clause: in "Reuters reports that the
      // ministry cut rates and gives no guidance" the ministry gives none, not Reuters.
      new RegExp(`^(?:(?!${EMBEDDED_CLAUSE})[^.!?;])*?\\s(?:and|yet|but)${SOURCE_ADVERB}\\s+${SOURCE_ABSENCE}`, 'iu'),
    ],
    elided: new RegExp(`^(?:but|and|yet)${SOURCE_ADVERB}\\s+${SOURCE_ABSENCE}`, 'iu'),
  }
  if (ourSourcePatternCache.size > 64) ourSourcePatternCache.clear()
  ourSourcePatternCache.set(key, patterns)
  return patterns
}

/** Does this match of `SOURCE_ABSENCE` say that INFORMATION is missing? */
function saysInformationIsMissing(match: RegExpExecArray | null): boolean {
  const groups = match?.groups
  if (!groups) return false
  if (INFORMATIONAL_VERB.test(groups.no ?? groups.not ?? '')) return true
  const object = (groups.object ?? '').trim().split(/\s+/).slice(0, ABSENCE_OBJECT_WORDS).join(' ')
  return INFORMATION_WORDS.test(object)
}

/**
 * ENG-890 follow-up (staging d82c2c5d) — the clauses (indices into `caveatClauses(text)`) whose
 * SUBJECT is one of OUR sources and that say what it does not provide. The writer named our one
 * source by its outlet — "UzDaily.uz provides no project values, completion dates or quantified
 * trade targets" — or as "the account" ("The account documents no gains in production…"), never
 * "the supplied report", so `CAVEAT_PATTERNS` matched neither.
 *
 * The subject opens the clause: an outlet or domain from the run's stored sources
 * (`carouselSourceNames`, which leaves out a name the story itself carries), or "the" + a document
 * noun (account, article, interview, report, piece, story, coverage; excerpt, summary, profile, page,
 * research). A possessed noun is somebody else's ("the ministry's report does not specify…"), and a
 * party in the story is no source name ("The company statement did not say…", "Tokayev did not name
 * a figure", "Reuters does not say" when Reuters is not our source, "Top Glove does not specify…" on
 * Top Glove's own page). The verb, in the present tense, says what the source does not hold:
 * "documents / cites / names / identifies / mentions / specifies no …" and "does not say / state /
 * establish / specify / identify / attribute / …" (`INFORMATIONAL_NOT`) always; "provides / gives /
 * includes / offers / contains / lists / reports no …" and "does not provide / give / include /
 * contain / list / offer" when what is missing is information (a figure, a date, the details, the
 * evidence…). A predicate joined to the subject ("The report describes the features, but gives no evidence…") counts, unless it sits past
 * an embedded clause ("Reuters reports that the ministry cut rates and gives no guidance").
 * Attribution never excuses one: the source IS the attribution.
 */
export function ourSourceAbsenceClauses(text: string, sourceNames: readonly string[] = []): number[] {
  if (!text?.trim()) return []
  const { subject, predicates, elided } = ourSourcePatterns(sourceNames)
  const clauses = caveatClauses(text)
  const flagged: number[] = []
  let subjectIsOurs = false
  clauses.forEach((clause, index) => {
    if (index > 0 && /[.!?]["”’)]?$/.test(clauses[index - 1])) subjectIsOurs = false
    const opened = subject.exec(clause)
    if (opened) {
      const rest = opened.groups?.rest ?? ''
      // PR #1266 review, round 2 — after ", but" the verb pairs with the MAIN subject, whatever the
      // clause before it holds: "UzDaily.uz reports that the leaders reviewed projects, but gives no
      // project values" is UzDaily.uz's gap. Only a no-comma "…and gives no…" can belong to the
      // embedded clause, and the joined predicate above already stops there.
      subjectIsOurs = true
      if (predicates.some((predicate) => saysInformationIsMissing(predicate.exec(rest)))) flagged.push(index)
      return
    }
    const joined = subjectIsOurs ? elided.exec(clause) : null
    if (joined) {
      if (saysInformationIsMissing(joined)) flagged.push(index)
      return
    }
    subjectIsOurs = false
  })
  return flagged
}

function isWriterHedgeClause(clause: string, cover: boolean): boolean {
  if (cover && COVER_ABSENCE_PATTERNS.some((pattern) => pattern.test(clause))) return true
  if (!WRITER_HEDGE_PATTERNS.some((pattern) => pattern.test(clause))) return false
  return cover || !isAttributed(clause)
}

/**
 * ENG-915 — the text talks about OUR sources (what they are called, what they do not say), leaving
 * out the writer-hedge and cover rules of {@link isCaveatCopy}: a research Overview may say a figure
 * "remains to be seen" and still report the story.
 */
export function talksAboutOurSources(text: string, sourceNames: readonly string[] = []): boolean {
  if (!text?.trim()) return false
  return CAVEAT_PATTERNS.some((pattern) => pattern.test(text)) || ourSourceAbsenceClauses(text, sourceNames).length > 0
}

/**
 * RC5 — a slide spent on what our sources do not say ("The supplied report does not establish
 * whether…", n=27's shape). 17 of 184 slides after #1222 against 4 of 1,086 before; the owner reads them as "not
 * really saying anything".
 *
 * ENG-890 follow-up — and a slide spent on the writer's own hedge (`WRITER_HEDGE_PATTERNS`). With
 * `cover`, the stricter cover rule: an absence of any kind, attributed or not (`COVER_ABSENCE_PATTERNS`).
 * With or without it, one of OUR sources named as the subject of what it does not provide
 * (`ourSourceAbsenceClauses`; `sourceNames` from the deck's policy).
 */
export function isCaveatCopy(text: string, options: { cover?: boolean; sourceNames?: readonly string[] } = {}): boolean {
  if (!text?.trim()) return false
  if (CAVEAT_PATTERNS.some((pattern) => pattern.test(text))) return true
  if (ourSourceAbsenceClauses(text, options.sourceNames).length > 0) return true
  return caveatClauses(text).some((clause) => isWriterHedgeClause(clause, options.cover === true))
}

/**
 * ENG-890 follow-up — the cover's last resort when no rewrite could take its caveat out: the claims
 * it makes with the caveat clauses cut ("Bursa Malaysia-listed Top Glove reports higher profits, but
 * capacity use is not quantified" → "Bursa Malaysia-listed Top Glove reports higher profits"). Null
 * when nothing that stands alone is left — the caller then keeps the copy and records the note,
 * because a headline invented without the article is worse than a flagged one.
 */
export function coverHeadlineWithoutCaveat(
  headline: string,
  meaning?: Pick<CarouselCopyMeaningPolicy, 'language' | 'sourceNames'>,
): string | null {
  const clauses = caveatClauses(headline)
  if (clauses.length < 2) return null
  const namedSource = new Set(ourSourceAbsenceClauses(headline, meaning?.sourceNames))
  // Cut the ORIGINAL at the first caveat clause, so the punctuation between the kept clauses survives.
  let cursor = 0
  let cut = -1
  for (const [index, clause] of clauses.entries()) {
    const start = headline.indexOf(clause, cursor)
    if (start === -1) return null
    if (namedSource.has(index) || isWriterHedgeClause(clause, true) || CAVEAT_PATTERNS.some((pattern) => pattern.test(clause))) {
      cut = start
      break
    }
    cursor = start + clause.length
  }
  if (cut <= 0) return null
  const candidate = headline.slice(0, cut).replace(/[\s,;:—–-]+$/u, '').trim()
  if (!candidate || isCaveatCopy(candidate, { cover: true, sourceNames: meaning?.sourceNames })) return null
  return coverHeadlineStandsAlone(candidate, meaning) ? candidate : null
}

// ── How a slide ends (ENG-890 follow-up, closing slide) ─────────────────────────────────────────

/** Words a figure is counted in ("418 billion", "12 per cent"): part of the figure, never a subject. */
const SCALE_WORDS = new Set(['hundred', 'thousand', 'million', 'billion', 'trillion', 'percent', 'per', 'cent', 'mn', 'bn'])
/** "-ed" words that are not past forms. */
const ED_NOUNS = new Set(['hundred', 'need', 'speed', 'seed', 'feed', 'breed', 'greed', 'deed', 'shed', 'indeed', 'embed'])
/**
 * Adverbs between a subject and its verb ("investors still pay", "prices now stay", "margins largely
 * hinge"). PR #1254 review, round 3 finding 3 — a CLOSED list: "supply", "oversupply", "July" and
 * "monopoly" end in -ly and are nouns.
 */
const MID_ADVERBS = new Set([
  'still', 'now', 'already', 'also', 'only', 'just', 'even', 'again', 'currently', 'recently', 'largely',
  'mostly', 'nearly', 'roughly', 'about', 'often', 'never', 'always', 'then', 'yet', 'further', 'usually',
  'typically', 'generally', 'mainly', 'partly', 'broadly', 'barely', 'hardly', 'all', 'both',
])
const isMidAdverb = (token: string | undefined): boolean => Boolean(token) && MID_ADVERBS.has(token!)
/** Words between figures that are never a verb: "418 billion versus 330 billion", "12% per year". */
const NEVER_VERBS = new Set(['versus', 'vs', 'per', 'via', 'plus', 'minus', 'against', 'despite', 'amid', 'including', 'excluding'])
/** The pronouns a verb follows in a takeaway ("which keeps", "this squeezes", "that means"). */
const SUBJECT_PRONOUNS = new Set(['it', 'they', 'we', 'you', 'he', 'she', 'this', 'that', 'these', 'those', 'which', 'who'])
/** The verbs a call to action opens on ("Follow for the Q4 results…", "Save this…"). */
const CALL_TO_ACTION_VERBS = new Set([
  'follow', 'save', 'share', 'subscribe', 'tap', 'swipe', 'comment', 'visit', 'download', 'join', 'read',
  'watch', 'listen', 'click', 'check', 'sign', 'tell', 'learn', 'discover', 'explore', 'like', 'stay',
  'keep', 'get', 'see', 'find', 'send', 'drop', 'let', 'turn',
])

/**
 * Does the clause SAY something — carry a verb? PR #1254 review, finding 13: broader than the
 * headline lexicon (`headlineHasFiniteVerb`, which it includes): a lowercase "-ed" form; a lowercase
 * "-s" form after a subject word and before what it acts on ("oversupply threatens glove prices",
 * "this squeezes margins", "which keeps prices low"); a word after a pronoun; a lexicon verb, or a
 * word before a preposition, after a plural subject ("margins hinge on"); an imperative opening
 * ("Follow for…"). Round 2, finding 9 — an adverb may sit between the subject and the verb
 * ("Investors still pay 30% less"). A figure and its scale words are never the subject ("418 billion
 * gloves against…" has no verb).
 */
/**
 * PR #1254 review, round 3 finding 3 — the clause without its "-ed" ADJECTIVES: an "-ed" word that
 * does not follow a subject ("418 billion installed capacity", "330 billion estimated demand",
 * "Estimated 2026 capacity") describes a noun; the headline lexicon would read it as a past verb.
 */
function withoutEdAdjectives(clause: string): string {
  const words = clause.split(/\s+/)
  const bare = (word: string | undefined) => (word ?? '').toLocaleLowerCase().replace(/^[^a-z\d]+|[^a-z\d%]+$/g, '')
  return words.filter((word, index) => {
    const token = bare(word)
    if (!/^[a-z]{4,}ed$/.test(token) || ED_NOUNS.has(token) || word !== word.toLocaleLowerCase() && index > 0) return true
    let previous = index - 1
    while (previous >= 0 && isMidAdverb(bare(words[previous]))) previous--
    if (previous < 0) return false
    const before = bare(words[previous])
    return !(/\d/.test(before) || SCALE_WORDS.has(before) || FUNCTION_WORDS.has(before) || NEVER_VERBS.has(before))
  }).join(' ')
}

export function clauseHasVerb(clause: string): boolean {
  if (headlineHasFiniteVerb(withoutEdAdjectives(clause))) return true
  const tokens = meaningTokens(clause)
  const lower = tokens.map((token) => token.toLocaleLowerCase().replace(/’/g, "'"))
  if (lower.length === 0) return false
  if (CALL_TO_ACTION_VERBS.has(lower[0]) || BASE_VERB_SET.has(lower[0])) return true
  const isFigure = (index: number) => /\d/.test(lower[index] ?? '') || SCALE_WORDS.has(lower[index] ?? '')
  const isWord = (index: number) => {
    const token = lower[index]
    return Boolean(token) && !isFigure(index) && !FUNCTION_WORDS.has(token) && !NEVER_VERBS.has(token) && !/'s$/.test(token)
  }
  for (let index = 1; index < lower.length; index++) {
    const token = lower[index]
    if (tokens[index] !== token || isMidAdverb(token)) continue
    let subject = index - 1
    while (subject > 0 && isMidAdverb(lower[subject])) subject--
    const previous = lower[subject]
    const pronoun = SUBJECT_PRONOUNS.has(previous)
    const subjectWord = isWord(subject) && !isMidAdverb(previous)
    const pluralSubject = subjectWord && /[^s]s$/.test(previous) && (tokens[subject] === previous || subject === 0)
    // Round 3, finding 3 — an "-ed" form is a verb only after its subject: "demand recovered", never
    // the adjective of "418 billion installed capacity" or "330 billion estimated demand".
    if (/^[a-z]{4,}ed$/.test(token) && !ED_NOUNS.has(token) && (subjectWord || pronoun)) return true
    if (/^[a-z]{2,}[^su]s$/.test(token) && !NEVER_VERBS.has(token) && (subjectWord || pronoun) && index + 1 < lower.length) return true
    if (pronoun && isWord(index)) return true
    if (pluralSubject && BASE_VERB_SET.has(token)) return true
    if (pluralSubject && isWord(index) && (index + 1 === lower.length || FUNCTION_WORDS.has(lower[index + 1]))) return true
  }
  return false
}

/** A figure opens the text: "88 billion…", "RM1.10 billion…", "US$2 billion…". */
const FIGURE_LED = /^(?:RM|S\$|US\$|A\$|\$|€|£|¥|~|≈)?\s*\d/
/** "X is / was / stands at <figure …>": a copula that only introduces a figure phrase. */
const COPULA_FIGURE = /^(.*?)\b(?:is|are|was|were|stands?\s+at)\s+(?:about\s+|around\s+|roughly\s+|nearly\s+|almost\s+|some\s+|over\s+|under\s+|just\s+)?((?:RM|S\$|US\$|A\$|\$|€|£|¥)?\s*\d.*)$/i

/**
 * A bare figure statement: figures, and no clause saying what they mean — a figure-led label or list
 * ("The 2026 industry estimate: 418 billion capacity against 330 billion demand."). A sentence with a
 * verb and a digit ("…exposed if prices fall in 2027") says something, and is not one.
 */
export function isBareFigureStatement(clause: string): boolean {
  const text = clause.trim()
  if (!/\d/.test(text)) return false
  // PR #1254 review, round 2 finding 9 — a label and its figures ("What it means: 88 billion spare
  // gloves in 2026.", "Two numbers tell the story: 418 billion and 330 billion."): when a figure list
  // follows the last colon it is the ending, whatever verb the label has; only a verb among the
  // figures themselves says what they mean.
  const colon = text.search(/:\s(?!.*:\s)/)
  if (colon > 0) {
    const figures = text.slice(colon + 1).trim()
    if (FIGURE_LED.test(figures)) return !headlineHasFiniteVerb(withoutEdAdjectives(figures))
  }
  // Round 3, finding 3 — "Capacity is 418 billion gloves in 2026." says only what the figure is: a
  // copula before a figure phrase, and no other verb on either side of it.
  const copula = COPULA_FIGURE.exec(text)
  if (copula && !clauseHasVerb(copula[1]) && !clauseHasVerb(copula[2])) return true
  return !clauseHasVerb(text)
}

/** The ending of a sentence: the clause after its last "so", "which" or "that means", else all of it. */
function endingClause(sentence: string): string {
  const parts = sentence.split(/,\s*(?=(?:so|which|meaning)\s)|\s+(?=(?:which|that|this)\s+means\s)/i)
  return parts[parts.length - 1].trim()
}

/** The sentences of one field, by the house splitter ("Bhd.", "No.", "vs." and "RM80.99" stay whole). */
export function carouselSentences(text: string): string[] {
  return splitSentences(text).map((span) => text.slice(span.start, span.end).trim()).filter(Boolean)
}

/** Words that mark English text: its commonest function words, and its words of scale. */
const ENGLISH_MARKERS = new Set([
  'the', 'of', 'and', 'to', 'in', 'a', 'an', 'is', 'are', 'was', 'were', 'for', 'on', 'with', 'as', 'by',
  'at', 'from', 'that', 'this', 'it', 'its', 'their', 'against', 'than', 'but', 'or', 'be', 'has', 'have',
  'had', 'will', 'not', 'more', 'after', 'over', 'into', 'billion', 'million', 'thousand', 'percent',
  'bn', 'mn',
])
/** Words that mark another Latin-script language a deck may be written in (Malay, Indonesian, and others). */
const OTHER_LANGUAGE_MARKERS = new Set([
  'dan', 'yang', 'di', 'ke', 'dari', 'daripada', 'berbanding', 'bilion', 'juta', 'ribu', 'untuk', 'ini', 'itu',
  'dengan', 'pada', 'atau', 'tidak', 'akan', 'telah', 'sebanyak', 'peratus', 'naik', 'turun', 'syarikat',
  'kerajaan', 'tahun', 'bagi', 'adalah', 'sebagai', 'miliar', 'triliun', 'le', 'la', 'les', 'des', 'et', 'du',
  'el', 'los', 'las', 'und', 'der', 'die', 'das', 'milliards', 'millones', 'mil',
])
/** English words of scale and units, and the currency marks an English deck writes figures with. */
const ENGLISH_FIGURE_WORDS = /\b(?:billion|million|trillion|thousand|percent)\b|\d\s?(?:bn|mn|m|k)\b|%|\b(?:RM|Dh)\s?\d|\$\s?\d/i

/** Another script (CJK, Arabic, Thai…), or a word that marks another Latin-script language. */
function marksAnotherLanguage(text: string): boolean {
  if (/(?![\p{Script=Latin}])\p{L}/u.test(text)) return true
  return (text.toLocaleLowerCase().match(/[a-z]+/g) ?? []).some((word) => OTHER_LANGUAGE_MARKERS.has(word))
}

/**
 * ENG-2353 — may rules made of English words judge this text? Its deck's recorded language must be English
 * (a terse line, "Ronaldo remains captain.", has too few English words to tell), and the text must not mark
 * another one. A deck with no recorded language is read from its words.
 */
export function isEnglishText(text: string, meaning: Pick<CarouselCopyMeaningPolicy, 'language'> | undefined): boolean {
  if (!meaning?.language?.trim()) return readsAsEnglish(text)
  return isEnglishDeck(meaning) && !marksAnotherLanguage(text)
}

/**
 * PR #1254 review, round 2 finding 7 — a deck whose language was never recorded is read from its own
 * words: English when its English function words (and words of scale) are at least 15% of them.
 * "The 2026 industry estimate: 418 billion capacity against 330 billion demand." reads as English; the
 * same line in Malay ("Anggaran industri 2026: kapasiti 418 bilion…") does not.
 */
export function readsAsEnglish(text: string): boolean {
  if (marksAnotherLanguage(text)) return false
  const words = text.toLocaleLowerCase().match(/[a-z]+/g) ?? []
  if (words.length >= 3 && words.filter((word) => ENGLISH_MARKERS.has(word)).length / words.length >= 0.15) return true
  // PR #1254 review, round 3 finding 11 — the tersest endings have few function words
  // ("Capacity: 418bn gloves; demand: 330bn."): English figures and units read as English too.
  return ENGLISH_FIGURE_WORDS.test(text)
}

/**
 * ENG-890 follow-up (closing slide) — does the slide END on a bare figure? Staging retest 7bd4c0d9
 * (Top Glove, origin and outlook) ended on "The 2026 industry estimate: 418 billion capacity against
 * 330 billion demand." and nothing after it; an Aurum rejection read "it ends abruptly".
 *
 * PR #1254 review, findings 4, 5, 11 and 15 — only the ENDING is judged: the last sentence of the
 * last text field given (the caller passes the fields its repair can rewrite: headline and body —
 * round 2, finding 13), its last line for a list, or the clause after "so / which / that means" in
 * it. A setup sentence before a bare figure does not excuse it; a takeaway with a figure in it is
 * still a takeaway. The verb list is English: a deck recorded in another language is never judged,
 * and one never recorded is judged only when its words read as English (round 2, finding 7).
 */
export function endsOnBareFigure(
  texts: readonly string[],
  meaning: Pick<CarouselCopyMeaningPolicy, 'language'> | undefined,
): boolean {
  const recorded = meaning?.language?.trim()
  if (recorded ? !isEnglishDeck(meaning) : !readsAsEnglish(texts.join(' '))) return false
  const field = [...texts].reverse().map((text) => text?.trim() ?? '').find(Boolean)
  const line = field?.split(/\n+/).map((part) => part.trim()).filter(Boolean).at(-1)
  const ending = line ? carouselSentences(line).at(-1) : undefined
  return ending ? isBareFigureStatement(endingClause(ending)) : false
}

/**
 * The spans a text sets in quotation marks: “…”, "…", «…», and ‘…’. A single curly quote opens only
 * at the start of a word and closes only where no letter follows it, so the apostrophes in "don’t"
 * and "’90s" are never read as quotes.
 */
export function quotedSpans(text: string): string[] {
  if (!text) return []
  const spans = (text.match(/[“"«][^“”"«»]{4,}?[”"»]/g) ?? []).map((span) => span.slice(1, -1))
  let open = text.indexOf('‘')
  while (open !== -1) {
    if (open > 0 && /[\p{L}\p{N}]/u.test(text[open - 1])) {
      open = text.indexOf('‘', open + 1)
      continue
    }
    let close = text.indexOf('’', open + 1)
    while (close !== -1 && close + 1 < text.length && /\p{L}/u.test(text[close + 1])) close = text.indexOf('’', close + 1)
    if (close === -1) break
    if (close - open > 4) spans.push(text.slice(open + 1, close))
    open = text.indexOf('‘', close + 1)
  }
  return spans
}

/**
 * RC6 — is this passage inside quotation marks in the article (someone said it), or in the
 * operator's own draft (a quote they vouch for)? A verbatim sentence of narration is not a quote,
 * and wrapping it in “ ” invents speech: n=27's "“Butterfield makes beverage ingredients”".
 */
export function isQuotedInArticle(passage: string, article: string, operatorCopy?: string): boolean {
  const core = normaliseForMatch(passage.replace(/[.!?…,;:]+$/u, ''))
  if (core.length < 8) return false
  return [article, operatorCopy ?? ''].some((text) => quotedSpans(text).some((span) => normaliseForMatch(span).includes(core)))
}

const normaliseForMatch = (value: string) => value.toLocaleLowerCase().replace(/[“”"«»‘’']/g, '').replace(/\s+/g, ' ').trim()

/**
 * Review round 2, finding 5 — does the passage appear in the text as NARRATION: the exact words,
 * with the text's quoted spans taken out? That is the one case a headline's quotation marks are
 * provably invented. Words found nowhere prove nothing either way.
 */
export function appearsUnquotedIn(passage: string, text: string): boolean {
  const core = normaliseForMatch(passage.replace(/[.!?…,;:]+$/u, ''))
  if (core.length < 8 || !text) return false
  let narration = text
  for (const span of quotedSpans(text)) narration = narration.split(span).join(' ')
  return normaliseForMatch(narration).includes(core)
}

export const passageWords = (value: string): string[] => value
  .toLocaleLowerCase()
  .replace(/[“”"«»‘’'`´]/g, '')
  .split(/[^\p{L}\p{N}%$£€]+/u)
  .filter(Boolean)

/** The fields of a slide that can carry the operator's own words. */
export type OperatorWordsField = 'headline' | 'body' | 'secondaryBody'
export const OPERATOR_WORDS_FIELDS: readonly OperatorWordsField[] = ['headline', 'body', 'secondaryBody']
/** A run of this many consecutive words copied from the draft makes a field the operator's… */
export const OPERATOR_WORDS_RUN_MIN_WORDS = 5
/** …or this share of the field's words inside phrases copied from it (3+ words each)… */
export const OPERATOR_WORDS_SHARE_MIN = 0.6
const OPERATOR_WORDS_PHRASE_MIN_WORDS = 3
/** …and never with fewer than this many content words matched: "one of the" is nobody's copy. */
export const OPERATOR_WORDS_MIN_CONTENT_WORDS = 3

interface DraftIndex {
  copy: string
  words: string[]
  positions: Map<string, number[]>
}

/**
 * Review round 3, finding 15 — the draft's words, indexed once. One deck marks every slide against
 * the same draft, so the last draft indexed is kept.
 */
let draftIndexCache: DraftIndex | null = null
function draftIndex(operatorCopy: string): DraftIndex {
  if (draftIndexCache?.copy === operatorCopy) return draftIndexCache
  const words = passageWords(operatorCopy)
  const positions = new Map<string, number[]>()
  words.forEach((word, index) => {
    const list = positions.get(word)
    if (list) list.push(index)
    else positions.set(word, [index])
  })
  draftIndexCache = { copy: operatorCopy, words, positions }
  return draftIndexCache
}

/**
 * The words of `text` (this file's passage tokenizer), each marked when it sits inside a run of at
 * least `minRun` consecutive words `source` also has, and the longest such run. The ONE matcher for
 * "these are the same words": a slide against the operator's draft, and (ENG-893) the draft against
 * the operator's messages, or a message against the draft.
 */
export function wordsSharedWith(
  text: string,
  source: string,
  minRun: number,
): { words: string[]; shared: boolean[]; longest: number } {
  const words = passageWords(text)
  const index = draftIndex(source)
  const shared = words.map(() => false)
  let longest = 0
  for (let start = 0; start < words.length; start++) {
    let best = 0
    for (const position of index.positions.get(words[start]) ?? []) {
      let length = 0
      while (
        start + length < words.length
        && position + length < index.words.length
        && index.words[position + length] === words[start + length]
      ) length++
      best = Math.max(best, length)
    }
    longest = Math.max(longest, best)
    if (best >= minRun) for (let at = start; at < start + best; at++) shared[at] = true
  }
  return { words, shared, longest }
}

/**
 * Review round 3, finding 2 — is this text the operator's own words? Yes when, matched word for word
 * against their draft (case, quotation marks, apostrophes and punctuation aside, never a substring of
 * a word), EITHER at least {@link OPERATOR_WORDS_RUN_MIN_WORDS} consecutive words come from it, OR at
 * least {@link OPERATOR_WORDS_SHARE_MIN} of the text's words sit inside phrases (3+ words) copied
 * from it — AND those copied words include {@link OPERATOR_WORDS_MIN_CONTENT_WORDS} content words.
 * A one-word cover ("Oiltek") or a stock phrase the draft happens to share is not their copy.
 */
export function isOperatorWordsText(text: string | undefined, operatorCopy: string | undefined): boolean {
  if (!text?.trim() || !operatorCopy?.trim()) return false
  const { words, shared: covered, longest } = wordsSharedWith(text, operatorCopy, OPERATOR_WORDS_PHRASE_MIN_WORDS)
  if (words.length === 0) return false
  const contentWords = words.filter((word, index) => covered[index] && !FUNCTION_WORDS.has(word)).length
  if (contentWords < OPERATOR_WORDS_MIN_CONTENT_WORDS) return false
  return longest >= OPERATOR_WORDS_RUN_MIN_WORDS
    || covered.filter(Boolean).length / words.length >= OPERATOR_WORDS_SHARE_MIN
}

/**
 * Review round 3, finding 2 — mark, ONCE, which of a slide's fields carry the operator's own words,
 * when the slide's inputs are built (the writer's copy, before any rewrite). The mark rides the
 * slide's policy (`operatorFields`) to every checkpoint and is stored on the slide
 * (`copy_policy.operator_fields`) for the layered render; nothing recomputes it from rewritten text.
 */
export function markOperatorWordFields(
  slide: Partial<Record<OperatorWordsField, string | undefined>>,
  operatorCopy: string | undefined,
): OperatorWordsField[] {
  if (!operatorCopy?.trim()) return []
  return OPERATOR_WORDS_FIELDS.filter((field) => isOperatorWordsText(slide[field], operatorCopy))
}

/** Was this field marked as the operator's own words when the slide was built? On an exact-copy deck every field is (ENG-975). */
export function isOperatorWordsField(
  meaning: Pick<CarouselCopyMeaningPolicy, 'operatorFields' | 'exactCopy'> | undefined,
  field: OperatorWordsField,
): boolean {
  return meaning?.exactCopy === true || meaning?.operatorFields?.includes(field) === true
}

/**
 * ENG-975 — is this stored `carousel_copy` an exact-copy deck (the operator's words, word for word)?
 * Read from its stored meaning policy, the one flag every later stage (the number check, the lesson
 * check, every render) reads before it may change a word.
 */
export function isExactCopyDeck(carouselCopy: unknown): boolean {
  const meaning = carouselCopy && typeof carouselCopy === 'object' ? (carouselCopy as { copy_meaning?: unknown }).copy_meaning : null
  return Boolean(meaning && typeof meaning === 'object' && (meaning as Record<string, unknown>).version === 1
    && (meaning as Record<string, unknown>).exactCopy === true)
}

/** `copy_policy.operator_fields` as stored, validated: `carousel_copy` is edited from the browser. */
export function readOperatorWordFields(raw: unknown): OperatorWordsField[] {
  if (!Array.isArray(raw)) return []
  return OPERATOR_WORDS_FIELDS.filter((field) => raw.includes(field))
}

export const MONTH = /^(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)$/i

/**
 * ENG-893 — a figure written as a word of scale ("employs hundreds of people", "two million
 * customers") is as specific a claim as "300". A small spelled-out number ("three listed companies",
 * "one of these companies") is left alone: it is how a story talks, not a statistic.
 */
const SCALE_WORD = /^(?:dozens|hundreds|thousands|millions|billions|hundred|thousand|million|billion|trillion)$/i

/**
 * ENG-980 — superlatives, rankings and words of ratio are claims too ("the best coffee in Dubai", "cuts
 * reporting time in half", "twice as fast"). Inside a long draft they passed with no flag. Never a
 * plain "first" or "only": that is how a story talks. ("#1" is a figure already.)
 */
export const MARKETING_CLAIM_WORDS: ReadonlySet<string> = new Set([
  'best', 'finest', 'greatest', 'biggest', 'largest', 'fastest', 'cheapest', 'strongest', 'smartest', 'tastiest',
  'freshest', 'safest', 'number-one', 'award-winning', 'world-class', 'unbeatable', 'unmatched', 'unrivalled',
  'unrivaled', 'half', 'double', 'twice', 'triple', 'thrice',
])

/**
 * Review round 3, finding 5 — one spelling of a claim on BOTH sides (the draft's words and the
 * article's): case aside, every apostrophe the same, a possessive "'s" off, quotation marks gone. So
 * "Oiltek's" matches "Oiltek’s" and "Oiltek", and "I'm" matches "I’m".
 */
function claimText(value: string): string {
  return value
    .toLocaleLowerCase()
    .replace(/[‘’`´]/g, "'")
    .replace(/'s\b/g, '')
    .replace(/["“”«»']/g, '')
}

/** A draft word with its surrounding punctuation trimmed; its apostrophes stay inside it. */
const claimToken = (word: string): string => word.replace(/^[^\p{L}\p{N}$£€]+|[^\p{L}\p{N}%]+$/gu, '')

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * ENG-893 — does the evidence (already `claimText`-spelled) contain this claim as a WHOLE token? Never
 * inside a longer word or number: "3" is not in "2023" or "3.5", and "Bursa" is not in "Bursary".
 */
function evidenceHasClaim(evidence: string, claim: string): boolean {
  const needle = claimText(claim)
  if (!needle) return true
  return new RegExp(`(?<![\\p{L}\\p{N}]|\\p{N}[.,])${escapeRegExp(needle)}(?![\\p{L}\\p{N}]|[.,]\\p{N})`, 'u').test(evidence)
}

/** ENG-1651 — an opening quotation mark: at a line start, or after a space, bracket, dash or comma. */
const OPENING_QUOTE = /(^|[\s([{—–,:;])["“«‘]+(?=[\p{L}\p{N}])/gu
/** An invisible mark (U+2063) left on the word a quotation opens; `claimToken` trims it. */
const QUOTE_OPENS = String.fromCharCode(0x2063)

/**
 * ENG-890 review, finding 12 (round 2, finding 6) — the specific claims (a figure, a name, a date)
 * the operator's DRAFT makes that the research article does not contain. Read from the draft itself,
 * never from rewritten slide text, and once per deck (round 3, finding 15). The deck keeps their
 * lines as written; each slide that carries one of these records `operator_claim_unsupported` so a
 * reviewer checks it. Only these three kinds of claim — a general sentence ("a local business that
 * survived the grind") is theirs to say, and "I'm" / "I've" are never a name. A word of scale
 * ("hundreds") counts as a figure (ENG-893).
 */
export function operatorClaimsUnsupported(operatorCopy: string | undefined, article: string): string[] {
  if (!operatorCopy?.trim()) return []
  const haystack = claimText(article)
  const claims: string[] = []
  for (const line of operatorCopy.split(/\n+/)) {
    // ENG-1651 — the word an opening quotation mark opens keeps a mark (QUOTE_OPENS) after the quotes go.
    const raw = line.replace(OPENING_QUOTE, `$1 ${QUOTE_OPENS}`).replace(/["“”«»]/g, ' ').split(/\s+/).filter(Boolean)
    raw.forEach((word, index) => {
      const token = claimToken(word)
      if (!token) return
      const sentenceStart = index === 0 || /[.!?:—–-]$/.test(raw[index - 1])
      const figure = /\d/.test(token) || SCALE_WORD.test(token) || MARKETING_CLAIM_WORDS.has(token.toLocaleLowerCase())
      const date = MONTH.test(token) && /^\p{Lu}/u.test(token)
      const pronoun = /^i(?:['’`´]\p{L}+)?$/iu.test(token)
      const lower = token.toLocaleLowerCase()
      // ENG-1651 — an interjection opening a quote is no name: "Okay" in 'and think, “Okay, maybe this
      // annual fee is doing something.”' (prod 25 Oct, e992a91d). Any other word opening a quote
      // ("Maybank pays…") is still a name to check.
      const quoteOpener = word.startsWith(QUOTE_OPENS) && QUOTE_OPENERS.has(lower)
      // ENG-1622 — an auxiliary verb is never a name. ENG-1651 — nor an everyday capitalised term ("Wi-Fi").
      const name = !sentenceStart && !quoteOpener && !pronoun && /^\p{Lu}/u.test(token) && token.length > 1
        && !FUNCTION_WORDS.has(lower) && !AUXILIARIES.has(lower) && !EVERYDAY_CAPITALISED.has(lower)
      if ((figure || date || name) && !evidenceHasClaim(haystack, token) && !claims.includes(token)) claims.push(token)
    })
  }
  // ENG-893 — every claim, never the first twelve: a claim cut from this list is never flagged,
  // never listed and never counted in the class. Bounded by the draft itself (6,000 characters).
  return claims
}

/** The draft's unsupported claims that this slide's text actually carries (whole word, same spelling rule). */
export function claimsCarriedBy(text: string, claims: readonly string[]): string[] {
  const words = new Set(text.split(/\s+/).map((word) => claimText(claimToken(word))).filter(Boolean))
  return claims.filter((claim) => words.has(claimText(claim)))
}

// ── Storyboard beats (RC4) ───────────────────────────────────────────────────────────────────────

const BEAT_MAX_CHARS = 240

function beatString(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
}

/**
 * The storyboard's own beat for each slide POSITION (index 0 = slide 1): its section name and what it
 * says. The storyboard asks for `graphic_structure.slides_or_sections[]` (`slide_number`,
 * `section_name`, `headline`, `body_text`, `purpose`); a model that writes `slides` is read the same
 * way. A section is placed by its own `slide_number` when it has one, else by its order. A position
 * no section names stays empty and takes its generic job — so a storyboard planned for a different
 * slide count lends only the beats it actually numbered, and the rest fall back.
 */
export function extractStoryboardBeats(storyboard: unknown, maxSlides = 20): Array<string | undefined> {
  const record = storyboard && typeof storyboard === 'object' && !Array.isArray(storyboard)
    ? storyboard as Record<string, unknown>
    : null
  const structure = record?.graphic_structure && typeof record.graphic_structure === 'object'
    ? record.graphic_structure as Record<string, unknown>
    : null
  const raw = structure?.slides_or_sections ?? structure?.slides
  if (!Array.isArray(raw)) return []
  const beats: Array<string | undefined> = []
  raw.slice(0, 20).forEach((entry, index) => {
    if (!entry || typeof entry !== 'object') return
    const slide = entry as Record<string, unknown>
    const numbered = Number(slide.slide_number)
    const position = Number.isInteger(numbered) && numbered >= 1 ? numbered : index + 1
    if (position > maxSlides || beats[position - 1]) return
    const name = beatString(slide.section_name ?? slide.role ?? slide.name)
    const what = beatString(slide.purpose ?? slide.beat ?? slide.headline)
    const detail = beatString(slide.body_text ?? slide.body)
    const text = [name, [what, detail].filter(Boolean).join(' — ')].filter(Boolean).join(': ')
    if (!text) return
    beats[position - 1] = text.length > BEAT_MAX_CHARS ? `${text.slice(0, BEAT_MAX_CHARS - 1).trimEnd()}…` : text
  })
  return Array.from({ length: beats.length }, (_, index) => beats[index])
}

/**
 * PR #1254 review, round 2 finding 3 (round 3, finding 7) — a storyboard beat that is a call to action,
 * never a story beat: one LABELLED as one ("CTA: …", "Outro: …", "End card: …", "Engagement
 * question: …"), or an imperative addressed to the reader ("follow us / for more", "Follow Torchlight 10
 * for…", "save this", "share this / with", "save and share", "like and share", "comment below / your",
 * "subscribe to our", "link in bio", "DM us", "tell us", "tag a friend"). A story beat that uses one of
 * those words is not one: "Like its peers…", "Regulatory sign-off…", "Retail investors subscribe 3.2
 * times", "Comment from the CEO…", "Share of market: 26%", "Follow the money…".
 */
const CALL_TO_ACTION_BEAT: readonly RegExp[] = [
  /^\s*(?:cta|call[\s-]to[\s-]action|outro|end\s+card|engagement(?:\s+(?:question|prompt|hook))?)\s*(?::|—|–|-\s|$)/i,
  /\bfollow\s+(?:us|along|for\s+more|@)/i,
  // "Follow Torchlight 10 for…": a NAME after it (case-sensitive), never "Follow the money for…".
  /^\s*[Ff]ollow\s+[A-Z@][\w@.]*\s+(?:[A-Z@\d][\w@.]*\s+){0,2}for\b/,
  /\b(?:save|share)\s+(?:this|it|the\s+post|with\s+(?:a|your|someone|friends))\b|\b(?:save|like)\s+and\s+share\b/i,
  /\bcomment\s+(?:below|your|with\s+your)\b|\bin\s+the\s+comments\b/i,
  /\bsubscribe\s+(?:to\s+(?:our|us)|now|for\s+more)\b/i,
  /\blink\s+in\s+(?:the\s+)?bio\b|\b(?:dm|direct\s+message)\s+(?:us|me)\b|\btell\s+us\b|\blet\s+us\s+know\b|\btag\s+(?:a\s+friend|someone|us)\b/i,
]

/** Is this storyboard beat a call to action rather than a beat of the story? */
export function isCallToActionBeat(beat: string): boolean {
  return CALL_TO_ACTION_BEAT.some((pattern) => pattern.test(beat))
}

/**
 * PR #1254 review, findings 8 and 9 — the beats for the STORY slides, placed 1:1 by slide number as
 * `extractStoryboardBeats` places them: never moved, never dropped (round 3, finding 6 — a storyboard
 * that planned 7 sections for 5 slides keeps slide 5's own beat). A deck that closes on a call to action
 * (the brand end card, or the style's CTA closer, `reservedLastSlide`) has one story slide fewer than
 * slides, and the CTA slide never takes a beat; the storyboard is told so (round 2, finding 10). The
 * one exception is the LEGACY storyboard of such a deck — planned before it was told, one beat for
 * every slide: its last beat, the story's ending, moves to the last story slide, unless it is itself a
 * call to action (round 2, finding 3).
 */
export function extractStoryBeats(
  storyboard: unknown,
  storySlides: number,
  options: { reservedLastSlide?: boolean } = {},
): Array<string | undefined> {
  const planned = extractStoryboardBeats(storyboard)
  const beats = planned.slice(0, Math.max(0, storySlides))
  if (!options.reservedLastSlide || storySlides < 2 || planned.length !== storySlides + 1) return beats
  const ending = planned[storySlides]
  if (ending && !isCallToActionBeat(ending)) beats[storySlides - 1] = ending
  return beats
}

// ── The persisted policy (review finding 15) ─────────────────────────────────────────────────────

/**
 * The policy as `carousel_copy.copy_meaning` stores it: resolved ONCE by the deck pass and read back
 * by the layered render and its fallback compose, so a re-render cannot undo the slots the deck pass
 * opened or check the cover against different topic texts. The operator's draft is not duplicated
 * here; it is read from the run's `format_intent`.
 */
export function serializeCarouselCopyMeaning(meaning: CarouselCopyMeaningPolicy): Record<string, unknown> {
  return {
    version: 1,
    totalSlides: meaning.totalSlides,
    endCard: meaning.endCard === true,
    painted: meaning.painted === true,
    ...(meaning.plannedHeadline ? { plannedHeadline: meaning.plannedHeadline.slice(0, 400) } : {}),
    topicTexts: (meaning.topicTexts ?? []).slice(0, 2).map((text) => text.slice(0, 400)),
    ...(meaning.language ? { language: meaning.language.slice(0, 16) } : {}),
    ...(typeof meaning.closesOnCallToAction === 'boolean' ? { closesOnCallToAction: meaning.closesOnCallToAction } : {}),
    // ENG-890 follow-up — stored even when empty: a deck with none is not a deck stored before them.
    ...(meaning.sourceNames ? { sourceNames: cleanSourceNames(meaning.sourceNames) } : {}),
    ...(meaning.exactCopy === true ? { exactCopy: true } : {}),
    ...(meaning.closing ? { closing: meaning.closing } : {}),
    ...(meaning.closing === 'product' && meaning.closingProduct ? { closingProduct: meaning.closingProduct } : {}),
    ...(meaning.closing === 'as_written' && meaning.closingText ? { closingText: meaning.closingText } : {}),
  }
}

/** ENG-2330 — the stored closing, read back; anything off-shape is none (the deck then ends as any other). */
function readClosing(record: Record<string, unknown>): Pick<CarouselCopyMeaningPolicy, 'closing' | 'closingProduct' | 'closingText'> {
  const { closing } = record
  if (closing === 'follow' || closing === 'story') return { closing }
  if (closing === 'as_written') return { closing, ...(typeof record.closingText === 'string' ? { closingText: record.closingText.slice(0, 300) } : {}) }
  if (closing !== 'product') return {}
  const photo = record.closingProduct as Record<string, unknown> | undefined
  const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '')
  const labelWords = Array.isArray(photo?.labelWords) ? photo.labelWords.filter((word): word is string => typeof word === 'string').slice(0, 12) : []
  return {
    closing,
    ...(typeof photo?.assetId === 'string' && typeof photo.product === 'string'
      ? { closingProduct: { assetId: photo.assetId, product: text(photo.product, 120), why: text(photo.why, 140), ...(labelWords.length > 0 ? { labelWords } : {}) } }
      : {}),
  }
}

/** Stored source names, bounded: strings only, trimmed, at most {@link CAROUSEL_SOURCE_NAMES_MAX}. */
function cleanSourceNames(raw: readonly unknown[]): string[] {
  return raw
    .filter((name): name is string => typeof name === 'string' && name.trim().length >= 3)
    .map((name) => name.trim().slice(0, SOURCE_NAME_MAX_CHARS))
    .slice(0, CAROUSEL_SOURCE_NAMES_MAX)
}

/**
 * `carousel_copy.copy_meaning`, validated and clamped — `carousel_copy` is edited from the browser,
 * so nothing is trusted as stored. Undefined when absent or unusable (a deck made before ENG-890);
 * the caller then builds one from the run.
 */
export function readCarouselCopyMeaning(
  raw: unknown,
  totalSlides: number,
  /**
   * PR #1254 review, round 2 finding 11 — the saved `copy_policy.archetype_role` of the deck's last
   * slide as it is NOW. It decides whether the deck closes on a call to action, before the stored
   * deck-level flag and long before a render-time profile that may have changed since.
   */
  lastSlideSavedRole?: unknown,
): CarouselCopyMeaningPolicy | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  if (record.version !== 1) return undefined
  const planned = typeof record.plannedHeadline === 'string'
    ? record.plannedHeadline.replace(/\s+/g, ' ').trim().slice(0, 400)
    : ''
  const topics = Array.isArray(record.topicTexts)
    ? record.topicTexts
      .filter((text): text is string => typeof text === 'string' && text.trim().length > 0)
      .slice(0, 2)
      .map((text) => text.trim().slice(0, 400))
    : []
  const language = typeof record.language === 'string' && /^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/i.test(record.language.trim())
    ? record.language.trim()
    : ''
  // ENG-890 follow-up — absent on a deck stored before the source names were: the caller then reads
  // them from the article's sources (`carouselSourceNames`), which is where the deck pass read them.
  const sourceNames = Array.isArray(record.sourceNames) ? cleanSourceNames(record.sourceNames) : undefined
  const endCard = record.endCard === true && totalSlides >= 2
  const closing = readClosing(record)
  // ENG-2330 — a product brand's deck whose last slide is a story or the request's own closes on no call to action,
  // whatever layout its style ends with.
  const closesOnCallToAction = closing.closing === 'story' || closing.closing === 'as_written' ? false : typeof lastSlideSavedRole === 'string'
    ? endCard || (lastSlideSavedRole === 'close_cta' && totalSlides >= 3)
    : typeof record.closesOnCallToAction === 'boolean' ? record.closesOnCallToAction : undefined
  return {
    // The deck as it is now: a slide removed since then changes the count.
    totalSlides,
    endCard,
    painted: record.painted === true,
    ...(planned ? { plannedHeadline: planned } : {}),
    topicTexts: topics,
    ...(language ? { language } : {}),
    ...(closesOnCallToAction === undefined ? {} : { closesOnCallToAction }),
    ...(sourceNames ? { sourceNames } : {}),
    ...(record.exactCopy === true ? { exactCopy: true } : {}),
    ...closing,
  }
}
