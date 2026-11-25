/**
 * ENG-2344 — a blank nobody filled in ("[stem names]", "{{price}}", "<product name>") must never be posted.
 *
 * Brackets on their own are not a blank: real captions carry times ("[12:57]"), citations ("[Edoxi,
 * October 5, 2026]") and, in news quotes, an editor's own words ("[the government]"). A bracket is a blank
 * only when its words name a thing to fill in. Client-safe: no imports.
 */

const BRACKETED = /\[([^[\]{}<>\n]{1,60})\]|\{+([^[\]{}<>\n]{1,60})\}+|<+([^[\]{}<>\n]{1,60})>+/g
/** "[your name]", "[insert price]", "[TBD]". */
const SLOT_START = /^(?:insert|your|add|enter|fill|placeholder|todo|tbd|tbc|tba|xx+)\b/i
/** "[stem names]", "[Brand]", "[link here]": the last word is what is missing. */
const SLOT_END = /\b(?:names?|title|price|date|day|time|city|location|address|handle|username|url|link|number|amount|percentage|brand|product|company|stems?|flowers?|colou?rs?|ingredients?|flavou?rs?|materials?|scents?|sizes?|details?|benefits?|features?|facts?|phrase|line|body|caption|headline|hook|cta|call to action|hashtags?|emojis?|text|copy|words?|topic|placeholder|blank|here|not (?:provided|given|known|listed)|to be confirmed)$/i
/** An editor's insertion ("[the company]") or a disclosure ("[paid link]"). */
const NOT_A_SLOT = /^(?:the|this|that|these|those|a|an|its|his|her|their|our|my)\b|^(?:paid|affiliate|ad|sponsored|commission(?:ed)?) link$/i
const UNBRACKETED = /\blorem ipsum\b|\binsert (?:[\w’'-]+ ){1,4}here\b/i

/** The blank, as the caption shows it, or null when every word is filled in. */
export function captionPlaceholder(caption: string): string | null {
  for (const match of caption.matchAll(BRACKETED)) {
    // "[read more](https://…)" is a link, not a blank.
    if (match[0].startsWith('[') && caption[match.index + match[0].length] === '(') continue
    const inner = (match[1] ?? match[2] ?? match[3] ?? '').replace(/\s+/g, ' ').trim()
    if (inner.split(' ').length > 6 || /\d/.test(inner) || NOT_A_SLOT.test(inner)) continue
    if (SLOT_START.test(inner) || SLOT_END.test(inner)) return match[0]
  }
  return UNBRACKETED.exec(caption)?.[0] ?? null
}

/** Said when a post's caption still has a blank. Nothing is posted until the caption is finished. */
export function captionPlaceholderMessage(placeholder: string): string {
  return `This caption still has a blank to fill in: "${placeholder}".`
}
