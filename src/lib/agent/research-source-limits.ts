/**
 * The ceiling on pinned source URLs, in ONE place because two callers must agree on it.
 *
 * `research_topic`'s `source_urls` schema enforces this as a hard `.max()` — a call carrying more is
 * rejected at the wire, and a rejected tool call is the failure shape ENG-343/ENG-346 catalogued:
 * the operator's direction is silently dropped and the chat still looks like it worked.
 *
 * ENG-336 gave that list a second producer. `search_articles` now returns each library article's
 * source URLs so the agent can pin them straight into `research_topic`, which means the tool
 * TRIMMING and the schema REJECTING have to be the same number. Two literals would look correct in
 * review and diverge the first time either moved — so neither file owns it.
 *
 * 10 is the schema's existing value, unchanged by ENG-336. Library rows carry 5–7 in practice, so
 * the cap is headroom rather than a constraint we routinely hit.
 */
export const RESEARCH_SOURCE_URL_LIMIT = 10

/**
 * ENG-890 follow-up — how many BACKGROUND parts (an origin story, a history) one `research_topic`
 * call researches beside its main topic. Here for the reason above: the tool schema's `.max()` and
 * the research engine's own cap must be one number, and the schema module may import nothing that
 * reaches a Node built-in.
 */
export const MAX_BACKGROUND_TOPICS = 2
