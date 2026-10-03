import { carouselSentences, MARKETING_CLAIM_WORDS, passageWords, wordsSharedWith } from '@/lib/content/carousel-copy-meaning'

/**
 * ENG-980 — the brand's own opinions and marketing claims ("we make the best coffee in Dubai", "our
 * app cuts reporting time in half"), told apart from news facts by WHERE THE WORDS CAME FROM, never by
 * what a model says about them. Andre approved the design on 2 Oct:
 *
 *  1. A sentence is the brand's own claim only when the operator wrote it themselves in chat (their
 *     messages and answers, read by the server) or it is on the Brand Kit's approved list. Text read
 *     from a web page or an attached report never counts, and the model never decides.
 *  2. Always checked, even for a brand: a comparison with a named competitor, a health, money or legal
 *     claim, a sentence that reports news ("according to…"), and everything for a regulated client.
 *     Those need a source or a person's approval, as today.
 *  3. An invented claim word or number on the finished copy gets one rewrite, then the piece is held
 *     (`source-numbers.ts`, ENG-987's check).
 *  4. The label ("Opinion" / "Brand claim") is for the team only: never printed on the post.
 *
 * A labelled claim is not judged against the news sources and does not count as unsupported in the
 * piece's class. Every other sentence in the same post is checked exactly as before.
 *
 * Deterministic and pure: fixed word lists, no model call.
 */

export type BrandClaimKind = 'opinion' | 'product_claim'
export type BrandClaimOrigin = 'operator' | 'brand_kit'
/** Why a sentence about the brand is still checked. */
export type BrandClaimCheckedReason = 'regulated' | 'competitor' | 'sensitive' | 'reported'

export interface BrandClaim {
  /** The sentence as the copy wrote it. */
  text: string
  kind: BrandClaimKind
  origin: BrandClaimOrigin
}

export interface CheckedBrandSentence {
  text: string
  reason: BrandClaimCheckedReason
  /** The words that made it checked: the competitor's name or the health / money / legal words. */
  words: string[]
}

export interface BrandClaimContext {
  /** What the operator themselves wrote in chat (messages and answers), whole. Never a page or a report. */
  operatorWords: string
  /** The Brand Kit's "What we can say about ourselves" list (ENG-980 PR 3). */
  kitClaims?: readonly string[]
  /** The brand's own names (`brandNamesFor`): a sentence that names the brand is about it. */
  brandNames?: readonly string[]
  /** A regulated client (`isRegulatedWorkspace`): every claim stays checked. */
  regulated: boolean
}

export interface BrandClaimReading {
  claims: BrandClaim[]
  checked: CheckedBrandSentence[]
}

/** A bound on what is labelled: a draft is at most 6,000 characters. */
export const BRAND_CLAIMS_MAX = 40
export const BRAND_CLAIM_MAX_CHARS = 400

/** Room for light tidying when a sentence is matched to the operator's words (as `operatorCopyIsOperatorsOwn`). */
const OWN_WORDS_COVERAGE = 0.8
const OWN_WORDS_RUN = 5

