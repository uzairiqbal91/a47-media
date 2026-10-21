/**
 * ENG-990 — the AI's own notes never reach the reader.
 *
 * Writers leave sentences meant for whoever reviews the piece, not for its reader: "No decision was
 * reported in the supplied coverage" (staging a96637e6, an NDTV text post), "the supplied Saudi CMA
 * announcements do not identify…" (prod, Saqib and MENA Fintech text posts). The slides have had a
 * filter for that since ENG-890 (`isCaveatCopy`); nothing read the caption, the text post or the
 * article body. A model told not to write them still writes them, so this is a deterministic check
 * after the writer, with the same shape as ENG-987's figure check:
 *
 *   1. A note that is a sentence of its own (or a bracketed aside) is cut, when the text around it
 *      still reads — the field keeps at least one sentence.
 *   2. Anything left (a note inside a sentence that also says something, or a field that is all
 *      note) gets ONE targeted rewrite, refused whole when it adds a name or a number the text never
 *      had (`rewriteInventions`) or grows the text.
 *   3. Still there → the piece is held for a person (`status: 'held'`, the plan never approves it
 *      unattended).
 *
 * The operator's own words are theirs: a note sentence that is in their brief or their copy, and
 * every note in an exact-copy deck (ENG-975), is recorded (`flagged`) and never cut or held.
 *
 * WHAT IS A NOTE
 * --------------
 * Talk about OUR materials or OUR process, never a reported fact. "The report said no decision was
 * made" is news and passes; "No decision was reported in the supplied coverage" is a note about the
 * writer's inputs. The phrases are narrow on purpose: "the supplied / provided …" (no reporter calls
 * a document that), "not reported in the coverage / sources", "the sources don't say" (present
 * tense — "Sources did not say when" is how news reports informants), "this page discusses…", "as an
 * AI", "I couldn't verify", "[note: …]", and asides to the reviewer ("verify before publishing").
 * One of OUR sources named as the subject of what it does not say (`ourSourceAbsenceClauses`, ENG-890:
 * "UzDaily.uz provides no project values…", "The account documents no gains…") counts too.
 */
import { callOpenRouterWithFinishReason, HAIKU_MODEL } from '@/lib/ai/openrouter'
import { ourSourceAbsenceClauses, SUPPLIED_MATERIALS } from '@/lib/content/carousel-copy-meaning'
import { rewriteInventions } from '@/lib/learning/lesson-check'
import { readModelJsonObject } from '@/lib/learning/lessons'
import { splitSourcesTail } from '@/lib/social/fit-caption'

/** The blocker / hold name, on the record and wherever a piece is held for it. */
export const READER_NOTES_HOLD = 'reader_notes' as const

// ── what a note looks like ───────────────────────────────────────────────────────────────────────

