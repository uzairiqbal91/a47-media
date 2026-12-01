import { OPERATOR_COPY_SOURCE_TYPE } from '@/lib/content/content-class'
import { isFunctionWord, operatorClaimsUnsupported, passageWords, wordsSharedWith } from '@/lib/content/carousel-copy-meaning'
import { nameClaims, readClaimList, readOwnCopyClaims } from '@/lib/content/own-copy-claims'
import { readOperatorCopy } from '@/lib/content/format-intent'
import {
  readBrandClaimList,
  readCheckedBrandSentences,
  withoutSentences,
  type BrandClaim,
  type BrandClaimReading,
  type CheckedBrandSentence,
} from '@/lib/content/brand-claims'
import { hasUntrustedSourcesMarker, type Source } from '@/lib/content/sources'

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
// ENG-978 — "its" / "attached": "only use its figures" about a report they attached.
const THEIRS = String.raw`(?:the|my|our|these|this|those|its|own|supplied|provided|pasted|given|attached|above)`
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

const COPY_WORDS = String.raw`(?:copy|text|words|wording|lines|draft|post)`
/**
 * ENG-975 — the operator asking for their copy EXACTLY as written: "use this exact copy", "word for word",
 * "verbatim", "follow my copy exactly", "do not change anything", "use my copy as-is", "keep every word".
 * It turns off every rewrite of the slides (`exactCopyDeck`), and, like a story ask, makes their pasted
 * copy the piece.
 */
const EXACT_COPY_ASK = new RegExp([
  // Review round 1 — "the exact words FROM the CEO quote" is a quote, not their copy.
  String.raw`\bexact(?:\s+same)?\s+(?:copy|text|words|wording|lines|draft)\b(?!\s+(?:from|of|in)\b)`,
  // ENG-1163 — "Use only this copy" locks the slides to their sentences. "use only my figures" is
  // ENG-977 (MATERIAL, not COPY_WORDS) and still lets the writer run.
  String.raw`\b(?:use|using|keep|paste|put)\s+only\s+(?:${THEIRS}\s+)*${COPY_WORDS}\b`,
  String.raw`\b(?:use|follow|keep|copy|take|paste|stick\s+to)\s+(?:(?:my|our|the|this|these|that|it)\s+)?(?:own\s+)?(?:${COPY_WORDS}\s+)?exactly\b`,
  String.raw`\bword[\s-]for[\s-]word\b`,
  // Review round 1 — never a bare "verbatim" ("quote him verbatim on slide 3").
  String.raw`\b(?:use|paste|post|put|copy|take|keep(?:ing)?)\s+(?:(?:my|our|the|this|these|that|it|them)\s+)?(?:own\s+)?(?:${COPY_WORDS}\s+)?verbatim\b`,
  String.raw`\b(?:${COPY_WORDS}|it|this)\s+as[\s-]is\b`,
  String.raw`${NEGATED_VERB}\s+(?:change|edit|alter|modify|rewrite|re-write|reword|rephrase|paraphrase|touch|tweak)\s+(?:anything|a\s+(?:single\s+)?(?:thing|word)|any\s+(?:of\s+(?:the|my|our|these|this)\s+)?(?:copy|text|words?|wording|lines?|draft|thing))\b`,
  String.raw`\bkeep\s+every\s+(?:single\s+)?word\b`,
  String.raw`\b(?:keep|leave)\s+(?:my|our|the|this)\s+(?:own\s+)?${COPY_WORDS}\s+(?:as\s+(?:it\s+)?is|unchanged|untouched|intact)\b`,
].join('|'), 'gi')

/**
 * "don't use my copy word for word", "doesn't have to be verbatim", "not necessarily word for word",
 * "no need to keep it word for word", "don't worry about keeping it verbatim": an exact ask they negated.
 */
