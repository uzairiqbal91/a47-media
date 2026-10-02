import { OPERATOR_COPY_SOURCE_TYPE } from '@/lib/content/content-class'
import { isFunctionWord, operatorClaimsUnsupported, passageWords, wordsSharedWith } from '@/lib/content/carousel-copy-meaning'
import { nameClaims, readClaimList, readOwnCopyClaims } from '@/lib/content/own-copy-claims'
import { readOperatorCopy } from '@/lib/content/format-intent'
import type { Source } from '@/lib/content/sources'

/**
 * ENG-893 — a carousel made from the client's OWN copy: their storytelling / opinion draft.
 *
 * Andre, 29 Sep (final): "Make it; back up facts where possible." Such a piece is always made from
 * the operator's draft. Research only backs up the draft's factual claims: the sources it finds are
 * cited, a claim none of them supports is flagged for the reviewer (never removed), and pure opinion
 * needs no source at all.
 *
 * The draft is grounded as an ordinary `news` row that the SERVER creates (`source_type =
 * 'operator_copy'`), so every existing article path — angles, storyboard, writer, `runs.news_id`,
 * the class derivation — carries it without a second generation mechanism. Its body is the draft
 * plus the supporting research; `article_detail_json.own_copy` keeps the two apart, because a claim
 * must be checked against the RESEARCH, never against the draft that makes it.
 */

/** The supporting research kept on the grounding article (a research article is ~4k characters). */
export const OWN_COPY_SUPPORT_MAX_CHARS = 8_000
const OWN_COPY_TITLE_MAX_CHARS = 120
const OWN_COPY_SUMMARY_MAX_CHARS = 400

export const NO_SUPPORT_NOTE =
  'Research found no source for this draft\'s factual claims. It is the brand\'s own copy: keep the '
  + 'operator\'s lines as written. A reviewer checks every specific claim before it can publish.'

/** A consecutive run of this many words shared with the draft is the draft, wherever it appears. */
const DRAFT_RUN_WORDS = 5

/**
 * The operator's words for a request with their pasted draft taken out: what they asked FOR, never
 * what their copy says. A press release that reads "In our view…" is not the operator asking for an
 * opinion piece.
 */
export function withoutDraft(text: string, draft: string | null | undefined): string {
  if (!draft?.trim()) return text
  const { words, shared } = wordsSharedWith(text, draft, DRAFT_RUN_WORDS)
  // Review round 3, finding 6 — the operator's own text is kept as they wrote it (its punctuation marks
  // where a "don't" stops applying); only the draft's words are cut out of it.
  const raw = [...text.matchAll(RAW_WORD)]
  if (raw.length !== words.length) return words.filter((_, index) => !shared[index]).join(' ')
  let kept = ''
  let from = 0
  raw.forEach((match, index) => {
    if (!shared[index]) return
    kept += text.slice(from, match.index)
    from = (match.index ?? 0) + match[0].length
  })
  return kept + text.slice(from)
}

