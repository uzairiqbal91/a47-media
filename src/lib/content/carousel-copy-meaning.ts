import { ruleFor } from '@/lib/content/slop/rules'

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

/** Is this position the brand end card (or any closing call-to-action slide)? */
export function isCarouselEndCardSlide(
  slide: { position: number; styleArchetypeRole?: string },
  meaning: Pick<CarouselCopyMeaningPolicy, 'totalSlides' | 'endCard'>,
): boolean {
  if (slide.styleArchetypeRole === 'close_cta') return true
  return meaning.endCard === true && meaning.totalSlides >= 2 && slide.position === meaning.totalSlides
}

/** A story slide: not the cover, not the close, not a call-to-action / end card. */
export function isCarouselStorySlide(
  slide: { position: number; kind: string; styleArchetypeRole?: string },
  meaning: Pick<CarouselCopyMeaningPolicy, 'totalSlides' | 'endCard'>,
): boolean {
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
 * available sources" (report, excerpt, article, material, information, data), "the research", and
 * "the sources we were given". A bare "the report", "the audit report" or "Sources did not say
 * when…" is how news reports what somebody else's document or informants did not say — news, not a
 * caveat. So is "The company statement did not say how many jobs will be cut".
 */
const OUR_NOUN = '(?:sources?|reports?|excerpts?|articles?|materials?|information|data)'
const OUR_MATERIALS = `(?:the\\s+(?:supplied|provided|available)\\s+${OUR_NOUN}|the\\s+research(?:\\s+${OUR_NOUN})?|the\\s+${OUR_NOUN}\\s+(?:we|I)\\s+(?:were\\s+|was\\s+)?(?:given|provided|supplied))`
const META_VERB = '(?:say|state|establish|specify|identify|quantify|confirm|show|explain|detail|reveal|indicate|address|mention|disclose|include|provide|give|clarify|name|break\\s+down)'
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
 * that X" is their clause, and theirs to report.
 */
export function caveatClauses(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\s*;\s*|\s+[—–]\s+|,?\s+(?=(?:but|although|though|whereas)\s)|,\s*(?=(?:yet|while|so)\s)|,?\s+(?=(?:whose|which)\s)/i)
    .map((clause) => clause.trim())
    .filter(Boolean)
}

function isWriterHedgeClause(clause: string, cover: boolean): boolean {
  if (cover && COVER_ABSENCE_PATTERNS.some((pattern) => pattern.test(clause))) return true
  if (!WRITER_HEDGE_PATTERNS.some((pattern) => pattern.test(clause))) return false
  return cover || !isAttributed(clause)
}

/**
 * RC5 — a slide spent on what our sources do not say ("The supplied report does not establish
 * whether…", n=27's shape). 17 of 184 slides after #1222 against 4 of 1,086 before; the owner reads them as "not
 * really saying anything".
 *
 * ENG-890 follow-up — and a slide spent on the writer's own hedge (`WRITER_HEDGE_PATTERNS`). With
 * `cover`, the stricter cover rule: an absence of any kind, attributed or not (`COVER_ABSENCE_PATTERNS`).
 */
export function isCaveatCopy(text: string, options: { cover?: boolean } = {}): boolean {
  if (!text?.trim()) return false
  if (CAVEAT_PATTERNS.some((pattern) => pattern.test(text))) return true
  return caveatClauses(text).some((clause) => isWriterHedgeClause(clause, options.cover === true))
}

/**
 * ENG-890 follow-up — the cover's last resort when no rewrite could take its caveat out: the claims
 * it makes with the caveat clauses cut ("Bursa Malaysia-listed Top Glove reports higher profits, but
 * capacity use is not quantified" → "Bursa Malaysia-listed Top Glove reports higher profits"). Null
 * when nothing that stands alone is left — the caller then keeps the copy and records the note,
 * because a headline invented without the article is worse than a flagged one.
 */