const EXACT_COPY_NEGATION = /\b(?:not|no|never|don['’]?t|dont|doesn['’]?t|isn['’]?t|shouldn['’]?t|won['’]?t|rather than|instead of)(?:\s+(?:need|needs|necessarily|worry|about|have|has|to|be|use|follow|keep|keeping|copy|make|it|this|my|our|the|own|copy|text|words|wording|draft|post|so|too))*\s*$/i
/**
 * Review round 1 — a rewrite asked for in the same text ("don't change anything in the headline but
 * shorten the body", "keep it exactly as before but shorter") is no ask for their copy exactly as written.
 */
const REWRITE_ASK = /\b(?:polish|tighten|shorten|shorter|tighter|trim|condense|rewrite|re-write|reword|rephrase|paraphrase|punch\s+(?:it\s+)?up|improve)\b/gi

/** Each exact-copy phrase in one text and whether it is negated; none when the same text asks for a rewrite. */
function exactCopyPhrases(text: string | null | undefined, draft: string | null | undefined): boolean[] {
  if (askedPhrases(text, draft, REWRITE_ASK).some((negated) => !negated)) return []
  return askedPhrases(text, draft, EXACT_COPY_ASK, EXACT_COPY_NEGATION)
}

/**
 * ENG-975 — did the operator ask for their copy exactly as written? Read NEWEST FIRST like
 * {@link ownCopyAskedFor}, each text with the draft taken out: the first text that says it at all decides
 * (a negated "not word for word" is a no), and a newer text that asks for something else ("actually,
 * polish it into a story") ends it.
 */
export function ownCopyExactAskedFor(newestFirst: readonly string[], draft: string | null): boolean {
  for (const text of newestFirst) {
    const asked = exactCopyPhrases(text, draft)
    if (asked.length > 0) return asked.some((negated) => !negated)
    // Review round 2 — only a report or a rewrite ends it: "storytelling" or "no web search" answered to a
    // question still makes the piece from their copy, as they asked for it.
    if (ownCopyAsk(text, draft) === 'report' || askedPhrases(text, draft, REWRITE_ASK).some((negated) => !negated)) return false
  }
  return false
}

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

const NEWS_PIECE_ASK = /\b(?:news|breaking)[\s-](?:carousel|post|piece|report|story|update|explainer|roundup)\b/gi

/**
 * ENG-978 — an explicit ask for a NEWS piece ("a news carousel"), the half of {@link asksForReport} that
 * still governs when the operator attached a report: "here's our report on Q3" names their document,
 * it does not ask for reporting.
 */
export function asksForNewsPiece(text: string | null | undefined, draft?: string | null): boolean {
  return askedPhrases(text, draft, NEWS_PIECE_ASK).some((negated) => !negated)
}

export type OwnCopyAsk = 'story' | 'report'

/**
 * What ONE of the operator's texts explicitly asks for, if anything: a story ask, or (ENG-977) an ask to
 * use only their own material, or (ENG-975) for their copy exactly as written, that they did not negate;
 * else a report ask. A text whose story asks are
 * ALL negated ("don't make this storytelling") is an explicit no to their own-copy piece, so it counts
 * as a report ask even with no report phrase in it. An explicit "only my figures / no web search"
 * outranks both: with research ruled out, their material is the only way the piece gets made ("not
 * storytelling, a news carousel, only my figures, no web search").
 */
export function ownCopyAsk(text: string | null | undefined, draft?: string | null): OwnCopyAsk | null {
  const story = askedPhrases(text, draft, STORY_ASK)
  // ENG-975 — "exact copy, do not change anything": their copy is the piece, research or not — but never
  // over a report asked for in the same text ("a news carousel … don't change anything in the numbers").
  const exact = asksForReport(text, draft) ? [] : exactCopyPhrases(text, draft)
  if ([...story, ...exact].some((negated) => !negated) || asksOwnMaterialOnly(text, draft)) return 'story'
  if (story.length > 0 || asksForReport(text, draft)) return 'report'
  return null
}

/**
 * ENG-977 — an ask to use only their own material ("no web search", "only my figures", "the only source
 * of truth") that they did not negate ("not only my figures") and did not undo with a research ask in
 * the same text ("please research the rest").
 */
function asksOwnMaterialOnly(text: string | null | undefined, draft?: string | null): boolean {
  if (askedPhrases(text, draft, RESEARCH_ASK).some((negated) => !negated)) return false
  return askedPhrases(text, draft, OWN_MATERIAL_ASK, OWN_MATERIAL_NEGATION).some((negated) => !negated)
}

const OUTSIDE_IMAGES = String.raw`(?:external|outside|web|online|internet|third[\s-]party)\s+(?:images?|photos?|photographs?|pictures?|imagery|visuals?)`
/**
 * ENG-977 fix-up — "no external images", "avoid web photos", "don't use outside pictures", or the same
 * as a bullet under "Avoid:" / "Do not use:" (Asad, 2 Oct: "Avoid: … - External images").
 */
const NO_OUTSIDE_IMAGES_ASK = new RegExp([
  String.raw`\b(?:no|avoid(?:ing)?|without)\s*:?\s+(?:any\s+)?${OUTSIDE_IMAGES}\b`,
  String.raw`${NEGATED_VERB}(?:${SEP}(?:use|using|add|adding|include|including|any))*${SEP}${OUTSIDE_IMAGES}\b`,
  // A list after "Avoid:", on one line or several, never past a blank line (the next section).
  String.raw`\b(?:avoid|do\s+not\s+use|don['’]?t\s+use)\s*:(?:[^\n]|\n(?![^\S\n]*\n)){0,400}?[-•*–,\n][^\S\n]*${OUTSIDE_IMAGES}\b`,
].join('|'), 'gi')
/**
 * "please search for a good stock image", "and find a photo of the plant": the operator asking for a
 * photo found for them. Asked like `RESEARCH_ASK`, so "get the photos from my uploads" or a bullet
 * under "Avoid:" is no such ask.
 */
const PHOTO_SEARCH_ASK = /\b(?:please|pls|can\s+you|could\s+you|would\s+you|and)\s+(?:also\s+)?(?:search|look|find)\b(?:\s+(?:for|me|up|us|a|an|some|the|good|real|stock|web|online|suitable|relevant))*\s+(?:images?|photos?|photographs?|pictures?)\b/gi

/**
 * ENG-977 fix-up — did the operator rule out material from outside for this piece? An own-material ask
 * ("no web search", "only my figures", "the only source of truth") or "no external images". Then the
 * photo desk searches neither the web nor the photo libraries, and no cited source's photo is used:
 * the slides take the operator's own photos, the style's artwork, or text-only under the existing
 * rules (Asad's "only my figures" deck, 3 Oct, used a Wikimedia photo on slide 3). An explicit ask for
 * a photo found for them ("use only my figures, please search for a good stock image") wins.
 */
export function outsidePhotosRuledOut(text: string | null | undefined, draft?: string | null): boolean {
  if (!text) return false
  if (askedPhrases(text, draft, PHOTO_SEARCH_ASK).some((negated) => !negated)) return false
  if (askedPhrases(text, draft, NO_OUTSIDE_IMAGES_ASK, OWN_MATERIAL_NEGATION).some((negated) => !negated)) return true
  return asksOwnMaterialOnly(text, draft)
}

const SOURCE_NOUN = String.raw`(?:videos?|clips?|reels?|links?|urls?|posts?|tweets?|threads?|articles?|pages?|sources?|reports?|documents?|pdfs?|transcripts?|interviews?|podcasts?|episodes?)`
const THIS_SOURCE = String.raw`(?:this|that|these|those|my|our|the\s+(?:pasted|attached|linked|above|provided|supplied|given))\s+(?:(?:pasted|attached|linked|above|youtube|tiktok|instagram|x|twitter|linkedin)\s+)?${SOURCE_NOUN}`
const USING = String.raw`(?:from|use|using|based\s+on|with|on|stick(?:ing)?\s+to|draw(?:ing)?\s+on|build(?:ing)?\s+(?:it\s+)?from|write\s+(?:it\s+)?from)`
/** Review round 1 — "use this clip only for the hook", "with this video only as the hero": a role, not a source rule. */
const NOT_A_ROLE = String.raw`(?!\s+(?:for|as)\s+(?:the\s+|a\s+|an\s+|my\s+|our\s+)?(?:hook|hero|intro|opening|outro|cover|thumbnail|visuals?|footage|b-?roll|background|first\s+slide|example|reference|inspiration|soundtrack|audio)\b)`
/**
 * ENG-1218 — the operator keeping the piece to the link they pasted: "from this video only", "use only
 * this link", "only from this article", "use just these posts", "this video is the only source".
 * A bare "only this post" is no such ask ("but only this post is urgent").
 */
const PASTED_SOURCE_ONLY_ASK = new RegExp([
  String.raw`\b${USING}\s+${THIS_SOURCE}\s+only\b${NOT_A_ROLE}`,
  String.raw`\b${USING}\s+(?:only|solely|exclusively|just)\s+${THIS_SOURCE}\b${NOT_A_ROLE}`,
  String.raw`\b(?:only|solely|exclusively)\s+${USING}\s+${THIS_SOURCE}\b`,
  String.raw`\bnothing\s+(?:but|beyond|outside(?:\s+of)?|else\s+(?:but|than))\s+${THIS_SOURCE}\b`,
  String.raw`\b${THIS_SOURCE}\s+(?:is|as)\s+(?:the|my|our|your)\s+only\s+source\b`,
  String.raw`\b(?:the\s+)?only\s+source\s+(?:is|should\s+be|will\s+be)\s+${THIS_SOURCE}\b`,
].join('|'), 'gi')

/**
 * ENG-1218 — did the operator rule out searching beyond what they handed us? ENG-977's own-material ask
 * ("no web search", "no other sources", "only my figures") or an ask to use only the link they pasted
 * ("from this video only"), not negated ("not only from this video") and not undone by a research ask
 * in the same text ("please also search the web"). Read by the research producers: with pasted links,
 * research then reads only those links and runs no search at all.
 */
export function outsideSearchRuledOut(text: string | null | undefined): boolean {
  if (!text) return false
  const words = text.replace(PICTURE_SEARCH_SCOPE, ' ').replace(RESEARCH_AS_NOUN, ' ')
  // Review round 2 — inside the text that sets the rule, only an ask that names the web beats it: "use
  // the other articles I pasted" or "back it up with quotes from the clip" stays inside their material.
  if (webSearchAsked(words)) return false
  if (asksOwnMaterialOnly(words, null)) return true
  return askedPhrases(words, null, PASTED_SOURCE_ONLY_ASK, OWN_MATERIAL_NEGATION).some((negated) => !negated)
}

/**
 * Review round 1 — "do not search the web for images", "no web search for photos": a rule about the
 * pictures (ENG-977's fix-up reads that one), not about the facts. Taken out before the facts rule is read.
 */
const PICTURE_SEARCH_SCOPE = new RegExp(String.raw`\b(?:no|don['’]?t|dont|do\s+not|never|without)\b[^.!?;\n]{0,40}?\b(?:search|research|brows|googl)\w*[^.!?;\n]{0,25}?\bfor\s+(?:any\s+|the\s+|stock\s+)?(?:images?|photos?|photographs?|pictures?|visuals?|graphics?|imagery|b-?roll)\b`, 'gi')
/** "No research paper jargon": "research" naming a kind of document or team, not the act. */
const RESEARCH_AS_NOUN = /\bresearch(?=[\s-]+(?:papers?|jargon|speak|language|terms|notes?|reports?|firms?|teams?|style)\b)/gi
const NOT_NEGATING = String.raw`(?!(?:no|not|never|without|only)\b)`
/**
 * Review rounds 1–2 — an ask that names the WEB: "you can search the web", "add context from the web",
 * "google it". Not negated ("do not search the web").
 */
const WEB_SEARCH_ASK = new RegExp([
  String.raw`\bsearch(?:ing)?\s+(?:the\s+)?(?:web|internet|online)\b`,
  String.raw`\b(?:from|on)\s+the\s+(?:web|internet)\b|\bfrom\s+online\b`,
  String.raw`\bweb\s+search(?:es|ing)?\s+(?:is\s+)?(?:fine|ok|okay|allowed)\b`,
  String.raw`\bgoogle\s+(?:it|this|them)\b`,
].join('|'), 'gi')
/**
 * Review rounds 1–2 — a NEWER text lifting the rule in plain words: "actually, look for other sources
 * too", "go wider and add more sources". Never sources they handed over themselves ("the other articles I
 * pasted", "more sources from my notes below"), and never negated ("don't add other sources").
 */
const OTHER_SOURCES_ASK = new RegExp([
  String.raw`\b(?:search\s+for|look\s+for|find|add|pull\s+in|bring\s+in|include|use|cite)\b(?:\s+${NOT_NEGATING}[\p{L}'’-]+){0,3}?\s+(?:more|other|outside|extra|additional|external)\s+(?:sources|coverage|reporting|articles|outlets)\b(?!\s+(?:(?:that\s+)?(?:i|we)(?:['’]ve)?\s+(?:pasted|attached|shared|sent|gave|linked|uploaded|added)|below|above|(?:from|in)\s+(?:my|our|the\s+(?:notes|doc|file|attachment))))`,
  String.raw`\bgo\s+wider\b`,
].join('|'), 'giu')

function webSearchAsked(text: string): boolean {
  if (askedPhrases(text, null, RESEARCH_ASK).some((negated) => !negated)) return true
  return askedPhrases(text, null, WEB_SEARCH_ASK).some((negated) => !negated)
}

function searchLifted(text: string): boolean {
  return webSearchAsked(text) || askedPhrases(text, null, OTHER_SOURCES_ASK).some((negated) => !negated)
}

/**
 * ENG-1218 — the same question across the operator's words for this request, NEWEST FIRST: the first
 * text that rules search out, or asks for research, decides. So "no web search" in the message is still
 * the rule at "LinkedIn, please" in the next turn, and a newer "can you search the web too?" lifts it.
 */
export function outsideSearchRuledOutFor(newestFirst: readonly string[]): boolean {
  for (const text of newestFirst) {
    if (searchLifted(text)) return false
    if (outsideSearchRuledOut(text)) return true
  }
  return false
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
  return opensAsARequest(text) ? 'a_request' : null
}

/** Does the copy open by asking us to make something ("Make a post saying…", "I want a carousel…")? */
export function opensAsARequest(operatorCopy: string | null | undefined): boolean {
  const text = operatorCopy?.trim() ?? ''
  const opening = text.split(/(?<=[.!?…])\s+|\n+/).find((sentence) => passageWords(sentence).length >= 2)?.trim() ?? ''
  return (REQUEST_OPENING.test(opening) || REQUEST_WANT.test(opening)) && DELIVERABLE.test(opening)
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
  const { text } = splitOwnCopyCaption(operatorCopy)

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

/**
 * ENG-918 — the most slides a draft that states no count can fill without padding: one per block of
 * its copy (`exactCopyBlocks`' plain-paragraph reading — its paragraphs, else its lines), or — when
 * its blocks are long — one per {@link OWN_COPY_WORDS_PER_SLIDE} words, never more than its sentences
 * (review round 1: a two-paragraph, 200-word draft is not a two-slide deck). Prod f3f9428b: a deck
 * asked for more slides than the draft had words for was filled with a repeated paragraph. Null
 * without copy.
 */
export function ownCopyDraftSlideCap(operatorCopy: string | null | undefined): number | null {
  const { text } = splitOwnCopyCaption(operatorCopy)
  if (!text.trim()) return null
  const blocks = (exactCopyBlocks(text) ?? []).map(exactCopySlide).filter((slide) => slide !== null).length
  const sentences = text.split(/(?<=[.!?…])\s+|\n+/).filter((sentence) => passageWords(sentence).length >= 2).length
  const byWords = Math.min(sentences, Math.ceil(passageWords(text).length / OWN_COPY_WORDS_PER_SLIDE))
  return Math.max(1, Math.min(Math.max(blocks, byWords), EXACT_COPY_MAX_SLIDES))
}

/** ENG-918 — words of draft a slide is sized to when a block is split across slides. */
export const OWN_COPY_WORDS_PER_SLIDE = 25

/**
 * The copy up to its caption, and the caption (the text after the caption line, that line's own words
 * included). A caption pasted ABOVE the slides is not where they end: the cut is the first caption line
 * after a slide marker.
 */
function splitOwnCopyCaption(operatorCopy: string | null | undefined): { text: string; caption: string | null } {
  const full = operatorCopy?.replace(/\r\n?/g, '\n') ?? ''
  const firstMarker = full.search(new RegExp(SLIDE_MARKER.source, 'imu'))
  const caption = [...full.matchAll(new RegExp(CAPTION_LINE.source, 'gimu'))].find((match) => (match.index ?? 0) > firstMarker)
  if (!caption) return { text: full, caption: null }
  const start = caption.index ?? 0
  return { text: full.slice(0, start), caption: full.slice(start + caption[0].length).trim() || null }
}

/** One slide of the operator's copy as they wrote it: the big line, and the rest. */
export interface OwnCopySlideText {
  headline: string
  body: string
}

export interface ExactCopyDeck {
  slides: OwnCopySlideText[]
  /** The copy's own caption ("CAPTION …"), verbatim; null when it has none. */
  caption: string | null
  /** Their "Sources:" lines, kept off the slides and the caption (the Sources gate refuses them): named for the reviewer. */
  droppedSourcesLines: string[]
}

/** A first line this long is a paragraph, not a headline: the slide is all body, with no headline. */
export const EXACT_COPY_HEADLINE_MAX_WORDS = 20
/** The render band own copy is held to (`INTENT_BOUNDS.maxSlides`). */
const EXACT_COPY_MAX_SLIDES = 20

const ROLE_WORD = String.raw`(?:cta|call\s+to\s+action|hook|cover|intro(?:duction)?|title|opening|closing|close|closer|outro|conclusion|ending|end|final|summary|takeaway)`
/** What follows "SLIDE 11" when it only names the slide's role: "— CTA", "(Hook):", "| Closing". */
const ROLE_PREFIX = new RegExp(String.raw`^(?:[ \t:—–|)\]]|[-.*#/]+(?=[ \t]))*(?:[([][ \t]*)?${ROLE_WORD}(?:[ \t]*[,&/+][ \t]*${ROLE_WORD})*[ \t*#]*[)\]]?[ \t*#]*(?:(?:[:—–|]+|-+(?=[ \t]))[ \t]*|(?=\n)|$)`, 'i')
/**
 * The separator between a slide marker and the words on its line: "Slide 1: …", "SLIDE 2 — …",
 * "**Slide 3**". A "-", "#", "*", "/" or "." is one only before a space: "#1 mistake", "-40%" are words.
 */
const MARKER_SEPARATOR = /^(?:[ \t:—–|)\]]+|[-.*#/]+(?=[ \t\n]|$))+/
/** A labelled line: "Headline: …", "Body: …", "Visual: …". */
const FIELD_LABEL = /^[^\p{L}\p{N}\n]*(headline|heading|title|hook|body|subhead(?:line|ing)?|sub[\s-]heading|text|copy|visual|visuals|image|photo|picture|graphic|design|note|notes)\s*:\s*/iu

function labelKind(label: string): 'headline' | 'body' | 'direction' | 'plain' {
  const word = label.toLowerCase()
  if (/^(?:headline|heading|title|hook)$/.test(word)) return 'headline'
  if (/^(?:body|subhead|sub)/.test(word)) return 'body'
  if (/^(?:text|copy)$/.test(word)) return 'plain'
  return 'direction'
}

/** ENG-2508 — one part of a `"A" / "B"` line: words wrapped in straight or curly double quotes. */
const QUOTED_PART = /^["“”]([^"“”]+)["“”]$/u

/**
 * ENG-2508 (staging fee2a8f3, Calm Runners: the cover shipped `"Your long-run bottle" / "Built for the whole run."`) — a
 * headline that is two or more quoted parts joined by slashes is a headline and its next lines (an operator's
 * `"headline" / "body"`), never one headline: the first part, unquoted, and the rest. Null for anything else: a real quote
 * (`"They never look long-term."`), a quote inside a headline, a slash among ordinary words. PURE.
 */
export function headlineOptionPair(headline: string | null | undefined): { headline: string; rest: string[] } | null {
  const parts = (headline ?? '').trim().split(/\s*\/\s*/)
  if (parts.length < 2) return null
  const words = parts.map((part) => QUOTED_PART.exec(part)?.[1]?.trim())
  if (words.some((part) => !part)) return null
  const [first, ...rest] = words as string[]
  return { headline: first, rest }
}

/**
 * ENG-975 — one slide's text, split deterministically. Lines labelled "Headline:" / "Body:" go where
 * they say; "Visual: …" / "Image: …" / "Note: …" lines are the operator's direction, never slide words.
 * Otherwise the first line is the headline when it is a line, not a paragraph (at most
 * {@link EXACT_COPY_HEADLINE_MAX_WORDS} words), and every other line is the body; a longer first line
 * makes the whole slide body with no headline. Null for a slide with no words.
 */
function exactCopySlide(block: string): OwnCopySlideText | null {
  const headline: string[] = []
  const body: string[] = []
  const plain: string[] = []
  let labelled = false
  let target: 'headline' | 'body' | 'plain' = 'plain'
  for (const raw of block.split('\n')) {
    const line = raw.trim()
    if (!line || /^(?:-{3,}|\*{3,}|_{3,})$/.test(line)) continue
    const label = FIELD_LABEL.exec(line)
    const text = label ? line.slice(label[0].length).trim() : line
    // Review round 1 — a direction ("Visual: …") is that one line; the copy after it is still copy. A
    // "Sources:" line is no slide copy either: the piece's verified sources are cited for it, and the
    // Sources gate refuses a deck that carries a list of its own.
    if ((label && labelKind(label[1]) === 'direction') || hasUntrustedSourcesMarker(line)) continue
    if (label) {
      const kind = labelKind(label[1])
      target = kind === 'direction' ? target : kind
      if (target === 'headline' || target === 'body') labelled = true
    }
    if (!text) continue
    if (target === 'headline') headline.push(text)
    else if (target === 'body') body.push(text)
    else plain.push(text)
  }
  if (labelled) {
    const slide = { headline: headline.join('\n'), body: [...plain, ...body].join('\n') }
    return slide.headline || slide.body ? slide : null
  }
  if (plain.length === 0) return null
  // ENG-2508 — a first line written `"headline" / "body"` is those two parts.
  const pair = headlineOptionPair(plain[0])
  if (pair) return { headline: pair.headline, body: [...pair.rest, ...plain.slice(1)].join('\n') }
  return passageWords(plain[0]).length <= EXACT_COPY_HEADLINE_MAX_WORDS
    ? { headline: plain[0], body: plain.slice(1).join('\n') }
    : { headline: '', body: plain.join('\n') }
}

/** The blocks of text the copy lays out as slides, in order, by the same marks `ownCopySlideCount` reads. */
function exactCopyBlocks(text: string): string[] | null {
  const markers = [...text.matchAll(SLIDE_MARKER)]
  if (markers.length >= 2) {
    const numbers = markers.map((match) => Number(match[1]))
    // "Slide 1 text: …" then "Slide 1 visual: …" is one slide; a marker out of order says nothing.
    if (numbers[0] < 1 || numbers.some((n, index) => index > 0 && n < numbers[index - 1])) return null
    const blocks: string[] = []
    markers.forEach((match, index) => {
      const start = (match.index ?? 0) + match[0].length
      const end = markers[index + 1]?.index ?? text.length
      // The marker line's own words, past any role label ("— CTA"), open the slide.
      const block = text.slice(start, end).replace(ROLE_PREFIX, '').replace(MARKER_SEPARATOR, '')
      if (index > 0 && numbers[index] === numbers[index - 1]) blocks[blocks.length - 1] += `\n${block}`
      else blocks.push(block)
    })
    // Review round 1 — markers that start at "SLIDE 2" leave the words above them as the cover; markers
    // from "SLIDE 1" leave a title or a "Pillar:" note, never a slide.
    const above = text.slice(0, markers[0].index ?? 0)
    if (numbers[0] > 1 && passageWords(above).length > 0) blocks.unshift(above)
    return blocks
  }

  const paragraphs = text.split(/\n\s*\n/).map((paragraph) => paragraph.trim()).filter(Boolean)
  const numbered = paragraphs.map((paragraph) => NUMBERED_PARAGRAPH.exec(paragraph))
  const numbers = numbered.filter((match): match is RegExpExecArray => match !== null).map((match) => Number(match[1]))
  if (numbers.length >= 2 && numbered[0] && numbers.every((n, index) => n === index + 1)) {
    const blocks: string[] = []
    // Their numbers are their words ("1. Ship fast"): kept, only a markdown "**" around one dropped.
    paragraphs.forEach((paragraph, index) => {
      if (numbered[index]) blocks.push(paragraph.replace(/^\*\*(\d{1,2}[.):/]?)\*\*/, '$1'))
      else blocks[blocks.length - 1] += `\n${paragraph}`
    })
    return blocks
  }

  if (BREAK_LINE.test(text)) return text.split(new RegExp(BREAK_LINE.source, 'gmu'))
  // Plain paragraphs are its slides; a single paragraph, its lines.
  return paragraphs.length >= 2 ? paragraphs : text.split('\n')
}

/**
 * ENG-975 — the operator's copy as the deck, word for word, when they asked for it exactly ("exact copy",
 * "do not change anything"): every slide it lays out (`ownCopySlideCount`'s marks: "SLIDE N" lines,
 * numbered paragraphs, `---` breaks; else its paragraphs, else its lines), each split into headline and
 * body by {@link exactCopySlide}, and its own caption. Text before the first "SLIDE 1" (a title, a
 * "Pillar:" note) is not a slide. No writer, no rewrite, no closer: the words on the slides are theirs.
 * Null when it cannot be split into 1–20 slides, or its markers run out of order.
 */
export function exactCopyDeck(operatorCopy: string | null | undefined): ExactCopyDeck | null {
  const { text, caption } = splitOwnCopyCaption(operatorCopy)
  const blocks = exactCopyBlocks(text)
  const slides = (blocks ?? []).map(exactCopySlide).filter((slide): slide is OwnCopySlideText => slide !== null)
  if (slides.length === 0 || slides.length > EXACT_COPY_MAX_SLIDES) return null
  const ownCaption = caption ?? captionAboveSlides(text)
  const droppedSourcesLines = [...text.split('\n'), ...(ownCaption ?? '').split('\n')]
    .map((line) => line.trim())
    .filter((line) => line && hasUntrustedSourcesMarker(line))
  return { slides, caption: withoutSourcesLines(ownCaption), droppedSourcesLines }
}

/** A caption's own "Sources:" lines are dropped like a slide's: the piece's verified sources are cited for it. */
function withoutSourcesLines(caption: string | null): string | null {
  if (!caption) return null
  return caption.split('\n').filter((line) => !hasUntrustedSourcesMarker(line)).join('\n').trim() || null
}

/** A caption pasted ABOVE the "SLIDE 1" line: the words from its caption line up to that line. */
function captionAboveSlides(text: string): string | null {
  const firstMarker = text.search(new RegExp(SLIDE_MARKER.source, 'imu'))
  if (firstMarker <= 0) return null
  const above = text.slice(0, firstMarker)
  const label = new RegExp(CAPTION_LINE.source, 'imu').exec(above)
  return label ? above.slice((label.index ?? 0) + label[0].length).trim() || null : null
}

/**
 * ENG-975 — the post caption of an exact-copy deck: the copy's own caption, else its slides' words in
 * order, a slide per paragraph, cut at a whole slide within `maxChars`. Nothing written for it.
 */
export function exactCopyCaption(deck: ExactCopyDeck, maxChars: number): string {
  if (deck.caption) return deck.caption
  let caption = ''
  for (const slide of deck.slides) {
    const paragraph = [slide.headline, slide.body].filter(Boolean).join('\n')
    const next = caption ? `${caption}\n\n${paragraph}` : paragraph
    if (next.length > maxChars) break
    caption = next
  }
  return caption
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
/** A stop that ends a short word or initials ("Dr.", "St.", "U.S.") does not end a sentence. */
const SUBJECT_ABBREVIATION = /(?:^|[\s(])(?:\p{L}{1,3}|(?:\p{L}\.)+\p{L})$/u

/**
 * ENG-1528 — a client idea's subject: its first sentence (past a list number, never at "Dr." or
 * "U.S."), clipped, without the closing stop; three words or fewer reads as no sentence, and the
 * own-copy subject is used. PURE.
 */
export function clientIdeaSubject(idea: string): string {
  const line = (idea.trim().split('\n')[0] ?? '').replace(/^\s*(?:[-*•]\s+|\d+[.)]\s+)/, '')
  let end = line.length
  for (const match of line.matchAll(/[.!?](?=\s)/g)) {
    const at = match.index ?? 0
    if (match[0] === '.' && SUBJECT_ABBREVIATION.test(line.slice(0, at))) continue
    end = at
    break
  }
  const first = line.slice(0, end).replace(/[.!?]+$/, '').trim()
  return first.split(/\s+/).length > 3 ? clip(first, OWN_COPY_TITLE_MAX_CHARS) : ownCopySubject(idea)
}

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
  /** ENG-975 — the operator asked for the copy exactly as written: the deck is it, word for word. */
  exact?: boolean
  /**
   * ENG-980 — the draft's sentences that are the brand's own claims (labelled, never judged against
   * the news) and the ones about the brand that stay checked. Read by the server from the operator's
   * own words when the row is made; the claim gate reads them back from this server-owned row only.
   */
  brandClaims?: BrandClaimReading
  /**
   * ENG-1528 — where the draft came from when it is NOT the operator's typed words: a client idea the
   * server read off the knowledge shelf (`decideClientIdea`). Server-owned, on the row only, never on
   * `runs.metadata` (client-writable). Every idea-specific rule keys on this, never on a tool argument.
   */
  origin?: OwnCopyOrigin
}

/** ENG-1528 — a draft read off the client's knowledge shelf: an idea, by its shelf item. */
export interface OwnCopyOrigin {
  kind: 'knowledge_idea'
  item_id: string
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
      exact?: true
      brand_claims?: BrandClaim[]
      brand_claims_checked?: CheckedBrandSentence[]
      origin?: OwnCopyOrigin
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
  const idea = identity.origin?.kind === 'knowledge_idea'
  // ENG-1528 — an idea's subject is its first sentence ("How we choose which school gets a lantern"),
  // not three of its words ("school, parents, choose").
  const subject = idea ? clientIdeaSubject(text) : ownCopySubject(text)
  return {
    title: clip(`${idea ? 'Client idea' : 'Own copy'}: ${subject}`, OWN_COPY_TITLE_MAX_CHARS),
    search_keyword: subject,
    summary: clip(text, OWN_COPY_SUMMARY_MAX_CHARS),
    deep_research_article: [
      "## The brand's own copy",
      idea
        // ENG-1528 — two or three lines to develop, not a draft to keep: the writer builds the piece out
        // of it in the client's voice, from what the client knows. Nothing in it has been checked.
        ? "The client's own idea, from their knowledge shelf: a starting point to develop into the piece in their voice, from what they know. Its opinions are the brand's own; none of its facts or figures has been checked. "
          + "Write its figures as the brand says them, in its voice (\"we reached…\"), never as checked fact. A person checks every figure before the piece is published, so the piece never mentions checking, verifying or confirming anything, this idea, or the client's material: it speaks to its reader only."
        : "The operator's own draft. The piece is built from it, and its opinions are the brand's own.",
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
        ...(identity.exact ? { exact: true as const } : {}),
        ...(identity.brandClaims?.claims.length ? { brand_claims: identity.brandClaims.claims } : {}),
        ...(identity.brandClaims?.checked.length ? { brand_claims_checked: identity.brandClaims.checked } : {}),
        ...(identity.origin ? { origin: identity.origin } : {}),
      },
    },
  }
}

export interface OwnCopyArticle {
  /** The stored draft; empty when the row carries none (it is then never checked as clean). */
  draft: string
  /** What the draft's facts are checked against. Empty when research found nothing. */
  supportingResearch: string
  /** ENG-975 — made word for word (`exactCopyDeck`): no writer, no rewrite, no closer. */
  exact?: boolean
  /** ENG-980 — the brand's own claims in the draft (labelled, not judged against the news). */
  brandClaims?: BrandClaim[]
  /** ENG-980 — sentences about the brand that stay checked (a competitor, health / money / legal, regulated). */
  checkedBrandSentences?: CheckedBrandSentence[]
  /** ENG-1528 — a client idea read off the knowledge shelf (see {@link OwnCopyOrigin}). */
  origin?: OwnCopyOrigin
}

/** ENG-1528 — true for a row whose draft is a client idea from the shelf (read off the row, never an argument). */
export function isClientIdeaArticle(article: OwnCopyArticle | null | undefined): boolean {
  return article?.origin?.kind === 'knowledge_idea'
}

/** ENG-1528 — the formats a client idea may become in v1: a script or an article (modality `text`). */
export const CLIENT_IDEA_MODALITIES: ReadonlySet<string> = new Set(['text'])

/**
 * The formats an own-copy row may be generated as, read off the row: the operator's own draft is made
 * into a carousel only (ENG-893), a client idea from the shelf into {@link CLIENT_IDEA_MODALITIES} only.
 */
export function ownCopyRowAllowsModality(article: OwnCopyArticle, modality: string | null | undefined): boolean {
  if (!modality) return false
  return isClientIdeaArticle(article) ? CLIENT_IDEA_MODALITIES.has(modality) : modality === 'carousel'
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
  return {
    draft,
    supportingResearch,
    exact: record.exact === true,
    brandClaims: readBrandClaimList(record.brand_claims),
    checkedBrandSentences: readCheckedBrandSentences(record.brand_claims_checked),
    ...(readOrigin(record.origin) ? { origin: readOrigin(record.origin)! } : {}),
  }
}

function readOrigin(raw: unknown): OwnCopyOrigin | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const value = raw as Record<string, unknown>
  return value.kind === 'knowledge_idea' && typeof value.item_id === 'string' && value.item_id
    ? { kind: 'knowledge_idea', item_id: value.item_id }
    : null
}

