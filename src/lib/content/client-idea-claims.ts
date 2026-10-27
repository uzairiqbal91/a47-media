/**
 * ENG-1528 — the check on a piece written from a client's idea (knowledge shelf). PURE.
 *
 * No news research stands behind such a piece, and a clean own-copy piece with no sources would publish
 * freely (`publish-sources.ts`), with the claim judge skipping it (no excerpts). So an idea piece is
 * ALWAYS for a person to approve: this check never makes it clean, it only tells that person what to look
 * at. It lists, from the written title and body:
 *   - every figure no confirmed fact or cited source carries (`inventedFigures`, with the brand-claim
 *     words — "first", "best", "award-winning" — checked in every sentence, as for own copy);
 *   - the names, dates and scale words the own-copy check finds unbacked (`writtenClaims`, computed by
 *     the caller with `ownCopyUnsupportedClaims` against the same support);
 *   - (never an ordinary word written with a capital — "Power" in a title-case headline — that the piece
 *     or the idea also uses in lower case, nor a word only used in headings — "## Spot", "**The Spot**",
 *     "## Spot: The Lounge Took Over the Ad", a title-case title; two names side by side in the body read as one,
 *     "Eiffel Tower");
 *   - the idea's own unbacked claims that the written piece carries (one it left out cannot mislead a
 *     reader; the idea's format words — "60-second" — would only be noise), except words of the brand's
 *     own name.
 * The brand's own names are not claims: "Torchlight 10" is a name, not a figure, so the written piece is
 * read with them blanked out ({@link withoutBrandNames}).
 * Support is the supporting research (none: there is no news search), the cited sources and the
 * confirmed facts — never the knowledge brief, the shelf or the instructions, which are background.
 */
import { headingLineText } from './article-body'
import { MONTH } from './carousel-copy-meaning'
import { allowedYearsAt, buildClaimWordPool, buildNumberPool, inventedFigures } from './source-numbers'

export interface ClientIdeaClaimsRecord {
  version: 1
  origin: 'knowledge_idea'
  /** flagged: something to check is listed. review: nothing found, still a person's call. unchecked: no text. */
  status: 'flagged' | 'review' | 'unchecked'
  claims: string[]
}

export const CLIENT_IDEA_CLAIMS_SHOWN = 40

/**
 * The text with each brand name (and its possessive: "Torchlight 10’s") blanked out, so a figure in the
 * name is never read as a claim. Longest name first; a name is matched whole, ignoring case. PURE.
 */
