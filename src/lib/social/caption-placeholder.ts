/**
 * ENG-2344 — a blank nobody filled in ("[stem names]", "{{price}}", "<product name>") must never be posted.
 *
 * Brackets on their own are not a blank. Real captions carry times ("[12:57]"), citations ("[Edoxi,
 * October 5, 2026]"), headings ("[Full story here]"), and in news quotes an editor's own words ("[the
 * company]"). A bracket is a blank only when it reads as an instruction to fill something in. A short title
 * ("[Launch day]") or a noun with its number ("[Size 8]") is not. Client-safe: no imports.
 */

const SQUARE_OR_ANGLE = /\[([^[\]{}<>\n]{1,60})\]|<+([^<>\n]{1,60})>+/g
/** A template's own slot: "{{price}}", "{product name}". Nobody writes one by hand. */
const CURLY = /\{\{[^{}\n]{0,60}\}\}|\{(?=[^{}\n]*\p{L})[^{}\n]{1,60}\}/u
const UNBRACKETED = /\blorem ipsum\b|\binsert (?:[\w’'-]+ ){1,4}here\b/i
/** "Venue TBD" is an announcement. A line that is only "TBD" is a blank. */
const TBD_LINE = /^[ \t]*TBD[.!]?[ \t]*$/m

/** Reads as an instruction to the writer, whatever it asks for. */
const INSTRUCTION = /^(?:insert|describe|placeholder|todo|xx+)\b|\b(?:tbd|tbc)\b|^(?:name|title|price|date|type) of\b|^(?:price|cost|amount) in \S+$|\b(?:not|never) (?:provided|given|known|listed|available)$|\bto be (?:confirmed|decided|added)$|^nama(?: \S+)?$|^(?:harga|tarikh) produk$|^masukkan\b|^nombre (?:del?|de la)\b|^nom (?:du|de)\b|^(?:اسم|أدخل|ادخل)(?:\s|$)/i
/** Ends on what is missing, whatever comes before it: "[stem names]", "[the stem names]", "[Stem 1]". */
const NAMES = /(?:^|\s)(?:names?|stems?)$|(?:^|\s)(?:names?|links?|urls?|text|copy|caption|price|date|handle|hashtags?|product|brand|address|city) here$/i
const NOUN = '(?:title|price|date|day|time|city|location|address|handle|username|url|link|number|amount|percentage|brand|product|company|flowers?|colou?rs?|ingredients?|flavou?rs?|scents?|materials?|size|details?|benefits?|features?|fact|phrase|headline|hook|cta|caption|hashtags?|emoji|text|copy|topic|blank)'
/** "[your price]", "[this week’s flowers]": somebody's, and not said. Not "[Mother’s Day]" or "[Trump’s company]". */
const WHOSE_NOUN = new RegExp(`^(?:[Yy]our|(?:[Tt]his|[Tt]he|[Oo]ur|[Ll]ast|[Nn]ext)\\s\\p{L}+[’']s|(?:[Tt]oday|[Tt]omorrow|[Bb]rand|[Pp]roduct|[Cc]ustomer|[Cc]lient|[Cc]ompany)[’']s)\\s(?:\\S+\\s)?${NOUN}$`, 'u')
/** "[price]", "[product price]". In lower case only: "[Launch day]" and "[Price]" are headings. */
const LOWER_NOUN = new RegExp(`^(?:(?:product|brand|company|store|shop|customer|client|item|event|launch|ticket|contact|website|profile|main|key)\\s)*${NOUN}$`)
const SNAKE = /^[a-z0-9]+(?:_[a-z0-9]+)+$/i
const CITATION = /\b(?:19|20)\d{2}\b/

function isSlot(inner: string): boolean {
  const text = inner.trim()
  if (SNAKE.test(text)) return /\p{L}/u.test(text)
  if (CITATION.test(text)) return false
  const words = text.replace(/\s+/g, ' ').replace(/^[\s.,;:!?…*#"'“”‘’-]+|[\s.,;:!?…*"'“”‘’-]+$/g, '')
  if (!words || words.split(' ').length > 6) return false
  return INSTRUCTION.test(words) || NAMES.test(words.replace(/\s+\d{1,2}$/, '')) || WHOSE_NOUN.test(words) || LOWER_NOUN.test(words)
}

/** The blank, as the caption shows it, or null when every word is filled in. */
export function captionPlaceholder(caption: string): string | null {
  const curly = CURLY.exec(caption)?.[0]
  if (curly) return curly
  for (const match of caption.matchAll(SQUARE_OR_ANGLE)) {
    // "[read more](https://…)" is a link, not a blank.
    if (match[0].startsWith('[') && caption[match.index + match[0].length] === '(') continue
    if (isSlot(match[1] ?? match[2] ?? '')) return match[0]
  }
  return UNBRACKETED.exec(caption)?.[0] ?? TBD_LINE.exec(caption)?.[0].trim() ?? null
}

/** Said when a post's caption still has a blank. Nothing is posted until the caption is finished. */
export function captionPlaceholderMessage(placeholder: string): string {
  return `This caption still has a blank to fill in: "${placeholder}".`
}