/**
 * ENG-980 fix-up — a brand whose claims are ALWAYS checked (a compliance jurisdiction, or the Brand Kit
 * switch "Always check brand claims"): labels saved on the row before the switch was on no longer exempt
 * anything. Each becomes a checked sentence (a regulated client), so the slides, the class and the review
 * box judge it like any other claim. Unchanged otherwise.
 */
export function withoutBrandExemptions<T extends OwnCopyArticle | null>(article: T, alwaysChecked: boolean): T {
  if (!article || !alwaysChecked || !article.brandClaims?.length) return article
  return {
    ...article,
    brandClaims: [],
    checkedBrandSentences: [
      ...(article.checkedBrandSentences ?? []),
      ...article.brandClaims.map((claim) => ({ text: claim.text, reason: 'regulated' as const, words: [] })),
    ],
  }
}

/**
 * The draft's specific claims (a figure, a name, a date, a word of scale or a superlative) that neither
 * the supporting research nor the text of a cited source contains, each as a whole token. The ONE list:
 * the slides are flagged with it, the rest are listed for the reviewer as reworded or dropped, and
 * the piece's class is derived from it.
 *
 * ENG-980 — the brand's own claims (`brandClaims`: the operator's own words about the brand) are taken
 * out of the draft first: they are labelled, not judged. Every other sentence is judged as before, so a
 * false news fact beside a brand claim is still flagged. A sentence about the brand that stays checked
 * (health / money / legal) also names those words, unless the evidence has them.
 */
