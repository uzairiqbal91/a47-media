/**
 * ENG-2344 — a blank nobody filled in ("[stem names]", "{{price}}", "<product name>") must never be posted.
 *
 * Brackets on their own are not a blank. Real captions carry times ("[12:57]"), citations ("[Edoxi,
 * October 5, 2026]"), headings ("[Full story here]"), and in news quotes an editor's own words ("[the
 * company]"). A bracket is a blank only when its words name a thing to fill in. Client-safe: no imports.
 */

const BRACKETED = /\[([^[\]{}<>\n]{1,60})\]|\{([^{}\n]{1,60})\}|<+([^<>\n]{1,60})>+/g
/** A template's own slot. Nobody writes one by hand, whatever is inside. */
const TEMPLATE = /\{\{[^{}\n]{0,60}\}\}/
const UNBRACKETED = /\blorem ipsum\b|\binsert (?:[\w’'-]+ ){1,4}here\b/i
const TBD = /\bTBD\b/
const SLOT_START = /^(?:insert|placeholder|todo|tbd|tbc|xx+)\b/i
/** "Add your price", "enter brand name": a slot only when what is asked for is one ("Enter now" is not). */
const ASKS = /^(?:add|enter|fill in|your|my|write|choose|select)\s+/i
/** The last word names something missing, whatever comes before it ("this week’s stems", "the stem names"). */
const STRONG = /(?:^|\s)(?:names?|stems?|ingredients?|flavou?rs?|scents?|placeholder|(?:not|never) (?:provided|given|known|listed|available)|to be (?:confirmed|decided|added)|(?:names?|titles?|links?|urls?|text|copy|captions?|prices?|dates?|handles?|hashtags?|products?|brands?|address|city|details|emojis?) here)$/i
/** The last word names something missing only on its own or after a word that says whose ("product price"). "Oil price" does not. */
const WEAK = /^(.*?)(?:titles?|prices?|dates?|day|time|city|location|address|handle|username|url|link|number|amount|percentage|brand|product|company|flowers?|colou?rs?|materials?|sizes?|details?|benefits?|features?|facts?|phrase|line|body|caption|headline|hook|cta|call to action|hashtags?|emojis?|text|copy|words?|topic|blank)$/i
const WHOSE = /^(?:(?:product|brand|company|business|store|shop|client|customer|item|event|launch|release|sale|retail|unit|ticket|contact|phone|website|web|page|profile|social|instagram|ig|account|stem|flower|colou?r|main|key|anchor|small|supporting|post|video|reel|campaign|collection)\s+)*$/i
/** "New colours", "More details": on their own these words are a heading, not a blank. */
const ONLY_WITH_WHOSE = /^(?:day|details|time|facts|words|features|sizes)$/i
/** "[nama produk]", "[nombre del producto]", "[اسم المنتج]": the same blank in the languages brands write in. */
const OTHER_LANGUAGES = /^(?:nama|harga|tarikh|masukkan|nombre (?:del?|de la)|nom (?:du|de)|nome (?:do|da|del)|اسم|أدخل|ادخل)(?:\s|$)/i
const TIME = /^\d{1,2}:\d{2}(?::\d{2})?$/
const CITATION = /\b(?:19|20)\d{2}\b/

/** "stem_names", "productName." and "Stem 1" as plain words. */
function plain(inner: string): string {
  return inner
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_\s]+/g, ' ')
    .replace(/^[\s.,;:!?…*#"'“”‘’-]+|[\s.,;:!?…*"'“”‘’-]+$/g, '')
    .replace(/\s*#?\d{1,2}$/, '')
    .trim()
}

function isSlot(inner: string): boolean {
  if (TIME.test(inner.trim()) || CITATION.test(inner)) return false
  const words = plain(inner)
  if (!words || words.split(' ').length > 6) return false
  if (SLOT_START.test(words) || OTHER_LANGUAGES.test(words) || STRONG.test(words)) return true
  const wanted = words.replace(ASKS, '')
  if (wanted === words && ONLY_WITH_WHOSE.test(words)) return false
  const weak = WEAK.exec(wanted)
  return weak !== null && WHOSE.test(weak[1])
}

/** The blank, as the caption shows it, or null when every word is filled in. */
export function captionPlaceholder(caption: string): string | null {
  const template = TEMPLATE.exec(caption)?.[0]
  if (template) return template
  for (const match of caption.matchAll(BRACKETED)) {
    // "[read more](https://…)" is a link, not a blank.
    if (match[0].startsWith('[') && caption[match.index + match[0].length] === '(') continue
    if (isSlot(match[1] ?? match[2] ?? match[3] ?? '')) return match[0]
  }
  return UNBRACKETED.exec(caption)?.[0] ?? TBD.exec(caption)?.[0] ?? null
}

/** Said when a post's caption still has a blank. Nothing is posted until the caption is finished. */
export function captionPlaceholderMessage(placeholder: string): string {
  return `This caption still has a blank to fill in: "${placeholder}".`
}