const NEGATION = /\b(?:no|not|none|neither|nor|never|nothing|without)\b|n['’]t\b/i
const SAY_VERB = '(?:say|state|specify|mention|confirm|detail|explain|identify|name|report|disclose|establish|clarify|indicate|reveal|show)'

/** Phrases that are always talk about the writer's inputs or process. */
const NOTE_PATTERNS: readonly RegExp[] = [
  // "the supplied coverage", "the provided NDTV article", "the supplied Saudi CMA announcements";
  // ENG-915: "the latest supplied trade figures", "Latest Supplied Figures" after a title's colon
  SUPPLIED_MATERIALS,
  // "in the sources provided.", "the material I was given" — the phrase ends there: never "the
  // information provided BY the ministry", "the research provided evidence", "the coverage provided excludes…"
  new RegExp(`\\bthe\\s+(?:sources?|excerpts?|materials?)\\s+(?:(?:that\\s+)?(?:I|we)\\s+(?:was|were|have\\s+been|had\\s+been)\\s+)?(?:provided|supplied|given)(?=\\s*(?:[.,;:!?)]|$))`, 'i'),
  // "the sources don't say", "these excerpts do not specify" — present tense only
  new RegExp(`\\b(?:the|these|my)\\s+(?:sources|excerpts|materials)\\s+(?:here\\s+|available\\s+|cited\\s+|provided\\s+)?(?:do|does)\\s*(?:not|n['’]t)\\s+(?:${SAY_VERB}|include|provide|give|address|cover)\\b`, 'i'),
  // "the coverage doesn't say" — not "the coverage does not include flood damage"
  new RegExp(`\\b(?:the|this|available)\\s+(?:coverage|reporting)\\s+(?:here\\s+|available\\s+)?(?:do|does)\\s*(?:not|n['’]t)\\s+${SAY_VERB}\\b`, 'i'),
  // "none of the sources mentions…" — present tense ("None of the sources would comment" is news)
  /\bnone\s+of\s+the\s+(?:supplied\s+|provided\s+|available\s+|cited\s+)?(?:sources|excerpts|materials|coverage)\s+(?:says?|mentions?|specif(?:y|ies)|states?|confirms?|names?|identif(?:y|ies)|gives?|provides?|includes?|reports?|details?|explains?|addresses?)\b/i,
  // "this page discusses", "this page does not say"
  /\bthis\s+(?:web\s*)?page\s+(?:itself\s+)?(?:(?:does\s*(?:not|n['’]t)|doesn['’]t)\s+(?:say|state|specify|mention|name|identify|confirm|give|provide|include|report)|discusses|says|states|mentions|appears\s+to)\b/i,
  // the writer speaking as itself
  /\bas\s+an?\s+(?:AI|artificial\s+intelligence|(?:large\s+)?language\s+model|LLM)\b/i,
  /\b(?:my\s+)?(?:knowledge|training(?:\s+data)?)\s+cut-?off\b|\bmy\s+training\s+data\b/i,
  /\bI\s+(?:cannot|can['’]t|could\s*(?:not|n['’]t)|was\s+(?:not\s+able|unable)\s+to|am\s+(?:not\s+able|unable)\s+to|was\s+not\s+able\s+to)\s+(?:to\s+)?(?:independently\s+)?(?:verify|confirm|access|browse|retrieve|open\s+the\s+(?:link|article|page|source))\b/i,
  /\bI\s+(?:do\s*(?:not|n['’]t)|don['’]t)\s+have\s+(?:access\s+to|real-?time|the\s+(?:full|original)\s+(?:article|text|source|page))\b/i,
  // asides to the reviewer
  /\b(?:note|message)\s+(?:to|for)\s+(?:the\s+)?(?:editor|reviewer|team|client|operator)\b|\bfor\s+the\s+reviewer\b|\breviewer['’]?s?\s+note\b/i,
  /^\W*(?:please\s+)?(?:verify|confirm|fact-?check)\b[^.!?]{0,80}?\bbefore\s+(?:publishing|publication|this\s+(?:goes|is)\s+(?:out|live|published)|it\s+goes\s+(?:out|live))\b/i,
  /\bI(?:['’]ve|\s+have)\s+(?:omitted|left\s+out|not\s+included|excluded|avoided\s+(?:naming|including|stating|speculating|quoting))\b/i,
]

/**
 * ENG-1528 — notes a writer leaves in a piece written from a CLIENT IDEA (knowledge shelf): asides to
 * the reviewer about checking the idea's figures, and talk about the client's material. Read on those
 * pieces only: the same words are ordinary news elsewhere ("adverts must be verified by the National
 * Media Council before posting", "Police seized the client's notes"), and every idea piece waits for a
 * person anyway.
 */
const CLIENT_IDEA_NOTE_PATTERNS: readonly RegExp[] = [
  // "That figure and date require human verification before publication."
  /\b(?:requires?|needs?|needed|must\s+be|should\s+be|to\s+be)\b[^.!?]{0,40}?\b(?:verif\w*|confirm\w*|fact-?check\w*)\b[^.!?]{0,40}?\bbefore\s+(?:publishing|publication|posting|it\s+is\s+(?:published|posted)|this\s+(?:is|goes)\s+(?:out|live|published))(?=\s*(?:[.!?,;:)]|$))/i,
  // "The client’s material states that…", "the client's knowledge shelf", "the knowledge shelf"
  /\bthe\s+client['’]s\s+(?:own\s+)?(?:materials?|notes|knowledge\s+(?:shelf|brief)|shelf)\b|\bknowledge\s+shelf\b/i,
]

/** "No injuries were reported in the coverage" — a NEGATED statement about what OUR materials hold. */
const IN_OUR_MATERIALS = new RegExp(`\\b(?:reported|mentioned|stated|specified|named|given|disclosed|cited|confirmed|identified|included|addressed|covered|detailed|found)\\s+in\\s+(?:the|any\\s+of\\s+the|these|my)\\s+(?:(?:supplied|provided|available|cited)\\s+(?:coverage|sources|excerpts?|materials?|research|reporting)|(?:coverage|sources|excerpts?))\\b(?!\\s+period)`, 'i')

/** A bracketed note: always the writer's, whatever it says. Never a markdown link's text ("[Notes from Davos](…)"). */
const BRACKET_NOTE = /\[\s*(?:note|notes|editor['’]?s?\s+note|todo|to\s+do|tk|tbc|tbd|citation\s+needed|source\s+needed|needs?\s+(?:a\s+)?(?:source|citation|verification)|verify|to\s+verify|unverified|fact-?check|placeholder|reviewer|for\s+(?:the\s+)?(?:reviewer|editor))\b[^\]\n]*\](?!\()/gi
/** A bracketed PLACEHOLDER stands where words are missing ("costs [TBD] a year"): held, never cut or rewritten. */
const PLACEHOLDER = /^\[\s*(?:todo|to\s+do|tk|tbc|tbd|citation\s+needed|source\s+needed|needs?\s+(?:a\s+)?(?:source|citation|verification)|placeholder|unverified|verify|to\s+verify|fact-?check)\b/i
/** The label an aside opens on ("Note:"), taken off before what it says is read. */
const ASIDE_LABEL = /^\s*(?:note|nb|n\.b\.|editor['’]?s?\s+note|reviewer['’]?s?\s+note|for\s+(?:the\s+)?(?:reviewer|editor))\s*[:—–-]\s*/i
/** Words that open a sentence and say nothing of their own ("However, …"). */
const FILLER_PART = /^(?:however|meanwhile|also|still|yet|so|and|but|notably|instead|indeed|again|separately)[,.]?$/i
/** A parenthetical aside: a note only when what it says is one ("(Note: the sources do not say…)"). */
const PAREN_ASIDE = /\(\s*(?:note|nb|n\.b\.|editor['’]?s?\s+note|reviewer['’]?s?\s+note|for\s+(?:the\s+)?(?:reviewer|editor))\s*[:—–-][^)\n]*\)/gi

/**
 * "What the NDTV coverage does not report is…" (staging ec88c2d2): the outlet named before "coverage".
 * Group `name` is checked against OUR sources' names — never "the Medicare coverage does not specify…".
 */
const NAMED_COVERAGE = new RegExp(`\\b(?:the|this)\\s+(?<name>(?:[\\p{L}\\p{N}.&'’-]+\\s+){1,3}?)(?:coverage|reporting|article|report|story|piece)\\s+(?:here\\s+)?(?:do|does)\\s*(?:not|n['’]t)\\s+${SAY_VERB}\\b`, 'giu')
const nameKey = (value: string): string => value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

function namesOurCoverage(text: string, sourceNames: readonly string[]): boolean {
  if (sourceNames.length === 0) return false
  const ours = sourceNames.map(nameKey).filter((key) => key.length >= 3)
  for (const match of text.matchAll(NAMED_COVERAGE)) {
    const key = nameKey(match.groups?.name ?? '')
    if (key.length >= 3 && ours.some((name) => name === key || name.startsWith(key))) return true
  }
  return false
}

/** Is this one sentence (or clause) a note about our materials or our process? */
export function isReaderNote(text: string, sourceNames: readonly string[] = [], clientIdea = false): boolean {
  if (!text?.trim()) return false
  if (NOTE_PATTERNS.some((pattern) => pattern.test(text))) return true
  if (clientIdea && CLIENT_IDEA_NOTE_PATTERNS.some((pattern) => pattern.test(text))) return true
  if (namesOurCoverage(text, sourceNames)) return true
  if (IN_OUR_MATERIALS.test(text) && NEGATION.test(text)) return true
  return ourSourceAbsenceClauses(text, sourceNames).length > 0
}

/**
 * The sentences of a text: split after ". ", "! ", "? " (and a closing quote or bracket) where the
 * next one starts with a capital, a digit or an opening quote — so "3.5" and "e.g. the" stay whole.
 * Returned as [start, end) spans into the text, whitespace excluded.
 */
const ABBREVIATION_END = /(?:^|[\s(])(?:Mr|Mrs|Ms|Dr|St|Prof|Sr|Jr|No|Nos|Inc|Corp|Ltd|Co|Bhd|vs|etc|Gen|Gov|Sen|Rep|Mt|Ft|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.$|(?:^|[\s(])(?:[A-Z]\.){2,}$/

function sentenceSpans(line: string): Array<[number, number]> {
  const spans: Array<[number, number]> = []
  const boundary = /(?<=[.!?]["”’)\]*_]*)\s+(?=["“‘(*_]*[\p{Lu}\p{N}])/gu
  let start = 0
  for (const match of line.matchAll(boundary)) {
    const end = match.index ?? 0
    if (ABBREVIATION_END.test(line.slice(Math.max(0, end - 12), end))) continue
    if (end > start) spans.push([start, end])
    start = end + match[0].length
  }
  if (start < line.length) spans.push([start, line.length])
  return spans.filter(([a, b]) => line.slice(a, b).trim().length > 0)
}

/**
 * The parts of a sentence that each say something: "X, and Y", "X; Y", "X — Y", "X, according to
 * Y", "X but Y" — and two sentences an abbreviation kept together ("…in the U.S. The supplied…").
 * A part of one or two words ("However,") says nothing of its own and is left out.
 */
function sentenceParts(sentence: string): string[] {
  return sentence
    .split(/(?<=[.!?])\s+|\s*;\s*|\s+[—–]\s+|,\s+(?=(?:and|but|yet|so|while|although|though|whereas|because|according|as|which|who|after|before|since)\b)|\s+(?=(?:but|although|though|whereas)\s)/i)
    .map((part) => part.trim())
    .filter((part) => hasWords(part) && !FILLER_PART.test(part))
}

const normalise = (value: string): string => value
  .normalize('NFC')
  .toLocaleLowerCase()
  .replace(/[*_`“”"‘’']/g, '')
  .replace(/\s+/g, ' ')
  .trim()

const hasWords = (value: string): boolean => /[\p{L}\p{N}]/u.test(value)

/** A note found in a text, and whether it can simply be cut. */
export interface FoundNote {
  /** The note as written (a sentence, or a bracketed aside). */
  text: string
  /** A sentence of its own, or an aside, with other sentences around it: cut it and the rest reads. */
  standalone: boolean
  /** In the operator's own words: theirs, recorded and never cut. */
  operatorWords: boolean
  /** A placeholder where words are missing: held for a person, never cut or rewritten. */
  placeholder?: boolean
}

export interface ReaderNotesOptions {
  sourceNames?: readonly string[]
  /** The operator's own words (brief, context, their copy): a note found in them is theirs. */
  operatorTexts?: readonly string[]
  /**
   * Read bracketed and parenthetical asides. Off for a script or shot list (a free-form text piece
   * that is not an article), whose bracketed cues are production directions, not notes.
   */
  asides?: boolean
  /** ENG-1528 — the piece is written from a client idea: {@link CLIENT_IDEA_NOTE_PATTERNS} are read too. */
  clientIdea?: boolean
}

function inOperatorWords(note: string, operatorTexts: readonly string[]): boolean {
  const needle = normalise(note).replace(/[.!?]+$/, '')
  if (needle.length < 12) return false
  return operatorTexts.some((text) => normalise(text).includes(needle))
}

/**
 * Every note in a text, with the text that is left when the standalone ones are cut.
 * The Sources tail (our own provenance block) is never read or touched.
 */
export function findReaderNotes(
  text: string,
  options: ReaderNotesOptions = {},
): { notes: FoundNote[]; stripped: string } {
  const sourceNames = options.sourceNames ?? []
  const operatorTexts = options.operatorTexts ?? []
  const clientIdea = options.clientIdea === true
  const { body, tail } = splitSourcesTail(text ?? '')
  const notes: FoundNote[] = []
  // Each line as kept (null: the line was all notes and goes).
  const kept: Array<string | null> = []
  for (const rawLine of body.split('\n')) {
    // The line's lead-in (indent, "- ", "1. ", "> ") is kept apart from its sentences.
    const lead = /^\s*(?:[-*•>]\s+|\d+[.)]\s+)?/.exec(rawLine)?.[0] ?? ''
    let content = rawLine.slice(lead.length)
    // Bracketed notes and noted asides are cut where they sit; a placeholder is held. With asides off
    // (a script's cues) only placeholders are read.
    let asideCut = false
    for (const pattern of options.asides === false ? [BRACKET_NOTE] : [BRACKET_NOTE, PAREN_ASIDE]) {
      content = content.replace(pattern, (match) => {
        const placeholder = pattern === BRACKET_NOTE && PLACEHOLDER.test(match)
        if (options.asides === false && !placeholder) return match
        const isNote = pattern === BRACKET_NOTE || isReaderNote(match.slice(1, -1).replace(ASIDE_LABEL, ''), sourceNames, clientIdea)
        if (!isNote) return match
        const operatorWords = inOperatorWords(match, operatorTexts)
        notes.push({ text: match, standalone: !operatorWords && !placeholder, operatorWords, ...(placeholder ? { placeholder } : {}) })
        if (operatorWords || placeholder) return match
        asideCut = true
        return ''
      })
    }
    if (asideCut) content = content.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+([.,;:!?])/g, '$1').trim()
    const cut: Array<[number, number]> = []
    for (const [start, end] of sentenceSpans(content)) {
      const sentence = content.slice(start, end)
      const parts = sentenceParts(sentence)
      const noted = parts.filter((part) => isReaderNote(part, sourceNames, clientIdea))
      if (noted.length === 0 && !isReaderNote(sentence, sourceNames, clientIdea)) continue
      const operatorWords = inOperatorWords(sentence, operatorTexts)
      // A note is standalone when every part of its sentence that says something is a note.
      const whole = noted.length === parts.length
      notes.push({ text: sentence.trim(), standalone: whole && !operatorWords, operatorWords })
      if (whole && !operatorWords) cut.push([start, end])
    }
    if (cut.length === 0 && !asideCut) {
      kept.push(rawLine)
      continue
    }
    let next = content
    for (const [start, end] of [...cut].reverse()) {
      // Take the space after the sentence with it (or, for the last one, the space before it).
      const after = /^\s*/.exec(next.slice(end))?.[0].length ?? 0
      const last = end + after >= next.length
      const from = last ? start - (/\s*$/.exec(next.slice(0, start))?.[0].length ?? 0) : start
      next = `${next.slice(0, from)}${next.slice(last ? end : end + after)}`
    }
    kept.push(hasWords(next) ? `${lead}${next}` : null)
  }
  // A dropped line leaves no double blank line where it stood, and no blank line at the end.
  const out: string[] = []
  kept.forEach((line, index) => {
    if (line === null) return
    const droppedBefore = index > 0 && kept[index - 1] === null
    if (line.trim() === '' && droppedBefore && (out.length === 0 || out[out.length - 1].trim() === '')) return
    out.push(line)
  })
  if (kept[kept.length - 1] === null) while (out.length > 0 && out[out.length - 1].trim() === '') out.pop()
  const strippedBody = out.join('\n')
  const stripped = tail ? `${strippedBody}\n\n${tail}` : strippedBody
  return { notes, stripped }
}

/**
 * Cut the standalone notes from a field. A note that cannot be cut — inside a sentence that also
 * says something, or one that would leave the field without a sentence — is returned as remaining.
 */
export function stripReaderNotes(
  text: string,
  options: ReaderNotesOptions = {},
): { text: string; cut: string[]; remaining: string[]; operatorWords: string[]; placeholders: string[] } {
  const { notes, stripped } = findReaderNotes(text, options)
  const placeholders = notes.filter((note) => note.placeholder && !note.operatorWords).map((note) => note.text)
  const operatorWords = notes.filter((note) => note.operatorWords).map((note) => note.text)
  const cuttable = notes.filter((note) => note.standalone)
  const notCuttable = notes.filter((note) => !note.standalone && !note.operatorWords).map((note) => note.text)
  if (cuttable.length === 0) return { text, cut: [], remaining: notCuttable, operatorWords, placeholders }
  // Nothing that reads is left: cutting is no repair — the whole field goes to the rewrite.
  if (!hasWords(splitSourcesTail(stripped).body)) {
    return { text, cut: [], remaining: [...cuttable.map((note) => note.text), ...notCuttable], operatorWords, placeholders }
  }
  return { text: stripped, cut: cuttable.map((note) => note.text), remaining: notCuttable, operatorWords, placeholders }
}

// ── the reader-facing fields of a piece ─────────────────────────────────────────────────────────

/** Keys whose strings are never read by the reader: the writer's self-report, our metadata. */
const NON_READER_KEYS = new Set(['generation_meta', 'quality_checks', 'metadata', 'sources', 'requested_format', 'thread_hook', 'tweet_type'])
const isNonReaderKey = (key: string): boolean => NON_READER_KEYS.has(key) || key.endsWith('_url') || key.endsWith('_prompt')

type FieldPath = Array<string | number>

/** Every reader-facing string in a text payload, with its path. */
export function readerTextFields(content: unknown): Array<{ path: FieldPath; text: string }> {
  const fields: Array<{ path: FieldPath; text: string }> = []
  const walk = (value: unknown, path: FieldPath, depth: number) => {
    if (depth > 6) return
    if (typeof value === 'string') {
      if (value.trim()) fields.push({ path, text: value })
      return
    }
    if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, [...path, index], depth + 1))
      return
    }
    if (value && typeof value === 'object') {
      for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
        if (isNonReaderKey(key)) continue
        walk(item, [...path, key], depth + 1)
      }
    }
  }
  walk(content, [], 0)
  return fields
}

function writeAt(content: unknown, path: FieldPath, text: string): unknown {
  if (path.length === 0) return text
  const clone = Array.isArray(content) ? [...content] : { ...(content as Record<string, unknown>) }
  const [head, ...rest] = path
  ;(clone as Record<string | number, unknown>)[head] = writeAt((content as Record<string | number, unknown>)[head], rest, text)
  return clone
}

// ── the record ───────────────────────────────────────────────────────────────────────────────────

export type ReaderNoteStatus = 'passed' | 'repaired' | 'held' | 'flagged'

export interface ReaderNoteCheckRecord {
  version: 1
  /**
   * passed   — no note
   * repaired — every note was cut, or the one rewrite took it out
   * held     — a note is still in the saved copy; a person decides
   * flagged  — the only notes are the operator's own words: recorded, never cut or held
   */
  status: ReaderNoteStatus
  holdReason: typeof READER_NOTES_HOLD | null
  checkedAt: string
  /** Every note the writer's copy carried. */
  found: string[]
  /** Cut as standalone sentences or asides. */
  cut: string[]
  /** Still in the saved copy (not the operator's): what holds it. */
  remaining: string[]
  /** In the operator's own words (or an exact-copy deck): kept. */
  operatorWords: string[]
  /** Fields the one rewrite changed. */
  rewritten: string[] | null
  /**
   * Why it is still there: `placeholder` (no rewrite is tried), `rewrite_no_time`, `rewrite_failed`,
   * `rewrite_refused` (it added a name or number, or grew), `rewrite_declined` (no change offered),
   * `rewrite_incomplete`, `after_guideline_repair` (the §15 repair brought one back).
   */
  failureReason: string | null
}

// ── the one rewrite ──────────────────────────────────────────────────────────────────────────────

const REWRITE_TIMEOUT_MS = 15_000
const MIN_REWRITE_MS = 5_000

const REWRITE_SYSTEM = `You remove notes about sources and process from a piece of writing before it is published.

The listed sentences are notes meant for a reviewer, not the reader — they talk about "the supplied coverage", what the sources do or do not say, what could not be verified, or the writer itself. For each field:
- Take the note out. Where a sentence also says something true about the story, keep that part and drop only the note.
- Never add a fact, name, number, date, place, claim or advice. Never say what is unknown instead.
- Keep everything else exactly as written, including line breaks and formatting. The field may get shorter, never longer.

Return ONLY JSON: {"fields": [{"id": 1, "text": "<the full new text of that field>"}]}. Include only fields you changed; {"fields": []} when you cannot.`

interface RewriteField {
  id: number
  text: string
  notes: string[]
}

async function askRewrite(fields: readonly RewriteField[], timeout: number): Promise<Map<number, string> | 'failed'> {
  try {
    const listed = fields
      .map((field) => `FIELD ${field.id}\nNOTES:\n${field.notes.map((note) => `- ${JSON.stringify(note)}`).join('\n')}\nTEXT:\n${field.text}`)
      .join('\n\n')
    const completion = await callOpenRouterWithFinishReason(REWRITE_SYSTEM, listed, {
      model: HAIKU_MODEL,
      temperature: 0,
      maxTokens: 4000,
      timeout,
      maxRetries: 1, // ONE attempt: `maxRetries` counts attempts
      responseFormat: { type: 'json_object' },
      tag: 'content.reader-notes-rewrite',
    })
    if (completion.finishReason !== 'stop') return 'failed'
    const reply = readModelJsonObject(completion.content)
    const out = new Map<number, string>()
    const items = reply && Array.isArray((reply as { fields?: unknown }).fields) ? (reply as { fields: unknown[] }).fields : []
    for (const item of items) {
      if (!item || typeof item !== 'object') continue
      const id = Number((item as { id?: unknown }).id)
      const text = (item as { text?: unknown }).text
      if (Number.isInteger(id) && typeof text === 'string' && text.trim()) out.set(id, text)
    }
    return out
  } catch (err) {
    console.error('[reader-notes] rewrite failed:', err instanceof Error ? err.message : err)
    return 'failed'
  }
}

/** Does the rewrite only take away? No new name or number, no growth, no Sources block of its own. */
function rewriteOnlyTakesAway(before: string, after: string): boolean {
  if (after.length > before.length) return false
  if (splitSourcesTail(after).tail && !splitSourcesTail(before).tail) return false
  return rewriteInventions({ caption: before }, { caption: after }).length === 0
}

// ── enforcing it ─────────────────────────────────────────────────────────────────────────────────

export interface EnforceReaderNotesParams extends ReaderNotesOptions {
  /** The fields to check, by path. */
  fields: Array<{ path: FieldPath; text: string }>
  /** Every note is the operator's (an exact-copy deck): recorded, never cut, rewritten or held. */
  operatorCopyOnly?: boolean
  deadlineAt?: number
  now?: () => number
  /** The model call, injectable for tests. */
  rewrite?: typeof askRewrite
}

/**
 * Check the fields; cut standalone notes; ONE rewrite for the rest; still there → held.
 * Returns the new text per changed path. Never throws: a rewrite that fails or cannot run keeps the
 * text as cut so far and holds it.
 */
export async function enforceReaderNotes(
  params: EnforceReaderNotesParams,
): Promise<{ changes: Array<{ path: FieldPath; text: string }>; record: ReaderNoteCheckRecord }> {
  const now = params.now ?? Date.now
  const options: ReaderNotesOptions = { sourceNames: params.sourceNames, operatorTexts: params.operatorTexts, asides: params.asides, clientIdea: params.clientIdea }
  let placeholders = false
  const found: string[] = []
  const cut: string[] = []
  const operatorWords: string[] = []
  const working = params.fields.map((field) => ({ ...field, current: field.text, remaining: [] as string[] }))

  for (const field of working) {
    if (params.operatorCopyOnly) {
      const notes = findReaderNotes(field.text, options).notes.map((note) => note.text)
      found.push(...notes)
      operatorWords.push(...notes)
      continue
    }
    const result = stripReaderNotes(field.text, options)
    found.push(...result.cut, ...result.remaining, ...result.operatorWords)
    cut.push(...result.cut)
    operatorWords.push(...result.operatorWords)
    field.current = result.text
    field.remaining = result.remaining
    if (result.placeholders.length > 0) placeholders = true
  }

  const finish = (extra: { rewritten?: string[] | null; failureReason?: string | null } = {}) => {
    const remaining = working.flatMap((field) => field.remaining)
    const status: ReaderNoteStatus = remaining.length > 0
      ? 'held'
      : cut.length > 0 || (extra.rewritten?.length ?? 0) > 0
        ? 'repaired'
        : operatorWords.length > 0 ? 'flagged' : 'passed'
    const record: ReaderNoteCheckRecord = {
      version: 1,
      status,
      holdReason: status === 'held' ? READER_NOTES_HOLD : null,
      checkedAt: new Date(now()).toISOString(),
      found: [...new Set(found)],
      cut: [...new Set(cut)],
      remaining: [...new Set(remaining)],
      operatorWords: [...new Set(operatorWords)],
      rewritten: extra.rewritten ?? null,
      failureReason: extra.failureReason ?? null,
    }
    const changes = working.filter((field) => field.current !== field.text).map((field) => ({ path: field.path, text: field.current }))
    return { changes, record }
  }

  const needRewrite = working.filter((field) => field.remaining.length > 0)
  if (needRewrite.length === 0) return finish()
  // Words are missing, not added: only a person can fill a placeholder.
  if (placeholders) return finish({ failureReason: 'placeholder' })

  const left = (params.deadlineAt ?? Number.POSITIVE_INFINITY) - now() - 1_000
  const timeout = Math.min(REWRITE_TIMEOUT_MS, left)
  if (timeout < MIN_REWRITE_MS) return finish({ failureReason: 'rewrite_no_time' })

  const asked = needRewrite.map((field, index) => ({ id: index + 1, text: field.current, notes: field.remaining }))
  const reply = await (params.rewrite ?? askRewrite)(asked, timeout)
  if (reply === 'failed') return finish({ failureReason: 'rewrite_failed' })

  const rewritten: string[] = []
  let refused = false
  needRewrite.forEach((field, index) => {
    const proposed = reply.get(index + 1)
    if (!proposed || proposed === field.current) return
    // Keep our Sources tail where the model dropped it.
    const { tail } = splitSourcesTail(field.current)
    const withTail = tail && !splitSourcesTail(proposed).tail ? `${proposed.trim()}\n\n${tail}` : proposed
    if (!rewriteOnlyTakesAway(field.current, withTail)) {
      refused = true
      return
    }
    const after = stripReaderNotes(withTail, options)
    field.current = after.text
    field.remaining = after.remaining
    cut.push(...after.cut)
    operatorWords.push(...after.operatorWords)
    rewritten.push(field.path.join('.'))
  })
  const stillThere = working.some((field) => field.remaining.length > 0)
  return finish({
    rewritten: rewritten.length > 0 ? rewritten : null,
    failureReason: !stillThere ? null : refused ? 'rewrite_refused' : rewritten.length > 0 ? 'rewrite_incomplete' : 'rewrite_declined',
  })
}

/**
 * Read the payload again after a later model repair (the §15 guideline repair rewrites the body after
 * this check): no cut and no rewrite — the §15 verdict already hashed this body — but a note it
 * brought back holds the piece. Null when there is no record to update or nothing new was found.
 */
export function recheckReaderNotesOnText<T>(
  content: T,
  options: ReaderNotesOptions & { operatorCopyOnly?: boolean } = {},
): { content: T; record: ReaderNoteCheckRecord } | null {
  // The operator's exact copy: their words, never held — reworded by the repair or not.
  if (options.operatorCopyOnly || !content || typeof content !== 'object' || Array.isArray(content)) return null
  const root = content as Record<string, unknown>
  const quality = root.quality_checks && typeof root.quality_checks === 'object' ? (root.quality_checks as Record<string, unknown>) : null
  const record = readRecord(quality?.reader_note_check)
  if (!quality || !record) return null
  const notes = readerTextFields(content)
    .flatMap((field) => findReaderNotes(field.text, options).notes)
    .filter((note) => !note.operatorWords)
    .map((note) => note.text)
  const fresh = notes.filter((note) => !record.remaining.includes(note) && !record.operatorWords.includes(note))
  if (fresh.length === 0) return null
  const next: ReaderNoteCheckRecord = {
    ...record,
    status: 'held',
    holdReason: READER_NOTES_HOLD,
    found: [...new Set([...record.found, ...fresh])],
    remaining: [...new Set([...record.remaining, ...fresh])],
    failureReason: record.failureReason ?? 'after_guideline_repair',
  }
  return { content: { ...root, quality_checks: { ...quality, reader_note_check: next } } as T, record: next }
}

/** Run the check on a text payload's reader-facing fields; the record rides on `quality_checks`. */
export async function enforceReaderNotesOnText<T>(
  content: T,
  params: Omit<EnforceReaderNotesParams, 'fields'>,
): Promise<{ content: T; record: ReaderNoteCheckRecord } | null> {
  if (!content || typeof content !== 'object' || Array.isArray(content)) return null
  const fields = readerTextFields(content)
  if (fields.length === 0) return null
  const { changes, record } = await enforceReaderNotes({ ...params, fields })
  let next: unknown = content
  for (const change of changes) next = writeAt(next, change.path, change.text)
  const root = next as Record<string, unknown>
  const quality = root.quality_checks && typeof root.quality_checks === 'object' && !Array.isArray(root.quality_checks)
    ? (root.quality_checks as Record<string, unknown>)
    : {}
  return { content: { ...root, quality_checks: { ...quality, reader_note_check: record } } as T, record }
}

/** Run the check on a carousel's or a Graphic's caption; the record rides on `carousel_copy`. */
export async function enforceReaderNotesOnCaption(
  carouselCopy: Record<string, unknown>,
  params: Omit<EnforceReaderNotesParams, 'fields'>,
): Promise<{ carouselCopy: Record<string, unknown>; record: ReaderNoteCheckRecord } | null> {
  const caption = typeof carouselCopy.caption === 'string' ? carouselCopy.caption : ''
  if (!caption.trim()) return null
  const { changes, record } = await enforceReaderNotes({ ...params, fields: [{ path: ['caption'], text: caption }] })
  const next = changes.length > 0 ? { ...carouselCopy, caption: changes[0].text } : { ...carouselCopy }
  return { carouselCopy: { ...next, reader_note_check: record }, record }
}

// ── the hold ─────────────────────────────────────────────────────────────────────────────────────

function readRecord(value: unknown): ReaderNoteCheckRecord | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Partial<ReaderNoteCheckRecord>
  return record.version === 1 && typeof record.status === 'string' && Array.isArray(record.remaining)
    ? (record as ReaderNoteCheckRecord)
    : null
}

/**
 * THE hold rule: the notes a held piece still carries on its CURRENT copy — a person who edits the
 * note out lifts it. Null when the piece has no record (made before the check): silence is neither a
 * pass nor a hold. An empty array is a pass.
 */
export function readerNoteHold(row: { content?: unknown; carousel_copy?: unknown }): string[] | null {
  const copy = row.carousel_copy && typeof row.carousel_copy === 'object' ? (row.carousel_copy as Record<string, unknown>) : null
  const quality = row.content && typeof row.content === 'object'
    ? (row.content as { quality_checks?: unknown }).quality_checks
    : null
  const records: Array<{ record: ReaderNoteCheckRecord; text: string }> = []
  const fromCopy = readRecord(copy?.reader_note_check)
  if (fromCopy) records.push({ record: fromCopy, text: typeof copy?.caption === 'string' ? copy.caption : '' })
  const fromText = readRecord(quality && typeof quality === 'object' ? (quality as Record<string, unknown>).reader_note_check : null)
  if (fromText) records.push({ record: fromText, text: readerTextFields(row.content).map((field) => field.text).join('\n') })
  if (records.length === 0) return null
  return records.flatMap(({ record, text }) => {
    if (record.status !== 'held') return []
    const current = normalise(text)
    return record.remaining.filter((note) => current.includes(normalise(note)))
  })
}

/** The sentence a person reads for a held piece. */
export function readerNotesSentence(notes: readonly string[]): string {
  const first = notes[0] ?? ''
  const quoted = first.length > 120 ? `${first.slice(0, 117)}…` : first
  return `It still has a note about its sources meant for the reviewer, not the reader: "${quoted}".`
}