export function ownCopyUnsupportedClaims(article: OwnCopyArticle, sources: readonly Source[]): string[] {
  const evidence = [
    article.supportingResearch,
    ...sources.map((source) => [source.title, source.source_name, source.excerpt].filter(Boolean).join(' ')),
  ].join('\n')
  const judged = withoutSentences(article.draft, (article.brandClaims ?? []).map((claim) => claim.text))
  const claims = operatorClaimsUnsupported(judged, evidence)
  const evidenceWords = new Set(passageWords(evidence))
  for (const sentence of article.checkedBrandSentences ?? []) {
    if (sentence.reason !== 'sensitive' && sentence.reason !== 'regulated') continue
    for (const word of sentence.words) {
      const token = word.split(/\s+/)[0]
      if (token && !evidenceWords.has(token.toLocaleLowerCase()) && !claims.includes(token)) claims.push(token)
    }
  }
  return claims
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

/** How many brand claims the result names outright (the rest are counted in the note). */
const MAX_NAMED_BRAND_CLAIMS = 8
const BRAND_CLAIM_RESULT_MAX_CHARS = 200

const CHECKED_WHY: Record<CheckedBrandSentence['reason'], string> = {
  regulated: 'a regulated client',
  competitor: 'names a competitor',
  sensitive: 'a health, money or legal claim',
  reported: 'reports news',
}

export interface BrandClaimsResult {
  /** The operator's own claims about the brand, labelled for the team: never fact-checked against the news. */
  labelled: Array<{ text: string; label: 'Opinion' | 'Brand claim' }>
  /** Sentences about the brand that stay checked, and why. */
  checked: Array<{ text: string; why: string }>
  note: string
}

/**
 * ENG-980 — what `generate_full_pipeline` tells the model about the brand's own claims, as a FIELD
 * (ENG-577: a capability the model is not told about is one it never uses). Read from the copy the
 * pipeline just wrote. Empty for a piece with none. Both producers of the result emit it.
 */
export function brandClaimResultFields(carouselCopy: unknown): { brandClaims?: BrandClaimsResult } {
  const record = carouselCopy && typeof carouselCopy === 'object' && !Array.isArray(carouselCopy) ? carouselCopy as Record<string, unknown> : {}
  const claims = readBrandClaimList(record.brand_claims)
  const checked = readCheckedBrandSentences(record.brand_claims_checked)
  if (claims.length === 0 && checked.length === 0) return {}
  const short = (text: string) => clip(text, BRAND_CLAIM_RESULT_MAX_CHARS)
  const more = Math.max(0, claims.length - MAX_NAMED_BRAND_CLAIMS) + Math.max(0, checked.length - MAX_NAMED_BRAND_CLAIMS)
  const note = [
    claims.length > 0
      ? "The operator's own words about the brand are in the piece as the brand's own claims: labelled for the team as Opinion or Brand claim (never printed on the post) and not fact-checked against the news."
      : '',
    checked.length > 0
      ? "Some sentences about the brand stay checked (a competitor named, a health, money or legal claim, news reported, or a regulated client): they need a source or a person's approval."
      : '',
    'Every other sentence is checked as usual. Tell the operator which lines are labelled and which stay checked.',
    more > 0 ? `${more} more not named here.` : '',
  ].filter(Boolean).join(' ')
  return {
    brandClaims: {
      labelled: claims.slice(0, MAX_NAMED_BRAND_CLAIMS).map((claim) => ({
        text: short(claim.text),
        label: claim.kind === 'product_claim' ? 'Brand claim' : 'Opinion',
      })),
      checked: checked.slice(0, MAX_NAMED_BRAND_CLAIMS).map((sentence) => ({ text: short(sentence.text), why: CHECKED_WHY[sentence.reason] })),
      note: clip(note, OWN_COPY_NOTE_MAX_CHARS),
    },
  }
}
