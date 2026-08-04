/**
 * ENG-126 U10 — the human reference corpus (R28).
 *
 * WHY THIS ARM EXISTS
 * -------------------
 * The residual figure cannot come back against the plan: the harness imports the very module the
 * filter runs, so it measures the filter's coverage of its own catalogue. This arm can. It runs the
 * same catalogue over prose THIS PLATFORM DID NOT WRITE and reports each rule's flags per 1,000
 * words. A rule that fires harder on human copy than on generated copy is measuring register, not
 * machine authorship, and no tuning fixes an instrument pointed at the wrong thing.
 *
 * The risk is not hypothetical. The catalogue is built from English-Wikipedia editing norms and two
 * US-authored skills — the same class of instrument Liang et al. measured at a 61.3% false-positive
 * rate on non-native English writers. This platform generates Malaysian and Gulf copy.
 *
 * WHAT COUNTS AS THE CORPUS, AND WHAT DOES NOT
 * --------------------------------------------
 * Client-published articles from a workspace's connected WordPress site or its verified website
 * URL, dated BEFORE that workspace's first generated piece. It is deliberately NOT the brand-kit
 * evidence store: that holds images, colours and fonts, and its only prose is scraped social copy
 * its own migration marks untrusted.
 *
 * THE FLOOR IS A REFUSAL, NOT A WARNING
 * -------------------------------------
 * 40 pieces across at least 5 workspaces. Below it the arm reports NO rate and every rule ships
 * detect-and-record only. A rate computed from three blog posts would look like a measurement and
 * decide which rules edit a masthead's voice.
 *
 * Pure logic only — the fetching lives in `scripts/corpus/build-human-reference.ts`, so the
 * dating rule, the floor and the host check are testable without a production credential.
 */

import { validateExternalURL } from '../../net/safe-fetch'
import { PATTERN_IDS, type PatternId } from './catalogue'

/** R28's floor. Both halves must hold. */
export const CORPUS_MIN_PIECES = 40
export const CORPUS_MIN_WORKSPACES = 5

/** A piece is only useful if it is long enough for a rate to mean anything. */
export const CORPUS_MIN_CHARS = 200

/** Per-fetch byte budget. A client's archive page can be megabytes of markup. */
export const CORPUS_MAX_BYTES_PER_FETCH = 2 * 1024 * 1024

export interface HumanCorpusPiece {
  readonly id: string
  readonly workspace: string
  readonly url: string
  /** ISO date the client published it. */
  readonly publishedAt: string
  readonly text: string
}

export interface HumanCorpusFixture {
  readonly builtAt: string
  readonly workspaces: number
  readonly meetsFloor: boolean
  readonly floorNote: string
  readonly pieces: readonly HumanCorpusPiece[]
}

/**
 * SSRF: the corpus fetches operator-configured hosts, but a `site_url` is a stored string and a
 * stored string is not a trusted one. Same predicate the rest of the repo uses.
 */
export function assertCorpusHostAllowed(url: string): void {
  validateExternalURL(url)
}

/**
 * R28's dating rule: a piece must predate the workspace's FIRST generated output.
 *
 * Anything published after that date may itself have come out of this platform, which would make
 * the reference corpus a mirror of the thing it is supposed to be independent of.
 *
 * FAILS CLOSED ON AN UNKNOWN GENERATION HISTORY. This returned `true` for a null
 * `firstGeneratedAt` — "the workspace has generated nothing; everything predates it" — which is a
 * guess, not a fact: `content_outputs` returning no row also happens when the query is scoped to a
 * workspace id that never matched, or when the outputs were pruned. The one committed corpus was
 * built through that branch and admitted 24 pieces off a TEST blog carrying this pipeline's own
 * fingerprints. Since this corpus is the sole input to `detectOnlyPatterns`, contamination
 * calibrates the false-positive arm against AI writing and switches off exactly the rules that
 * work. An unprovable workspace is now excluded, not admitted wholesale.
 */
export function isBeforeFirstGenerated(publishedAt: string, firstGeneratedAt: string | null): boolean {
  if (!firstGeneratedAt) return false
  const published = Date.parse(publishedAt)
  const firstGenerated = Date.parse(firstGeneratedAt)
  if (Number.isNaN(published) || Number.isNaN(firstGenerated)) return false // undatable ⇒ excluded
  return published < firstGenerated
}

/**
 * A provenance check that does not depend on a date at all.
 *
 * The dating rule can only exclude what it can date. This catches the other direction: a piece
 * carrying the structural Sources footnote this pipeline appends is our own output regardless of
 * when it was published, and must never count as human reference prose.
 */
export function looksPlatformGenerated(text: string): boolean {
  return /\n\s*Sources:\s*\n/.test(text) || /\n---\s*\n\s*Sources\b/.test(text)
}

export interface FloorVerdict {
  readonly meetsFloor: boolean
  readonly pieces: number
  readonly workspaces: number
  readonly note: string
}

export function evaluateCorpusFloor(pieces: readonly HumanCorpusPiece[]): FloorVerdict {
  const workspaces = new Set(pieces.map((p) => p.workspace)).size
  const meetsFloor = pieces.length >= CORPUS_MIN_PIECES && workspaces >= CORPUS_MIN_WORKSPACES
  return {
    meetsFloor,
    pieces: pieces.length,
    workspaces,
    note: meetsFloor
      ? `${pieces.length} pieces across ${workspaces} workspaces meets the floor (${CORPUS_MIN_PIECES}/${CORPUS_MIN_WORKSPACES}).`
      : `${pieces.length} pieces across ${workspaces} workspaces is below the floor (${CORPUS_MIN_PIECES}/${CORPUS_MIN_WORKSPACES}); no rate may be read from it.`,
  }
}

/**
 * R28's per-rule gate. Flags per 1,000 words on the human corpus above this and the rule ships
 * detect-and-record only, never auto-fix.
 */
export const FALSE_POSITIVE_THRESHOLD_PER_1000 = 8

export interface RuleRateLike {
  readonly patternId: PatternId
  readonly per1000: number
}

/**
 * Which rules may only detect and record.
 *
 * Below the floor this is EVERY rule. That is the whole point of a floor: an unmeasured catalogue
 * gets the same treatment as a catalogue measured to be wrong, because both are "we do not know",
 * and the failure mode being guarded against is editing a masthead's voice on a guess.
 */
export function detectOnlyPatterns(
  floor: FloorVerdict,
  rates: readonly RuleRateLike[],
  threshold = FALSE_POSITIVE_THRESHOLD_PER_1000,
): PatternId[] {
  if (!floor.meetsFloor) return [...PATTERN_IDS]
  return rates.filter((r) => r.per1000 > threshold).map((r) => r.patternId)
}

/**
 * Turn a WordPress REST post into plain text.
 *
 * Deliberately crude: entity-decode, drop tags, collapse whitespace. The catalogue's rules run over
 * markdown-ish prose, and feeding them raw HTML would make every rule a tag detector.
 */
export function htmlToPlainText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li)>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#8217;/g, '’')
    .replace(/&#8220;/g, '“')
    .replace(/&#8221;/g, '”')
    .replace(/&#8212;/g, '—')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
