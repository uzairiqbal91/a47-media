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
