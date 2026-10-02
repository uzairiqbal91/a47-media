/**
 * ENG-443 — refuse to persist a research "article" that reports the SEARCH, not the subject.
 *
 * Four rows on production are research failure messages wearing an article's clothes:
 *
 *   "Search Results Yield No Current Information on Lim Guan Eng in 2025"
 *   "Search Results Yield No Recent Statements from Lim Guan Eng or DAP Malaysia"
 *   "Lim Guan Eng DAP Leadership Profile: Information Gap in 2025 Research"
 *   "Malaysian Prime Minister Anwar Ibrahim: No Recent Major Announcements Found"
 *
 * ⚠ THE TICKET'S PREMISE WAS WRONG, AND THE CORRECT FIX IS NOT THE OBVIOUS ONE.
 *
 * ENG-443 assumed these were empty-result runs that slipped past a guard — "a research call that
 * finds nothing should not persist a news row". They are not. **Every one has FIVE verified
 * sources.** The search succeeded; it returned material about Singapore, Bangladesh, Nigeria and
 * the UK while the topic was Malaysian politics. The synthesiser then did the honest thing and
 * wrote that it could not find the story — and that honest report was persisted as an article.
 *
 * So `survivors.length === 0` never fires, and no source-count guard can ever catch this. The only
 * place the failure is visible is the synthesised OUTPUT.
 *
 * ─── Why the TITLE, and why not the body ───
 *
 * The body of a legitimate article routinely says things like "no further details were released"
 * or "the ministry did not respond". Matching prose would refuse real work, and a strict parser on
 * an already-paid path is a refund machine (`docs/solutions/`). The TITLE is different: a real
 * article's title is about its subject, and only an absence report titles itself after the search
 * that failed. That asymmetry is the whole signal.
 *
 * Deliberately HIGH-PRECISION and low-recall. A missed absence report leaves today's behaviour; a
 * false positive denies an operator an article they paid for. When in doubt this returns false.
 */
import { talksAboutOurSources } from '@/lib/content/carousel-copy-meaning'

/**
 * Phrases that only appear in a title when the title is ABOUT the search rather than the subject.
 *
 * Each is anchored to a search/report noun ("results", "search", "research", "information") or to
 * an explicit not-found verb, so an ordinary headline containing "no" is untouched:
 * "No Deal Reached in Brussels" and "Anwar Announces No Change to Subsidies" both pass.
 */