/** "we", "our", "us" (lower case: "US" is a country) and their contractions. */
const FIRST_PERSON_PLURAL = /\b(?:we|we['’](?:re|ve|ll|d)|our|ours|ourselves)\b/i
const LOWER_US = /\bus\b/

/** A figure, or a word of scale or ratio: "half", "double", "twice", "3x", "×2", "10 times". */
const PRODUCT_CLAIM = /\d|\b(?:half|halves|halved|double[ds]?|doubling|twice|triple[ds]?|tripling|quadruple[ds]?|thrice|times|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|hundreds?|thousands?|millions?|billions?|percent)\b|×/i

/** A comparison word followed, within two words, by a capitalised name: "better than Starbucks", "unlike Costa". */
const COMPARISON = /\b(?:than|vs\.?|versus|unlike|beats?|beating|outperform(?:s|ed|ing)?|outsells?|compared\s+(?:to|with))\s+(?:(?:the|a|an|any|other|every)\s+)?([A-Z][\p{L}\p{N}&'’.-]+)/gu

/**
 * Health, money and legal / regulatory words (decision 2). A sentence about the brand with one of
 * these is never labelled: "guaranteed returns", "licensed by the DFSA", "cures acne", "halal-certified".
 */
const SENSITIVE_WORD = new RegExp(String.raw`\b(?:${[
  // money
  'guarantee[ds]?', 'guaranteeing', 'returns?', 'profits?', 'profitable', 'risk[\\s-]?free', 'no[\\s-]risk', 'yields?',
  'roi', 'interest\\s+rates?', 'invest(?:s|ed|ing|ment|ments|or|ors)?', 'dividends?', 'income', 'earnings',
  'loans?', 'credit', 'mortgages?', 'insur(?:ance|ed|er)', 'trading', 'forex', 'crypto(?:currency|currencies)?',
  'bitcoin', 'stocks', 'stock\\s+market', 'securities', 'portfolio', 'financial', 'tax(?:es|-free)?', 'savings', 'wealth',
  // health
  'cures?', 'cured', 'heal(?:s|ed|ing)?', 'treatments?', 'prevents?', 'disease', 'diseases', 'cancer',
  'diabetes', 'medical', 'medically', 'clinical(?:ly)?', 'doctors?', 'physicians?', 'therap(?:y|ies|eutic)', 'healthy',
  'healthier', 'immun(?:e|ity)', 'weight[\\s-]loss', 'lose\\s+weight', 'detox', 'anti[\\s-]?aging', 'side[\\s-]effects?',
  'fda', 'nutritionists?', 'dermatologists?', 'pharmaceutical',
  // legal and regulatory
  'licen[cs]ed?', 'licen[cs]es', 'regulated', 'regulators?', 'regulatory', 'authori[sz]ed', 'certified', 'certification',
  'accredited', 'approved\\s+by', 'endorsed\\s+by', 'compliant', 'compliance', 'legal(?:ly)?', 'lawful', 'patent(?:s|ed)?',
  'halal', 'dfsa', 'fca', 'adgm', 'difc', 'vara', 'cbuae',
].join('|')})\b`, 'gi')

/** A sentence that reports news is a news fact, whoever wrote it: "according to", "a study found". */
const REPORTED = /\baccording\s+to\b|\b(?:reported|reports?\s+(?:say|show|found)|studies|study|survey|research\s+(?:shows?|finds|found|says)|data\s+(?:shows?|from))\b/i

/** "number one" / "No. 1" / "#1", as one token. */
const NUMBER_ONE = /\bnumber\s+(?:one|1)\b|\bno\.\s*1\b|\bno\s+1\b|#1\b/gi

/** The marketing claim words in a text, lower-cased (`MARKETING_CLAIM_WORDS`), each once. */
export function marketingClaimWords(text: string): string[] {
  const found = new Set<string>()
  if (NUMBER_ONE.test(text)) found.add('#1')
  NUMBER_ONE.lastIndex = 0
  for (const word of text.toLocaleLowerCase().replace(/[‘’`´]/g, "'").split(/[^\p{L}\p{N}#-]+/u)) {
    const token = word.replace(/^-+|-+$/g, '')
    if (MARKETING_CLAIM_WORDS.has(token)) found.add(token === 'number-one' ? '#1' : token)
  }
  return [...found]
}

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function namePattern(name: string): RegExp | null {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return null
  return new RegExp(`(?<![\\p{L}\\p{N}])${words.map(escapeRegExp).join('\\s+')}(?![\\p{L}\\p{N}])`, 'iu')
}

/** Does the sentence speak as, or about, the brand: "we", "our", "us", or one of its names? */
export function isAboutBrand(sentence: string, brandNames: readonly string[] = []): boolean {
  if (FIRST_PERSON_PLURAL.test(sentence) || LOWER_US.test(sentence)) return true
  return brandNames.some((name) => namePattern(name)?.test(sentence) === true)
}

/** "our" opening on these is not the brand: "Our country banned…", "Our economy shrank…". */
const PUBLIC_OUR = /^[^\p{L}\p{N}]*our\s+(?:own\s+)?(?:country|countries|nation|city|cities|region|government|economy|market|markets|industry|sector|world|planet|society|community|communities|people|children|kids|youth|generation|state|emirate|capital|leaders?|ministry|central\s+bank|currency|neighbou?rs?|time|times|era)\b/iu
/** "We think / know / heard / saw / read…": what follows is somebody's fact, not the brand's claim. */
const REPORTING_OPENING = /^[^\p{L}\p{N}]*(?:we|we['’](?:ve|d))\s+(?:all\s+|just\s+|really\s+|also\s+)?(?:think|thought|know|knew|believe|believed|hear|heard|see|saw|seen|read|expect|expected|hope|feel|felt|say|said|learn(?:ed|t)?|notice[sd]?|found|reckon|guess|predict(?:ed)?|suspect(?:ed)?|understand|understood|agree[sd]?|have\s+(?:seen|heard|read|learned|noticed))\b/iu
/** Words that open a clause about something else: "…Dubai, which banned imports", "…when tourism grew". */
const SUBORDINATE = /\b(?:which|who|whom|whose|where|when|whenever|while|whereas|because|since|after|before|until|unless|if|that|though|although|following|due|amid|despite|thanks|during|ban|bans|banned|tariffs?|laws?|government|ministry)\b/i
/** Where a second clause starts: "We roast daily, and the UAE banned imports." */
const CLAUSE_SPLIT = /\s*(?:[;:]|,?\s+(?:and|but|so|yet|or)\s+|,\s+)/i
const FIRST_PERSON_OPENING = /^[^\p{L}\p{N}]*(?:we|we['’](?:re|ve|ll|d)|our|ours)\b/iu
const SCALE_OR_FIGURE = /\d|\b(?:half|halves|halved|double[ds]?|doubling|twice|triple[ds]?|tripling|thrice|times|percent|million|billion|thousand)\b|%/i

function opensAsBrand(clause: string, brandNames: readonly string[]): boolean {
  if (FIRST_PERSON_OPENING.test(clause)) return true
  const opening = clause.replace(/^[^\p{L}\p{N}]+/u, '')
  return brandNames.some((name) => {
    const pattern = namePattern(name)
    return pattern !== null && new RegExp(`^${pattern.source}`, 'iu').test(opening)
  })
}

/** How many capitalised words a clause holds that are not the brand's own name (its first word aside when `skipFirst`). */
function otherNames(clause: string, brandNames: readonly string[], skipFirst: boolean): number {
  const rest = brandNames.reduce((text, name) => {
    const pattern = namePattern(name)
    return pattern ? text.replace(new RegExp(pattern.source, 'giu'), ' ') : text
  }, clause)
  return rest.trim().split(/\s+/).slice(skipFirst ? 1 : 0).filter((word) => /^[^\p{L}]*\p{Lu}/u.test(word)).length
}

/** A clause that opens as the brand, and is not "our country…" or "we know…". */
function brandClause(clause: string, brandNames: readonly string[]): boolean {
  return opensAsBrand(clause, brandNames) && !PUBLIC_OUR.test(clause) && !REPORTING_OPENING.test(clause)
}

/**
 * Review rounds 1–2 — the brand must be what the sentence is ABOUT, never a word in it, and the rule
 * fails closed (a sentence it is unsure of is judged, as before):
 *  - it OPENS on "we" / "our" / the brand's name — no lead ("After Brazil's ban, we…" is judged) —
 *    and names at most one other place or party ("…the best coffee in Dubai");
 *  - not "our country / our economy…", and not "we think / know / heard / saw…" (someone's fact);
 *  - no clause about something else ("…, which banned imports", "…when tourism grew");
 *  - a later clause either opens as the brand again, or carries on the brand's with no figure, no
 *    word of scale and no other name in it ("…, fresh for you").
 * "We make the best coffee in Dubai." and "Our app cuts reporting time in half." are labelled.
 */
export function brandIsSubject(sentence: string, brandNames: readonly string[] = []): boolean {
  if (SUBORDINATE.test(sentence)) return false
  const clauses = sentence.split(CLAUSE_SPLIT).map((clause) => clause.trim()).filter((clause) => passageWords(clause).length > 0)
  // Review round 3 — the brand's own clause may name one place ("…in Dubai"); two names is a story.
  if (clauses.length === 0 || !brandClause(clauses[0], brandNames) || otherNames(clauses[0], brandNames, true) > 1) return false
  return clauses.slice(1).every((clause) => (brandClause(clause, brandNames) && otherNames(clause, brandNames, true) === 0)
    || (!opensAsBrand(clause, brandNames) && !SCALE_OR_FIGURE.test(clause) && otherNames(clause, brandNames, false) === 0))
}

/**
 * The name a workspace goes by, from its display name: "Aurum Story / Stephanie" → "Aurum Story";
 * "Torchlight 10 (mirror)" → "Torchlight 10". Labels in brackets ("(mirror)", "(prod)") are dropped.
 * Review round 1 — never a shortened alias: the first word of "MENA Fintech" or "Dubai Coffee House"
 * is a place, and a place is not the brand.
 */
export function brandNamesFor(workspaceName: string | null | undefined): string[] {
  const cleaned = (workspaceName ?? '')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .split(/\s+[/|–—-]\s+|\s*[/|]\s*/)[0]
    .replace(/\s+/g, ' ')
    .trim()
  return cleaned ? [cleaned] : []
}

/** Why a sentence about the brand is still checked, or null when it may be labelled. */
export function checkedReason(
  sentence: string,
  context: Pick<BrandClaimContext, 'brandNames' | 'regulated'>,
): { reason: BrandClaimCheckedReason; words: string[] } | null {
  const sensitive = [...new Set([...sentence.matchAll(SENSITIVE_WORD)].map((match) => match[0].toLocaleLowerCase()))]
  // Review round 1, finding 8 — a regulated client's health / money / legal words are named too.
  if (context.regulated) return { reason: 'regulated', words: sensitive }
  const competitors = [...sentence.matchAll(COMPARISON)]
    .map((match) => match[1].replace(/[.'’]+$/, ''))
    .filter((name) => !(context.brandNames ?? []).some((brand) => brand.toLocaleLowerCase().startsWith(name.toLocaleLowerCase())))
  if (competitors.length > 0) return { reason: 'competitor', words: [...new Set(competitors)] }
  if (sensitive.length > 0) return { reason: 'sensitive', words: sensitive }
  if (REPORTED.test(sentence)) return { reason: 'reported', words: [] }
  return null
}

/** Opinion (no figure), or a product claim (a figure, or a word of scale such as half / double / twice). */
export function brandClaimKind(sentence: string, brandNames: readonly string[] = []): BrandClaimKind {
  // A figure in the brand's own name ("Torchlight 10", "A47") is no figure.
  const withoutNames = brandNames.reduce((text, name) => {
    const pattern = namePattern(name)
    return pattern ? text.replace(new RegExp(pattern.source, 'giu'), ' ') : text
  }, sentence)
  return PRODUCT_CLAIM.test(withoutNames) ? 'product_claim' : 'opinion'
}

/** The sentences of a text, line by line, by the house splitter. */
export function brandSentences(text: string): string[] {
  return text.replace(/\r\n?/g, '\n').split(/\n+/).flatMap((line) => carouselSentences(line.trim()))
}

/**
 * Is this sentence found, run for run, in the given words? The share of its words inside a run of five
 * (its whole length when shorter) the words also have, as `operatorCopyIsOperatorsOwn` measures copy.
 */
export function sentenceIsIn(sentence: string, words: string): boolean {
  if (!sentence.trim() || !words.trim()) return false
  const length = passageWords(sentence).length
  if (length === 0) return false
  const { shared } = wordsSharedWith(sentence, words, Math.min(OWN_WORDS_RUN, length))
  return shared.filter(Boolean).length / length >= OWN_WORDS_COVERAGE
}

/**
 * THE classifier. Each sentence of `text` that speaks as or about the brand: labelled a brand claim
 * when the operator wrote it in chat (or it is on the Brand Kit list) and nothing on the always-checked
 * list applies; else listed as checked, with why. A sentence not about the brand is a news fact and is
 * in neither list. A sentence about the brand that nobody gave (the model's own) is in neither: it is
 * judged like any other.
 */
export function readBrandClaimsIn(text: string, context: BrandClaimContext): BrandClaimReading {
  const claims: BrandClaim[] = []
  const checked: CheckedBrandSentence[] = []
  const kit = (context.kitClaims ?? []).filter((claim) => claim.trim())
  for (const sentence of brandSentences(text)) {
    if (claims.length + checked.length >= BRAND_CLAIMS_MAX) break
    if (passageWords(sentence).length === 0 || !brandIsSubject(sentence, context.brandNames)) continue
    // PR 3 review — a kit claim counts only word for word (punctuation and spacing aside): a sentence
    // that is the claim with a figure changed is not on the list, wherever it came from.
    const words = passageWords(sentence).join(' ')
    const kitClaim = kit.find((claim) => passageWords(claim).join(' ') === words)
    const origin: BrandClaimOrigin | null = sentenceIsIn(sentence, context.operatorWords)
      ? 'operator'
      : kitClaim ? 'brand_kit' : null
    if (!origin) continue
    const clipped = sentence.slice(0, BRAND_CLAIM_MAX_CHARS)
    const why = checkedReason(sentence, context)
    if (why) checked.push({ text: clipped, ...why })
    else claims.push({ text: clipped, kind: brandClaimKind(sentence, context.brandNames), origin })
  }
  return { claims, checked }
}

const spaced = (text: string): string => text.replace(/\s+/g, ' ').trim()

/**
 * The text with these sentences taken out, whole sentences only (spacing aside): what is still
 * judged. A labelled claim inside a longer sentence never takes part of that sentence with it.
 */
export function withoutSentences(text: string, sentences: readonly string[]): string {
  const remove = new Set(sentences.map((sentence) => spaced(sentence).slice(0, BRAND_CLAIM_MAX_CHARS)).filter(Boolean))
  if (remove.size === 0) return text
  return brandSentences(text).filter((sentence) => !remove.has(spaced(sentence).slice(0, BRAND_CLAIM_MAX_CHARS))).join('\n')
}

/**
 * Do these words (a slide, a caption) carry this claim: its words, run for run? Used to label the
 * slides that carry a brand claim, and to mask it before the claim check judges the rest.
 */
export function textCarriesClaim(text: string, claim: string): boolean {
  if (!text.trim()) return false
  return sentenceIsIn(claim, text)
}

/** `own_copy.brand_claims` (and the copy's display copies) read back, clamped. */
export function readBrandClaimList(raw: unknown): BrandClaim[] {
  if (!Array.isArray(raw)) return []
  const claims: BrandClaim[] = []
  for (const entry of raw.slice(0, BRAND_CLAIMS_MAX)) {
    if (!entry || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    const text = typeof record.text === 'string' ? record.text.replace(/\s+/g, ' ').trim().slice(0, BRAND_CLAIM_MAX_CHARS) : ''
    if (!text) continue
    const kind: BrandClaimKind = record.kind === 'product_claim' ? 'product_claim' : 'opinion'
    const origin: BrandClaimOrigin = record.origin === 'brand_kit' ? 'brand_kit' : 'operator'
    if (!claims.some((claim) => claim.text === text)) claims.push({ text, kind, origin })
  }
  return claims
}

const CHECKED_REASONS: readonly BrandClaimCheckedReason[] = ['regulated', 'competitor', 'sensitive', 'reported']

/** `own_copy.brand_claims_checked` read back, clamped. */
export function readCheckedBrandSentences(raw: unknown): CheckedBrandSentence[] {
  if (!Array.isArray(raw)) return []
  const checked: CheckedBrandSentence[] = []
  for (const entry of raw.slice(0, BRAND_CLAIMS_MAX)) {
    if (!entry || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    const text = typeof record.text === 'string' ? record.text.replace(/\s+/g, ' ').trim().slice(0, BRAND_CLAIM_MAX_CHARS) : ''
    const reason = CHECKED_REASONS.find((value) => value === record.reason)
    if (!text || !reason) continue
    const words = Array.isArray(record.words)
      ? record.words.filter((word): word is string => typeof word === 'string').map((word) => word.slice(0, 60)).slice(0, 10)
      : []
    checked.push({ text, reason, words })
  }
  return checked
}

/**
 * ENG-980 (PR 2) — the publish-time claim check judges every sentence EXCEPT the brand's own claims:
 * a sentence of the shipping body is taken out only when it IS one of them (its words, run for run).
 */
/** The body with each sentence that is one of the brand's own claims taken out, and how many were. */
export function maskBrandClaims(body: string, claims: readonly string[]): { body: string; masked: number } {
  if (claims.length === 0 || !body.trim()) return { body, masked: 0 }
  // Review round 1 (PR 2) — EXACTLY one of the claims (its words, punctuation and spacing aside), never
  // a near match: a claim with a news fact tacked on, or a figure changed, is judged.
  const exact = new Set(claims.map((claim) => passageWords(claim).join(' ')).filter(Boolean))
  const sentences = brandSentences(body)
  const kept = sentences.filter((sentence) => !exact.has(passageWords(sentence).join(' ')))
  const masked = sentences.length - kept.length
  // Rebuilt from the sentences kept, never cut by text search (which could cut an earlier sentence).
  return { body: masked > 0 ? kept.join('\n') : body, masked }
}