export function coverHeadlineWithoutCaveat(headline: string, meaning?: Pick<CarouselCopyMeaningPolicy, 'language'>): string | null {
  const clauses = caveatClauses(headline)
  if (clauses.length < 2) return null
  // Cut the ORIGINAL at the first caveat clause, so the punctuation between the kept clauses survives.
  let cursor = 0
  let cut = -1
  for (const clause of clauses) {
    const start = headline.indexOf(clause, cursor)
    if (start === -1) return null
    if (isWriterHedgeClause(clause, true) || CAVEAT_PATTERNS.some((pattern) => pattern.test(clause))) {
      cut = start
      break
    }
    cursor = start + clause.length
  }
  if (cut <= 0) return null
  const candidate = headline.slice(0, cut).replace(/[\s,;:—–-]+$/u, '').trim()
  if (!candidate || isCaveatCopy(candidate, { cover: true })) return null
  return coverHeadlineStandsAlone(candidate, meaning) ? candidate : null
}

/**
 * The spans a text sets in quotation marks: “…”, "…", «…», and ‘…’. A single curly quote opens only
 * at the start of a word and closes only where no letter follows it, so the apostrophes in "don’t"
 * and "’90s" are never read as quotes.
 */
function quotedSpans(text: string): string[] {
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
const OPERATOR_WORDS_FIELDS: readonly OperatorWordsField[] = ['headline', 'body', 'secondaryBody']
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

/** Was this field marked as the operator's own words when the slide was built? */
export function isOperatorWordsField(
  meaning: Pick<CarouselCopyMeaningPolicy, 'operatorFields'> | undefined,
  field: OperatorWordsField,
): boolean {
  return meaning?.operatorFields?.includes(field) === true
}

/** `copy_policy.operator_fields` as stored, validated: `carousel_copy` is edited from the browser. */
export function readOperatorWordFields(raw: unknown): OperatorWordsField[] {
  if (!Array.isArray(raw)) return []
  return OPERATOR_WORDS_FIELDS.filter((field) => raw.includes(field))
}

const MONTH = /^(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)$/i

/**
 * ENG-893 — a figure written as a word of scale ("employs hundreds of people", "two million
 * customers") is as specific a claim as "300". A small spelled-out number ("three listed companies",
 * "one of these companies") is left alone: it is how a story talks, not a statistic.
 */
const SCALE_WORD = /^(?:dozens|hundreds|thousands|millions|billions|hundred|thousand|million|billion|trillion)$/i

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
    const raw = line.replace(/["“”«»]/g, ' ').split(/\s+/).filter(Boolean)
    raw.forEach((word, index) => {
      const token = claimToken(word)
      if (!token) return
      const sentenceStart = index === 0 || /[.!?:—–-]$/.test(raw[index - 1])
      const figure = /\d/.test(token) || SCALE_WORD.test(token)
      const date = MONTH.test(token) && /^\p{Lu}/u.test(token)
      const pronoun = /^i(?:['’`´]\p{L}+)?$/iu.test(token)
      const name = !sentenceStart && !pronoun && /^\p{Lu}/u.test(token) && token.length > 1
        && !FUNCTION_WORDS.has(token.toLocaleLowerCase())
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
  }
}

/**
 * `carousel_copy.copy_meaning`, validated and clamped — `carousel_copy` is edited from the browser,
 * so nothing is trusted as stored. Undefined when absent or unusable (a deck made before ENG-890);
 * the caller then builds one from the run.
 */
export function readCarouselCopyMeaning(raw: unknown, totalSlides: number): CarouselCopyMeaningPolicy | undefined {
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
  return {
    // The deck as it is now: a slide removed since then changes the count.
    totalSlides,
    endCard: record.endCard === true && totalSlides >= 2,
    painted: record.painted === true,
    ...(planned ? { plannedHeadline: planned } : {}),
    topicTexts: topics,
    ...(language ? { language } : {}),
  }
}