const ABSENCE_TITLE_PATTERNS: readonly RegExp[] = [
  // "Search Results Yield No …", "Search yielded no …", "Web search returned no …"
  /\b(?:search|research)\b[^.]{0,40}\b(?:yields?|yielded|returns?|returned|found|reveals?|revealed)\b[^.]{0,20}\bno\b/i,
  // "… : No Recent Major Announcements Found", "No Recent Statements Found"
  /\bno\s+(?:recent|current|new|major|relevant|specific|publicly\s+available)\b[^.]{0,40}\b(?:found|available|located|identified)\b/i,
  // "Information Gap in 2025 Research", "Research Gap", "Coverage Gap in Sources"
  /\b(?:information|research|coverage|data)\s+gap\b/i,
  // "No Results for …", "No Information on …", "No Coverage of …"
  /\bno\s+(?:results?|information|coverage|reporting|sources?)\s+(?:for|on|about|regarding|of)\b/i,
  // "Unable to Locate/Verify/Find …", "Could Not Find …"
  /\b(?:unable\s+to|could\s+not|couldn't)\s+(?:locate|verify|find|identify|confirm)\b/i,
]

/**
 * Does this synthesised piece report the search rather than the subject?
 *
 * @param title the H1 the synthesiser produced (what would become `news.title`)
 */
export function looksLikeAbsenceReport(title: string | null | undefined): boolean {
  const t = (title ?? '').trim()
  // A title is a headline. Something very long is prose that lost its H1, and guessing about it is
  // exactly the low-confidence case this function is built to decline.
  if (t.length === 0 || t.length > 300) return false
  return ABSENCE_TITLE_PATTERNS.some((re) => re.test(t))
}

/** What the operator is told. Names the topic, and says what to do rather than only what failed. */
export function absenceReportMessage(topic: string): string {
  const t = topic.trim().slice(0, 120)
  return `We found sources, but none of them were actually about "${t}" — so the research came back describing the gap rather than the story. Nothing was saved. Try a more specific topic, a different time window, or paste a URL to the piece you have in mind.`
}

/**
 * ENG-915 — the synthesis wrote about its SOURCES rather than the story they report.
 *
 * Staging 49bfe1cc asked for "the UAE's latest non-oil foreign trade figures"; the one source covered
 * Saudi–UAE trade. The article came back titled "UAE Non-Oil Trade: Latest Supplied Figures Cover
 * Saudi Bilateral Flows", its Overview opened "The supplied figures describe…", and the carousel
 * built from it was a deck about the gap — "supplied" on its cover. The research article is what
 * every writer is grounded in, so a gap told there is told everywhere downstream.
 *
 * Unlike {@link looksLikeAbsenceReport} this is no refusal: the sources DO support a story (a
 * narrower one), so the caller asks for the article once more, written about what they report.
 * The title (only when it is the one kept) and the Overview, read for talk about OUR sources ("the
 * supplied / provided …", "the report does not specify…") — never the writer-hedge rules, which a
 * legitimate Overview trips ("remains to be seen").
 */
export function narratesItsSources(title: string | null | undefined, overview: string | null | undefined): boolean {
  return [title, overview].some((text) => talksAboutOurSources(text ?? ''))
}

/**
 * ENG-915 — the synthesised article's H1, and its Overview section — else its opening — which is
 * what becomes `news.summary` (cut to 300 characters there).
 */
export function synthesisParts(article: string): { title: string; overview: string } {
  const title = article.match(/^#\s+(.+)$/m)?.[1].trim() ?? ''
  const afterTitle = article.replace(/^#\s+.+$/m, '').trim()
  const overviewMatch = afterTitle.match(/## Overview\s*\n([\s\S]*?)(?=\n##|\n$)/i)
  return { title, overview: overviewMatch ? overviewMatch[1].trim() : afterTitle.slice(0, 300) }
}

/**
 * ENG-915 — should the first draft be asked for once more? Only when it narrates its sources (title
 * read only when it is the one kept). Never an ABSENCE report: the ENG-443 guard refuses it, and a
 * retry told "write what the sources DO report" would turn off-topic sources into a story filed under
 * the topic. The no-sources title is read on the model's own H1 whatever the title rule.
 */
export function needsNarrationRetry(article: string, opts: { titleKept: boolean }): boolean {
  const { title, overview } = synthesisParts(article)
  if (NO_SOURCES_TITLE.test(title) || (opts.titleKept && looksLikeAbsenceReport(title))) return false
  return narratesItsSources(opts.titleKept ? title : null, overview)
}

/**
 * ENG-915 — is the one retry worth keeping over the first draft? Only a whole article that no longer
 * narrates its sources. A retry titled "No sources on…" is never kept: the first draft found a story
 * in the same sources, and Option A tells it rather than refusing.
 */
export function keepNarrationRetry(retried: string | null | undefined, opts: { titleKept: boolean }): boolean {
  if (!retried || retried.length < 100) return false
  const { title, overview } = synthesisParts(retried)
  if (NO_SOURCES_TITLE.test(title) || (opts.titleKept && looksLikeAbsenceReport(title))) return false
  return !narratesItsSources(opts.titleKept ? title : null, overview)
}

/**
 * ENG-915 — the title the synthesis prompt asks for when NO source is about the topic at all
 * ("# No sources on <topic>"). Read on the model's own H1 even where the topic is forced as the
 * title (evergreen), and only this exact phrase there.
 */
export const NO_SOURCES_TITLE = /^no\s+sources\s+(?:found\s+)?on\b/i

/** What the synthesiser is told on its one retry. */
export const NARRATED_SOURCES_RETRY = `

REWRITE — YOUR LAST DRAFT DESCRIBED THE SOURCES INSTEAD OF REPORTING THEM:
- Its title or Overview talked about the sources ("the supplied figures cover…", "the report does not say…"). Write the article again about what the sources DO report, titled after that story at its real scope.
- State the scope once, plainly, in the Overview. No sentence about what the sources lack, and never the words "supplied" or "provided" about them.`
