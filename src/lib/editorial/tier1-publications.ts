/**
 * ENG-638 — which of the brand book's "tier-1 sources" are PUBLICATIONS.
 *
 * `section_9.region_specific_tier1_sources` is free prose in every shape production holds: comma
 * lists ("Variety, Deadline, Box Office Mojo"), bullet lists, markdown headings, one-line URLs,
 * and — on Fintech Futures — seven regulators, each "Financial Conduct Authority (FCA) — filings".
 * Step 2 used to print the field verbatim under "Your brand notes mention" and then say "they are
 * not feeds", which for a list of regulators is nonsense to a reader.
 *
 * This is the cheap check the ticket asks for, not a classifier: an entry counts as a publication
 * when it carries a domain or a word only a publication uses (Times, Journal, Reuters…). Anything
 * else — a regulator, a registry, a ministry, "official statements" — is left out. When nothing
 * qualifies the block is hidden; when something does, the screen names it.
 *
 * Pure, so the wizard test can feed it the real production strings.
 */

/** Words that name a publication, a wire or a broadcaster. Generic nouns first, mastheads after. */
const PUBLICATION_WORD =
  /\b(news|times|post|journal|gazette|daily|tribune|reporter|herald|express|standard|mint|guardian|economist|telegraph|chronicle|observer|review|magazine|wire|bbc|cnn|npr|reuters|bloomberg|afp|agence france-presse|associated press|variety|deadline|hollywood|dawn|hindu|nikkei|politico|verge|techcrunch|ars technica|screen international|khaleej|al jazeera|wam|bernama|malaysiakini|finextra|cricinfo|cricbuzz|espn|sky sports|the edge|bfm|haaretz|le monde|der spiegel|folha|el pa[ií]s|south china morning post|asahi|straits|bangkok|jakarta|malay mail|malaysia today|box office mojo|the numbers|wisden|imdb|agbi|wamda|aletihad|the star|the national|arab news|gulf news)\b/i

/** A hostname anywhere in the entry — "https://www.thenationalnews.com/" is a publication. */
const DOMAIN = /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|co|io|ae|my|uk|sg|in|pk|bd|lk|au|ca|us|de|fr|es|jp|kr|hk|ph|id|th|vn|news|tv|ai)\b/i

/**
 * Things a brand book lists next to publications that are not publications, even when they carry
 * a qualifying word: "press releases", "official statements", "prospectuses and annual reports".
 */
const NOT_A_PUBLICATION =
  /\b(release|statement|official|documentation|filing|announcement|prospectus|report|communication|paper|blog|portal|regulator|authority|ministry|commission|exchange|registry)s?\b/i

/** Longer than this is a sentence, not a name. */
const MAX_NAME_CHARS = 60

/**
 * The publications named in the field, cleaned to how a client would say them, in the book's own
 * order, de-duplicated. Empty when the field names none.
 */
export function publicationsFromTier1Note(note: string | null | undefined): string[] {
  if (!note) return []
  const seen = new Set<string>()
  const out: string[] = []

  for (const raw of note.split(/[\n,;]+/)) {
    let entry = raw.replace(/\*\*/g, '').replace(/^\s*[-*•]\s*/, '').trim()
    if (!entry) continue
    // A bare URL reads as its host: "https://www.thenationalnews.com/" → "thenationalnews.com".
    // Handled before the colon rule below, which would otherwise take "https" for a label.
    if (/^https?:\/\//i.test(entry)) {
      try {
        entry = new URL(entry.replace(/[.\s]+$/, '')).hostname.replace(/^www\./, '')
      } catch {
        continue
      }
    } else {
      // "United States: Wall Street Journal" — the label before a colon is a region or a heading,
      // never the name. "Then: MIT Technology Review" likewise.
      const colon = entry.indexOf(':')
      if (colon !== -1 && colon < entry.length - 1) entry = entry.slice(colon + 1).trim()
      // "Financial Conduct Authority (FCA) — regulatory filings" — the name is what precedes the dash.
      entry = entry.split(/\s[—–-]\s/)[0].trim()
    }
    // Judged on the entry WITH its description: "U.AE (Official Portal of the UAE Government)" is
    // told apart from a publication by the parenthetical, which the name then drops.
    if (NOT_A_PUBLICATION.test(entry)) continue
    // "BFM 89.9 (business interviews and policy coverage)" — a long parenthetical is a description;
    // "Dawn (Pakistan)" keeps its short one. An unclosed one was split mid-way by a comma inside it.
    const name = entry
      .replace(/\s*\([^)]{20,}\)\s*$/, '')
      .replace(/\s*\([^)]*$/, '')
      .replace(/[.\s]+$/, '')
    if (!name || name.length > MAX_NAME_CHARS) continue
    if (!PUBLICATION_WORD.test(name) && !DOMAIN.test(name)) continue

    const key = name.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(name)
  }

  return out
}