/** One of `passageWords`' words as it stands in the raw text (quotes inside a word do not split it). */
const RAW_WORD = /[\p{L}\p{N}%$£€](?:[\p{L}\p{N}%$£€“”"«»‘’'`´]*[\p{L}\p{N}%$£€])?/gu

/**
 * Did someone ask for a piece in their own voice — a story, an opinion, their own experience — rather
 * than a report? Explicit asks only: a bare "perspective" or "opinion" is not one. The ONE test: the
 * carousel writer's `asksForStorytelling` (ENG-890) reads it too. With `draft`, the draft's own words
 * are taken out first (see {@link withoutDraft}).
 */
export function asksForOwnCopyPiece(text: string | null | undefined, draft?: string | null): boolean {
  return askedPhrases(text, draft, STORY_ASK).some((negated) => !negated)
}

const STORY_ASK = /\bstory[\s-]?telling\b|\bstory[\s-]led\b|\bnarrative\b|\bpersonal (?:story|experience|take|view)\b|\bnot (?:a )?news(?: story)?\b|\bopinion[\s-](?:piece|post|carousel|column|led|based|centred|centered)\b|\b(?:my|our) (?:own )?(?:opinion|take|view|experience)\b|\bown experience\b|\bthought[\s-]leadership\b/gi
const REPORT_ASK = /\b(?:news|breaking)[\s-](?:carousel|post|piece|report|story|update|explainer|roundup)\b|\breport(?:ing)? (?:on|about)\b/gi

const OUTSIDE = String.raw`(?:external|outside|extra|additional|further|new|other|online|internet|web)`
const MATERIAL = String.raw`(?:figures|numbers|stats|statistics|data|copy|text|wording|information|info|material|content)`
const THEIRS = String.raw`(?:the|my|our|these|this|those|own|supplied|provided|pasted|given|above)`
/** "no research" counts only where it starts a clause or follows a joiner: "There's no research on it" is no instruction. */
const CLAUSE_START = String.raw`(?<=^|[.!?;:,()\n—–•*-]\s*|\b(?:and|or|also|please|just|but|so|with|plus|absolutely|strictly)\s+)`
const NEGATED_VERB = String.raw`\b(?:do\s+not|don['’]?t|dont|never)`
const SEP = String.raw`[\s:•*–—-]+`
const SEARCHING = String.raw`(?:research(?:ing)?|web[\s-]?search(?:es|ing)?|search(?:ing)?\s+(?:the\s+)?(?:web|internet|online)|brows(?:e|ing)\s+(?:the\s+)?(?:web|internet)|googl(?:e|ing))`
/**
 * ENG-977 — the operator keeping the piece to THEIR material: "no web search", "NO EXTERNAL RESEARCH",
 * "do not browse the web", "use only these numbers", "only my figures", "the only source of truth".
 * Like a story ask, it makes their pasted copy the piece: never a refusal that sends the model off to
 * research what they said not to. A figure no source backs is flagged for their reviewer
 * (`own_copy_unsupported`), never dropped. Plain "use this copy" / "from the text above" is NOT one
 * (review round 1): a news request or an edit is worded that way too.
 */
const OWN_MATERIAL_ASK = new RegExp([
  String.raw`${CLAUSE_START}no\s+(?:${OUTSIDE}\s+)*(?:research(?:ing)?|web[\s-]?search(?:es|ing)?|search(?:es|ing)?|browsing|googling)\b`,
  String.raw`${CLAUSE_START}no\s+(?:${OUTSIDE}\s+)+(?:information|info|sources|statistics|stats|data|facts|context)\b(?!\s+(?:was|were|is|are|has|have|had|exists?)\b)`,
  String.raw`\bno\s+need\s+to\s+(?:research|search|browse|google|look\s+(?:it|this|anything)\s+up)\b`,
  String.raw`${NEGATED_VERB}(?:${SEP}(?:do|doing|run|running|conduct|conducting|use|using|any|want|need|you|to|go))*${SEP}(?:${OUTSIDE}\s+)*${SEARCHING}\b`,
  String.raw`${NEGATED_VERB}(?:${SEP}(?:use|using|add|adding|cite|citing|any|bring|bringing|in))*${SEP}${OUTSIDE}\s+(?:sources|information|info|data|facts|research|statistics|stats|context)\b`,
  String.raw`\b(?:use|using|from|with|stick(?:ing)?\s+to|based\s+on|build(?:ing)?\s+(?:it\s+)?from)\s+only\s+(?:${THEIRS}\s+)*${MATERIAL}\b`,
  String.raw`\bonly\s+use\s+(?:${THEIRS}\s+)+${MATERIAL}\b`,
  String.raw`\b(?:use|using)\s+(?:the|my|our|these|this)\s+(?:own\s+)?${MATERIAL}(?:\s+(?:below|above|here|provided|supplied|given|pasted))?\s+only(?=\s*(?:[.!,;:\n)]|$))`,
  String.raw`\bonly\s+(?:my|our)\s+(?:own\s+)?${MATERIAL}(?=\s*(?:[.!,;:\n)]|$|please\b|pls\b))`,
  String.raw`\bstick(?:ing)?\s+to\s+(?:my|our|these|the\s+(?:supplied|provided|pasted|above))\s+(?:own\s+)?${MATERIAL}\b`,
  String.raw`\b(?:only|sole|single)\s+source\s+of\s+truth\b`,
].join('|'), 'gi')

/**
 * Review round 1 — an own-material phrase already carries its own "no": it is negated only by a "not /
 * don't / rather than" right before it ("not only my figures", "don't use only my copy"), never by an
 * unrelated "no" earlier in the clause ("no emojis and no web search").
 */
const OWN_MATERIAL_NEGATION = /\b(?:not|never|don['’]?t|dont|doesn['’]?t|isn['’]?t|shouldn['’]?t|won['’]?t|rather than|instead of)(?:\s+[\p{L}'’]+)?\s*$/iu

/**
 * Review round 1 — the operator ASKING us to research ("can you find sources?", "please research it")
 * outranks a sentence that only describes there being none. Round 2 — request forms only: a bare
 * "fact-check these figures" may be a bullet under "DO NOT:", and "we couldn't find sources" is a reason.
 */
const RESEARCH_ASK = /\b(?:please|pls|can\s+you|could\s+you|would\s+you)\s+(?:also\s+)?(?:research|fact[\s-]?check|find(?:\s+me)?\s+(?:sources|evidence)|look\s+(?:it|this|them)\s+up|search\s+(?:the\s+)?(?:web|internet|online|for\s+(?:sources|evidence|data|facts|figures|stats)))\b/gi

/**
 * Review round 3, finding 6 — "Don't make this an opinion piece or storytelling": an ask the operator
 * NEGATES is not their ask. A phrase is negated by a "not / no / don't / rather than / instead of…"
 * within the few words before it in the same clause, or by being listed ("…or storytelling") after a
 * phrase that was.
 */
const NEGATION_CUE = /\b(?:not|no|never|don['’]?t|dont|doesn['’]?t|isn['’]?t|shouldn['’]?t|won['’]?t|rather than|instead of|without)\b/i
const CLAUSE_BREAK = /[.!?;:,()\n—–]|\bbut\b/i
const NEGATION_WINDOW_WORDS = 6
const LIST_JOINER = /^\s*,?\s*(?:(?:or|nor|and)\s+)?(?:(?:an?|the)\s+)?$/i

/**
 * Each ask phrase found in the operator's words (the draft taken out), and whether they negated it.
 * ENG-890 follow-up — exported for the background guard, which passes its own wider `negation` cue
 * ("skip the history", "leave out the backstory"); every own-copy caller keeps {@link NEGATION_CUE}.
 */
export function askedPhrases(
  text: string | null | undefined,
  draft: string | null | undefined,
  pattern: RegExp,
  negation: RegExp = NEGATION_CUE,
): boolean[] {
  if (!text) return []
  const words = withoutDraft(text, draft)
  const found: boolean[] = []
  let previousEnd = -1
  for (const match of words.matchAll(pattern)) {
    const start = match.index ?? 0
    const clause = words.slice(0, start).split(CLAUSE_BREAK).pop() ?? ''
    const window = clause.trim().split(/\s+/).slice(-NEGATION_WINDOW_WORDS).join(' ')
    const listedAfterNegated = previousEnd >= 0 && found[found.length - 1] === true && LIST_JOINER.test(words.slice(previousEnd, start))
    found.push(listedAfterNegated || negation.test(window))
    previousEnd = start + match[0].length
  }
  return found
}

/**
 * ENG-893 — an explicit ask for a REPORT ("a news carousel", "report on…"), never "not a news story".
 * It settles a request whose turns disagree: the newest explicit ask governs.
 */
export function asksForReport(text: string | null | undefined, draft?: string | null): boolean {
  return askedPhrases(text, draft, REPORT_ASK).some((negated) => !negated)
}

export type OwnCopyAsk = 'story' | 'report'

/**
 * What ONE of the operator's texts explicitly asks for, if anything: a story ask, or (ENG-977) an ask to
 * use only their own material, that they did not negate; else a report ask. A text whose story asks are
 * ALL negated ("don't make this storytelling") is an explicit no to their own-copy piece, so it counts
 * as a report ask even with no report phrase in it. An explicit "only my figures / no web search"
 * outranks both: with research ruled out, their material is the only way the piece gets made ("not
 * storytelling, a news carousel, only my figures, no web search").
 */
export function ownCopyAsk(text: string | null | undefined, draft?: string | null): OwnCopyAsk | null {
  const story = askedPhrases(text, draft, STORY_ASK)
  const asksResearch = askedPhrases(text, draft, RESEARCH_ASK).some((negated) => !negated)
  // A negated own-material phrase ("not only my figures") asks for nothing either way.
  const material = asksResearch ? [] : askedPhrases(text, draft, OWN_MATERIAL_ASK, OWN_MATERIAL_NEGATION)
  if ([...story, ...material].some((negated) => !negated)) return 'story'
  if (story.length > 0 || asksForReport(text, draft)) return 'report'
  return null
}

/**
 * ENG-893 — did the operator ask for their own story / opinion / experience (or, ENG-977, to use only
 * their own material: "only my figures, no web search")? Their words are read
 * NEWEST FIRST (the answers they just gave, this turn's message, the request's earlier turns, the
 * message that carries the draft), each with the draft taken out; the first that asks for a story or
 * a report decides. So "storytelling" in turn 1 is still the ask at "go ahead" in turn 3, and "now a
 * news carousel from this press release" overrides it. Null when none of them asks either.
 */
export function ownCopyAskedFor(newestFirst: readonly string[], draft: string | null): OwnCopyAsk | null {
  for (const text of newestFirst) {
    const ask = ownCopyAsk(text, draft)
    if (ask) return ask
  }
  return null
}

/** Room for the draft's own light tidying (a typo, a dropped line). */
const OWN_WORDS_COVERAGE = 0.8

/**
 * Is `operatorCopy` the operator's OWN words — found, run for run, in what they themselves wrote
 * (server-read `agent_tasks` messages, whole, never a tool argument)?
 *
 * This is what stops a page read during research from talking the model into passing "operator copy"
 * to turn a sourced report into unsourced opinion: the model can put anything in `operator_copy`, but
 * only the operator can put words in their own messages. Measured as the share of the copy's words
 * inside a five-word run the operator also wrote (the copy's whole length when it is shorter).
 */
export function operatorCopyIsOperatorsOwn(operatorCopy: string | null | undefined, operatorWords: string | null | undefined): boolean {
  if (!operatorCopy?.trim() || !operatorWords?.trim()) return false
  const length = passageWords(operatorCopy).length
  if (length === 0) return false
  const { shared } = wordsSharedWith(operatorCopy, operatorWords, Math.min(DRAFT_RUN_WORDS, length))
  return shared.filter(Boolean).length / length >= OWN_WORDS_COVERAGE
}

/** How many of the copy's words the text shares, in runs of five or more. */
export function sharedDraftWords(operatorCopy: string, text: string): number {
  return wordsSharedWith(operatorCopy, text, DRAFT_RUN_WORDS).shared.filter(Boolean).length
}

/** A real draft is at least this long… */
export const OWN_COPY_MIN_WORDS = 40
/** …or at least this many sentences (a line of copy counts as one). */
export const OWN_COPY_MIN_SENTENCES = 3

const REQUEST_OPENING = /^(?:(?:please|pls|can you|could you|would you|hey|hi)[,\s]+)*(?:make|create|write|build|generate|design|produce|turn|draft|prepare|give me)\b/i
const REQUEST_WANT = /^(?:i|we)(?:['’]d| would)?\s+(?:want|like|need)\b/i
const DELIVERABLE = /\b(?:carousel|slides?|post|deck|piece|caption|thread|reel)\b/i

/**
 * Is this the text of a post — a draft — or something else passed as one? A one-line request is not
 * a draft, and neither is copy that opens by asking us to make something. Null when it is a draft.
 */
export function ownCopyDraftProblem(operatorCopy: string | null | undefined): 'too_short' | 'a_request' | null {
  const text = operatorCopy?.trim() ?? ''
  const sentences = text.split(/(?<=[.!?…])\s+|\n+/).filter((sentence) => passageWords(sentence).length >= 2)
  if (passageWords(text).length < OWN_COPY_MIN_WORDS && sentences.length < OWN_COPY_MIN_SENTENCES) return 'too_short'
  const opening = sentences[0]?.trim() ?? ''
  if ((REQUEST_OPENING.test(opening) || REQUEST_WANT.test(opening)) && DELIVERABLE.test(opening)) return 'a_request'
  return null
}

/** A line that opens a slide: "SLIDE 3", "Slide 3:", "**Slide 3 — Hook**", "## Slide 3/11", "[Slide 3]", "📌 Slide 3". */
const SLIDE_MARKER = /^[^\p{L}\p{N}\n]*slide\s*#?\s*(\d{1,2})(?!\d)(?:\s*(?:\/|of)\s*(\d{1,2}))?\b/gimu
/** A paragraph that opens with its own number: "3. …", "3) …", "**3.** …", "3/ …", "3/11 …". */
const NUMBERED_PARAGRAPH = /^[^\p{L}\p{N}\n]*(\d{1,2})\**(?:\s*\/\s*\d{1,2}|[.):/])\**\s/u
/** A line that is only a break: "---", "***", "___". */
const BREAK_LINE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/mu
/** The line that opens the post's caption ("CAPTION", "Caption: …", "Instagram caption —"): no slide follows it. */
const CAPTION_LINE = /^[^\p{L}\p{N}\n]*(?:(?:instagram|linkedin|post)\s+)?(?:caption|post text|post copy)\s*(?::|[—–-]|$)/imu

/**
 * ENG-974 — how many slides the operator's own copy lays out, or null when it does not say. Their
 * copy decides the count, never the style set (prod run 872c5653: eleven slides of copy against a
 * ten-slide set failed, then lost a slide). Read up to the caption only: nothing after it is a slide.
 *
 * In order of how plainly the copy says it:
 *   1. "Slide N" markers at the start of a line (two or more, rising): the highest N. Copy that marks
 *      only some slides ("Slide 1 … Slide 4 … Slide 7", asked for as seven) still has N slides — but a
 *      highest N far past the markers found ("Slide 1, Slide 2 … Slide 12 of our series") says
 *      nothing, and neither do markers out of order.
 *   2. Paragraphs numbered 1, 2, 3 … N in order, the copy opening on "1": N. A list inside one slide
 *      sits in one paragraph, and a list after an opening line is that slide's list, not the slides.
 *   3. Blocks between break lines ("---"): their number.
 * A draft of plain paragraphs has no stated count: null, and the requested or default count stands.
 */
export function ownCopySlideCount(operatorCopy: string | null | undefined): number | null {
  const full = operatorCopy?.replace(/\r\n?/g, '\n') ?? ''
  // A caption pasted ABOVE the slides is not where they end: cut at the first caption after a marker.
  const firstMarker = full.search(new RegExp(SLIDE_MARKER.source, 'imu'))
  const caption = [...full.matchAll(new RegExp(CAPTION_LINE.source, 'gimu'))].find((match) => (match.index ?? 0) > firstMarker)
  const text = caption ? full.slice(0, caption.index) : full

  const markers = [...text.matchAll(SLIDE_MARKER)]
  // "Slide 1 text: …" then "Slide 1 visual: …" is one slide.
  const marked = markers.map((match) => Number(match[1])).filter((n, index, all) => index === 0 || n !== all[index - 1])
  if (marked.length >= 2) {
    const rising = marked.every((n, index) => n >= 1 && (index === 0 || n > marked[index - 1]))
    const highest = marked[marked.length - 1]
    // "Slide 2 of 8" on every marker states the total outright.
    const totals = new Set(markers.map((match) => match[2]))
    const total = totals.size === 1 ? Number([...totals][0]) : NaN
    if (rising && total >= highest) return total
    return rising && highest <= marked.length * 2 + 1 ? highest : null
  }

  const paragraphs = text.split(/\n\s*\n/).map((paragraph) => paragraph.trim()).filter(Boolean)
  const numbers = paragraphs.map((paragraph) => NUMBERED_PARAGRAPH.exec(paragraph)?.[1]).filter((n): n is string => n !== undefined).map(Number)
  if (numbers.length >= 2 && NUMBERED_PARAGRAPH.test(paragraphs[0]) && numbers.every((n, index) => n === index + 1)) return numbers.length

  if (!BREAK_LINE.test(text)) return null
  const blocks = text.split(new RegExp(BREAK_LINE.source, 'gmu')).map((block) => block.trim()).filter(Boolean)
  return blocks.length >= 2 ? blocks.length : null
}

function clip(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length <= maxChars ? clean : `${clean.slice(0, maxChars - 1).trimEnd()}…`
}

/** Long words too common to say what a draft is about. */
const GENERIC_WORDS = new Set([
  'people', 'because', 'business', 'businesses', 'company', 'companies', 'should', 'through', 'around',
  'before', 'another', 'something', 'everyone', 'everything', 'really', 'things', 'little', 'better',
  'always', 'without', 'actually', 'someone', 'nothing', 'anything', 'across', 'within',
])

interface DraftToken {
  /** As `passageWords` spells it: lowercase, apostrophes and quotation marks gone. */
  word: string
  /** Capitalised and not opening a sentence: a name (the claim check's own rule). */
  name: boolean
}

/** The draft's words in order, each marked when it is a name. */
function draftTokens(text: string): DraftToken[] {
  const tokens: DraftToken[] = []
  for (const line of text.split(/\n+/)) {
    const raw = line.replace(/["“”«»]/g, ' ').split(/\s+/).filter(Boolean)
    raw.forEach((piece, index) => {
      const word = passageWords(piece)[0]
      if (!word) return
      const trimmed = piece.replace(/^[^\p{L}\p{N}]+/u, '')
      const sentenceStart = index === 0 || /[.!?:—–-]$/.test(raw[index - 1])
      const pronoun = /^i(?:['’`´]\p{L}+)?$/iu.test(trimmed)
      tokens.push({
        word,
        name: !sentenceStart && !pronoun && /^\p{Lu}/u.test(trimmed) && word.length > 1 && !isFunctionWord(word),
      })
    })
  }
  return tokens
}

function mostFrequent(keys: readonly string[]): string[] {
  const counts = new Map<string, number>()
  const order: string[] = []
  for (const key of keys) {
    if (!counts.has(key)) order.push(key)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return [...order].sort((a, b) => (counts.get(b)! - counts.get(a)!) || order.indexOf(a) - order.indexOf(b))
}

const isDistinctive = (word: string): boolean => word.length >= 6 && !GENERIC_WORDS.has(word) && !isFunctionWord(word)

/**
 * ENG-893 — what a draft is ABOUT, as a neutral subject for its grounding article: its most frequent
 * name ("Bursa Malaysia"), else its most frequent distinctive words. Never its opening line: the
 * protected topic is "the subject, never the cover", and the operator's opening line may well be
 * their cover.
 */
export function ownCopySubject(draft: string): string {
  const tokens = draftTokens(draft)
  const names: string[] = []
  let run: string[] = []
  for (const token of [...tokens, { word: '', name: false }]) {
    if (token.name) {
      run.push(token.word)
      continue
    }
    if (run.length > 0) names.push(run.join(' '))
    run = []
  }
  const name = mostFrequent(names)[0]
  if (name) {
    // Spelled as the draft spells it ("Bursa Malaysia", not "bursa malaysia").
    const pattern = new RegExp(name.split(' ').map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^\\p{L}\\p{N}]+'), 'iu')
    return clip(pattern.exec(draft)?.[0] ?? name, OWN_COPY_TITLE_MAX_CHARS)
  }
  const words = mostFrequent(tokens.map((token) => token.word).filter(isDistinctive)).slice(0, 3)
  return words.length > 0 ? words.join(', ') : "The brand's own story"
}

/** The distinctive terms a draft stands on: its names, its figures and its long, non-generic words. */
function draftTopicTerms(draft: string): Set<string> {
  const terms = new Set<string>()
  for (const token of draftTokens(draft)) {
    if (token.name || /\d/.test(token.word) || isDistinctive(token.word)) terms.add(token.word)
  }
  return terms
}

/** How many of the draft's distinctive terms a research article must share to be about it. */
export const OWN_COPY_SUPPORT_MIN_SHARED_TERMS = 2

/**
 * ENG-893 — is this research about the DRAFT? Research the turn ran for something else (tariffs, for a
 * founder's story) backs nothing: it must share at least {@link OWN_COPY_SUPPORT_MIN_SHARED_TERMS} of
 * the draft's names, figures or distinctive words in its title, summary or topic.
 */
export function researchIsAboutDraft(draft: string, research: string): boolean {
  const have = new Set(passageWords(research))
  let shared = 0
  for (const term of draftTopicTerms(draft)) {
    if (have.has(term)) shared++
    if (shared >= OWN_COPY_SUPPORT_MIN_SHARED_TERMS) return true
  }
  return false
}

/**
 * ENG-893 — is `draft` a revision of `earlier`, the same piece reworked? A third of its words sit in
 * five-word runs the earlier draft also has. A pasted press release is no revision of a founder story.
 */
export function isRevisionOf(draft: string, earlier: string): boolean {
  const length = passageWords(draft).length
  return length > 0 && sharedDraftWords(draft, earlier) / length >= 1 / 3
}

export interface OwnCopySupport {
  /** The research article the facts were checked against; null when research found nothing usable. */
  articleId: string | null
  /** Its write-up (the synthesis a research article carries), bounded. Empty when none. */
  research: string
  /** Its cited sources, in the full persisted shape (excerpts and hashes intact). */
  sources: unknown
}

export interface OwnCopyIdentity {
  /** Idempotency: the same draft in the same conversation (and mode) is ONE row, across turns. */
  key: string
  /** The conversation that made it: a later turn finds it here (a retry, a revision). */
  conversation: string
}

export interface OwnCopyArticleFields {
  title: string
  /** The draft's neutral subject — the run's protected topic — never its opening line. */
  search_keyword: string
  summary: string
  deep_research_article: string
  article_detail_json: {
    own_copy: {
      version: 1
      draft: string
      supporting_research: string
      supporting_article_id: string | null
      key: string
      conversation: string
    }
  }
}

/**
 * The grounding article's text. The body the angle and storyboard steps read is the draft, then the
 * supporting research (or the plain note that there is none); `article_detail_json.own_copy` keeps
 * both parts apart for the writer and the claim check.
 */
export function buildOwnCopyArticle(draft: string, support: OwnCopySupport | null, identity: OwnCopyIdentity): OwnCopyArticleFields {
  const text = readOperatorCopy(draft) ?? ''
  const research = (support?.research ?? '').trim().slice(0, OWN_COPY_SUPPORT_MAX_CHARS).trim()
  const subject = ownCopySubject(text)
  return {
    title: clip(`Own copy: ${subject}`, OWN_COPY_TITLE_MAX_CHARS),
    search_keyword: subject,
    summary: clip(text, OWN_COPY_SUMMARY_MAX_CHARS),
    deep_research_article: [
      "## The brand's own copy",
      "The operator's own draft. The piece is built from it, and its opinions are the brand's own.",
      '',
      text,
      '',
      '## Supporting research',
      research || NO_SUPPORT_NOTE,
    ].join('\n'),
    article_detail_json: {
      own_copy: {
        version: 1,
        draft: text,
        supporting_research: research,
        supporting_article_id: support?.articleId ?? null,
        key: identity.key,
        conversation: identity.conversation,
      },
    },
  }
}

export interface OwnCopyArticle {
  /** The stored draft; empty when the row carries none (it is then never checked as clean). */
  draft: string
  /** What the draft's facts are checked against. Empty when research found nothing. */
  supportingResearch: string
}

/**
 * The own-copy parts of a grounding article, or null for any other article. Keyed on the
 * server-owned `source_type`; the stored parts are clamped on read like every prompt-reaching value.
 */
export function readOwnCopyArticle(
  news: { source_type?: string | null; article_detail_json?: unknown } | null | undefined,
): OwnCopyArticle | null {
  if (news?.source_type !== OPERATOR_COPY_SOURCE_TYPE) return null
  const detail = news.article_detail_json && typeof news.article_detail_json === 'object' && !Array.isArray(news.article_detail_json)
    ? (news.article_detail_json as Record<string, unknown>).own_copy
    : null
  const record = detail && typeof detail === 'object' && !Array.isArray(detail) ? detail as Record<string, unknown> : {}
  const draft = readOperatorCopy(record.draft) ?? ''
  const supportingResearch = typeof record.supporting_research === 'string'
    ? record.supporting_research.trim().slice(0, OWN_COPY_SUPPORT_MAX_CHARS).trim()
    : ''
  return { draft, supportingResearch }
}

/**
 * The draft's specific claims (a figure, a name, a date, a word of scale) that neither the
 * supporting research nor the text of a cited source contains, each as a whole token. The ONE list:
 * the slides are flagged with it, the rest are listed for the reviewer as reworded or dropped, and
 * the piece's class is derived from it.
 */
export function ownCopyUnsupportedClaims(article: OwnCopyArticle, sources: readonly Source[]): string[] {
  const evidence = [
    article.supportingResearch,
    ...sources.map((source) => [source.title, source.source_name, source.excerpt].filter(Boolean).join(' ')),
  ].join('\n')
  return operatorClaimsUnsupported(article.draft, evidence)
}

/** How many claims the result names outright; the rest are counted, never dropped. */
const MAX_NAMED_CLAIMS = 12
/** Under the 2,000-character cap both output contract layers put on the note. */
const OWN_COPY_NOTE_MAX_CHARS = 1_900

export { readOwnCopyClaims }

export interface OwnCopyResult {
  /** Flagged on the slides that carry them (the first twelve named). */
  claimsFlagged: string[]
  /** In the draft, but reworded or dropped on the slides: listed for the reviewer (the first twelve). */
  claimsOffSlides: string[]
  /** Unsupported claims beyond the ones named above — counted, so none is silently dropped. */
  claimsNotNamed: number
  note: string
}

/**
 * What `generate_full_pipeline` tells the model about an own-copy piece, as a FIELD (a model
 * compresses a two-part result into the shape it knows; prose alone gets dropped). Read from the
 * row the pipeline just wrote: the server-managed class, the claims its slides were flagged with and
 * the ones no slide carries. Every unsupported claim is named or counted; the whole fits the output
 * contract. Empty for every other piece. Both producers of the result emit it.
 */
export function ownCopyResultFields(contentClass: unknown, carouselCopy: unknown): { ownCopy?: OwnCopyResult } {
  if (contentClass !== 'own_copy' && contentClass !== 'own_copy_unsupported') return {}
  const slides = carouselCopy && typeof carouselCopy === 'object' && Array.isArray((carouselCopy as { slides?: unknown }).slides)
    ? (carouselCopy as { slides: unknown[] }).slides
    : []
  const flagged = readClaimList(slides.flatMap((slide) => {
    const policy = slide && typeof slide === 'object' ? (slide as { copy_policy?: unknown }).copy_policy : null
    const claims = policy && typeof policy === 'object'
      ? (policy as { operator_claim_unsupported?: unknown }).operator_claim_unsupported
      : null
    return Array.isArray(claims) ? claims : []
  }))
  const offSlides = (readOwnCopyClaims(carouselCopy)?.offSlides ?? []).filter((claim) => !flagged.includes(claim))
  const claimsNotNamed = Math.max(0, flagged.length - MAX_NAMED_CLAIMS) + Math.max(0, offSlides.length - MAX_NAMED_CLAIMS)
  let note: string
  if (contentClass === 'own_copy') {
    note = "Made from the operator's own copy, as the brand's own opinion. It makes no specific claim that a found source does not back."
  } else if (flagged.length === 0 && offSlides.length === 0) {
    note = "Made from the operator's own copy, as the brand's own opinion. Its draft could not be checked against a source, so the piece needs a person's approval before it can publish. Tell the operator."
  } else {
    note = [
      "Made from the operator's own copy, as the brand's own opinion. Some specific claims in their draft could not be backed by a source.",
      flagged.length > 0 ? `Flagged on the slides that carry them (${flagged.length}): ${nameClaims(flagged, MAX_NAMED_CLAIMS)}.` : '',
      offSlides.length > 0 ? `In the draft, reworded or dropped on the slides (${offSlides.length}): ${nameClaims(offSlides, MAX_NAMED_CLAIMS)}.` : '',
      "Nothing was removed. The piece needs a person's approval in the workspace before it can publish; you cannot approve it. Tell the operator which claims to check.",
    ].filter(Boolean).join(' ')
  }
  return {
    ownCopy: {
      claimsFlagged: flagged.slice(0, MAX_NAMED_CLAIMS),
      claimsOffSlides: offSlides.slice(0, MAX_NAMED_CLAIMS),
      claimsNotNamed,
      note: clip(note, OWN_COPY_NOTE_MAX_CHARS),
    },
  }
}
