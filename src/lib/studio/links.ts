/**
 * Links in a Studio prompt (ENG-829). Client-safe: the composer uses these to know which links are
 * still unread, the server to check every link was read before a paid job goes out.
 */

const URL_IN_TEXT = /https?:\/\/[^\s<>"'`]+/gi
const TRAILING_PUNCTUATION = /[)\].,;:!?'"]+$/

/** Every http(s) link in the text, in order, once each, without the punctuation that ends a sentence. */
export function extractLinks(text: string): string[] {
  const seen = new Set<string>()
  for (const match of text.match(URL_IN_TEXT) ?? []) {
    const url = match.replace(TRAILING_PUNCTUATION, '')
    try {
      new URL(url)
      seen.add(url)
    } catch {
      /* not a usable URL once trimmed */
    }
  }
  return [...seen]
}

/** "amazon.com" for "https://www.amazon.com/dp/…": the name a person recognises. */
export function linkSite(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '').toLowerCase()
  } catch {
    return url
  }
}