export function withoutBrandNames(text: string, brandNames: readonly string[] | undefined): string {
  const names = [...new Set((brandNames ?? []).map((name) => name.trim()).filter((name) => name.length >= 2))]
    .sort((a, b) => b.length - a.length)
  return names.reduce((out, name) => {
    const words = name.split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')
    return out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${words}(?:['’]s)?(?![\\p{L}\\p{N}])`, 'giu'), ' ')
  }, text)
}

/** A run of three or more capitalised words in a comma list: "Listen, Assess, Map, Power". */
const CAPITALISED_LIST = /(?:\p{Lu}\p{Ll}+,\s+){2,}(?:and\s+)?\p{Lu}\p{Ll}+/gu

/**
 * Is this "name" an ordinary word written with a capital ("Power" in a title-case headline, "Assess" in
 * "Listen, Assess, Map, Power")? One capitalised word, never a month ("May" is a date), that the piece or
 * the idea also uses in lower case — in either number, "Schools" / "school", "City" / "cities" — and
 * whose every capitalised use in the piece is in the headline (its first line), in a heading where its
 * capital says nothing ({@link capitalSaysNothing}), at the start of a sentence, or in such a list. A
 * name used mid-sentence ("we asked Will") stays. PURE.
 */
function isOrdinaryWord(claim: string, written: string, idea: string): boolean {
  if (!/^\p{Lu}\p{Ll}+$/u.test(claim) || MONTH.test(claim)) return false
  const lowerCase = new RegExp(`(?<![\\p{L}\\p{N}])(?:${numberForms(claim.toLocaleLowerCase()).join('|')})(?![\\p{L}\\p{N}])`, 'u')
  if (![written, idea].some((text) => lowerCase.test(text))) return false
  const headlineEnd = written.indexOf('\n') < 0 ? written.length : written.indexOf('\n')
  const lists = [...written.matchAll(CAPITALISED_LIST)].map((match) => [match.index ?? 0, (match.index ?? 0) + match[0].length])
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${claim}(?![\\p{L}\\p{N}])`, 'gu')
  return [...written.matchAll(pattern)].every((match) => {
    const at = match.index ?? 0
    if (at < headlineEnd) return true
    if (/(?:^|[.!?:]["”’)]*\s+|\n\s*)$/u.test(written.slice(Math.max(0, at - 4), at)) || at === 0) return true
    const lineStart = written.lastIndexOf('\n', at - 1) + 1
    const lineEnd = written.indexOf('\n', at) < 0 ? written.length : written.indexOf('\n', at)
    if (capitalSaysNothing(written.slice(lineStart, lineEnd), pattern)) return true
    return lists.some(([from, to]) => at >= from && at < to)
  })
}

/**
 * A lower-case word and its simple singular / plural ("school" ⇄ "schools", "box" ⇄ "boxes", "city" ⇄
 * "cities"); a short word keeps its "s" ("Wes" is not "we"). Like "Will" / "will", a name only ever at a
 * sentence start whose singular the piece uses ("Wells" / "well") reads as ordinary. Letters only, so
 * safe inside a pattern. PURE.
 */
function numberForms(word: string): string[] {
  const forms = new Set([word, `${word}s`])
  if (/(?:s|x|z|ch|sh)$/u.test(word)) forms.add(`${word}es`)
  if (/[^aeiou]y$/u.test(word)) forms.add(`${word.slice(0, -1)}ies`)
  if (/ies$/u.test(word)) forms.add(`${word.slice(0, -3)}y`)
  else if (/(?:s|x|z|ch|sh)es$/u.test(word)) forms.add(word.slice(0, -2))
  else if (/^\p{L}{3,}[^s]s$/u.test(word)) forms.add(word.slice(0, -1))
  return [...forms]
}

// ENG-1651 — a heading line is a Markdown heading ("## Spot") OR a bold label line ("**The Spot**"):
// the writer labels a script's sections either way.
const isHeadingLine = (line: string): boolean => headingLineText(line) !== null

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The words a title-case heading leaves in lower case: "Price the Product You Are Buying from Them". */
const TITLE_CASE_SMALL_WORDS = new Set([
  'a', 'an', 'the', 'and', 'but', 'or', 'nor', 'for', 'so', 'yet', 'as', 'at', 'by', 'in', 'of', 'off', 'on',
  'onto', 'per', 'to', 'up', 'via', 'vs', 'from', 'into', 'over', 'than', 'that', 'upon', 'with',
])

/** Is this text in title case: every word but the small ones ("the", "of", "with") capitalised? PURE. */
function isTitleCase(text: string): boolean {
  const words = text.split(/\s+/).filter((word) => /^\p{L}/u.test(word))
  return words.length > 0
    && words.every((word) => /^\p{Lu}/u.test(word) || TITLE_CASE_SMALL_WORDS.has(word.toLocaleLowerCase().replace(/\P{L}+$/u, '')))
}

/**
 * Is line `index` of the written piece its title in title case ("How Schools Are Selected")? The caller
 * puts the title on the first line; with no title that line is the body's, so a sentence-case first line,
 * or one that ends a sentence ("Meet Jamal Rahman."), is never taken for one. PURE.
 */
function isTitleLine(line: string, index: number): boolean {
  return index === 0 && !isHeadingLine(line) && !/[.!]["”’)]*\s*$/u.test(line) && isTitleCase(line)
}

/**
 * Does the capital of each use of `pattern` on this heading line (Markdown or bold label) say nothing? Yes when the
 * heading is in title case, or the use opens the heading or follows a colon ("## Spot: why it works"). PURE.
 */
function capitalSaysNothing(line: string, pattern: RegExp): boolean {
  const heading = headingLineText(line)
  if (heading === null) return false
  if (isTitleCase(heading)) return true
  return [...heading.matchAll(pattern)].every((match) => /^\s*$|[.!?:]\s+$/u.test(heading.slice(0, match.index ?? 0)))
}

/**
 * ENG-1578 / ENG-1596 — is this "name" only ever in the piece's title and section headings ("Spot" from
 * "## Spot", "Took" from "## Spot: The Lounge Took Over the Ad", "Selected" from the title "How Schools
 * Are Selected")? At least one use, and every use, whatever the length, in a title-case title
 * ({@link isTitleLine}) or on a Markdown heading line where its capital says nothing
 * ({@link capitalSaysNothing}). A name the body also uses, one mid-way through a sentence-case title or
 * heading ("## Why we backed Khazanah"), or a date or figure, stays. PURE.
 */
function isHeadingOnly(claim: string, written: string): boolean {
  if (/\d/.test(claim)) return false
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(claim)}(?![\\p{L}\\p{N}])`, 'gu')
  const used = written.split('\n').map((line, index) => ({ line, index })).filter(({ line }) => line.match(pattern))
  return used.length > 0 && used.every(({ line, index }) => isTitleLine(line, index) || capitalSaysNothing(line, pattern))
}

/** A day of the week: "Tuesday" is a date, never half of a name. */
const WEEKDAY = /^(?:mon|tues|wednes|thurs|fri|satur|sun)day$/i

/**
 * ENG-1596 — the listed names with two written side by side in the body read as one ("Eiffel" + "Tower"
 * → "Eiffel Tower"). Only neighbours on the list, only words (never a figure or a date), only where the
 * whole joined name stands on a body line — never words that just meet in a title-case heading. PURE.
 */
function joinAdjacentNames(claims: readonly string[], written: string): string[] {
  const body = written.split('\n').filter((line, index) => !isHeadingLine(line) && !isTitleLine(line, index)).join('\n')
  const isWord = (claim: string) => /^\p{Lu}[\p{L}'’-]*$/u.test(claim) && !MONTH.test(claim) && !WEEKDAY.test(claim)
  const joined: string[] = []
  for (const claim of claims) {
    const last = joined[joined.length - 1]
    const lastWord = last?.split(' ').pop()
    if (last && lastWord && isWord(lastWord) && isWord(claim)
      && new RegExp(`(?<![\\p{L}\\p{N}])${[...last.split(' '), claim].map(escapeRegExp).join('[ \\t]+')}(?![\\p{L}\\p{N}])`, 'u').test(body)) {
      joined[joined.length - 1] = `${last} ${claim}`
    } else {
      joined.push(claim)
    }
  }
  return joined
}

/** Is this claim only words of a brand name ("10", "10’s", "Torchlight 10")? PURE. */
function isPartOfBrandName(claim: string, brandNames: readonly string[] | undefined): boolean {
  const words = claim.replace(/['’]s$/i, '').trim().toLocaleLowerCase()
  if (!words) return false
  return (brandNames ?? []).some((name) => ` ${name.trim().toLocaleLowerCase().replace(/\s+/g, ' ')} `.includes(` ${words} `))
}

export function clientIdeaClaims(input: {
  /** The written piece: its title and body. */
  written: string
  /** The idea as the client wrote it: a word it uses in lower case is no name in the piece. */
  idea?: string
  /** The idea's own unbacked claims (`ownCopyUnsupportedClaims` on the idea). */
  ideaClaims: readonly string[] | undefined
  /** The written piece's unbacked names, dates and scale words (`ownCopyUnsupportedClaims` on it). */
  writtenClaims: readonly string[] | undefined
  supportingResearch: string | null | undefined
  confirmedFacts: string | null | undefined
  sources: ReadonlyArray<{ excerpt?: string | null; title?: string | null }>
  brandNames?: readonly string[]
  now: Date
}): ClientIdeaClaimsRecord {
  const written = withoutBrandNames(input.written, input.brandNames).trim()
  if (!written) {
    const known = [...(input.ideaClaims ?? []), ...(input.writtenClaims ?? [])]
    return { version: 1, origin: 'knowledge_idea', status: 'unchecked', claims: [...new Set(known)].slice(0, CLIENT_IDEA_CLAIMS_SHOWN) }
  }
  // Read against the piece as written (a name that holds the brand's, "Torchlight 10 Foundation", is
  // kept); only a claim that is part of the brand's name ("10", "10’s") goes.
  const carried = input.written.toLocaleLowerCase()
  const known = [
    ...(input.ideaClaims ?? []).filter((claim) => carried.includes(claim.toLocaleLowerCase()) && !isPartOfBrandName(claim, input.brandNames)),
    ...(input.writtenClaims ?? []),
  ]
  const support = { sources: input.sources, operatorTexts: [input.supportingResearch, input.confirmedFacts], brandNames: input.brandNames, ownCopy: true }
  const figures = inventedFigures({ caption: written }, buildNumberPool(support), allowedYearsAt(input.now), buildClaimWordPool(support))
    .map((figure) => figure.surface)
  // Names only: a figure or a brand-claim word ("Best", "First") the figure check found always stays.
  const claims = [...new Set([
    ...joinAdjacentNames([...new Set(known)].filter((claim) => !isOrdinaryWord(claim, input.written, input.idea ?? '') && !isHeadingOnly(claim, input.written)), input.written),
    ...figures,
  ])]
  return { version: 1, origin: 'knowledge_idea', status: claims.length > 0 ? 'flagged' : 'review', claims: claims.slice(0, CLIENT_IDEA_CLAIMS_SHOWN) }
}
