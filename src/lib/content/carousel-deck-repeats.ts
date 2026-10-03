import { isFunctionWord, isOperatorWordsText, passageWords } from '@/lib/content/carousel-copy-meaning'
import { splitSentences } from '@/lib/content/slop/sentences'

/**
 * ENG-918 — a sentence a deck says twice, and filler written to fill a box.
 *
 * Prod f3f9428b (30 Sep): the writer, told slide 6 needed 30+ words and a closing takeaway, appended
 * slide 5's closing paragraph to the operator's last line, word for word. Nothing checked bodies
 * against each other (`duplicate_headline` reads headlines only), so the repeat shipped.
 *
 * Deterministic and subtractive: a repeated or filler sentence is CUT, never rewritten, so nothing new
 * can be invented here. A sentence the operator's own draft says twice is their choice — recorded,
 * never cut. On an exact-copy deck nothing is ever cut: every repeat is only recorded. A body is never
 * cut to nothing: its last sentence stays and is named (review round 1 — an emptied body is a blocking
 * `body_required`, and a rewrite of it could bring the repeat straight back).
 */

export type DeckRepeatField = 'body' | 'secondaryBody'
type DeckTextField = 'headline' | DeckRepeatField

export interface DeckRepeatRecord {
  field: DeckRepeatField
  /** The sentence as it stood on the slide. */
  sentence: string
  /** `repeat`: it says again what an earlier slide (or this slide's own headline) said. `filler`: it says nothing. */
  kind: 'repeat' | 'filler'
  /** For a repeat: where it was said first. */
  of?: { position: number; field: DeckTextField }
  /**
   * `removed` — cut from the slide. `operator_repeat` — the operator's draft says it twice too, so it
   * stays. `kept` — left in place and named: an exact-copy deck, a check after the fit pass, the only
   * sentence of a body, or the operator's own line repeating the writer's paraphrase of it.
   */
  action: 'removed' | 'operator_repeat' | 'kept'
}

export interface DeckRepeatSlide {
  headline: string
  body?: string
  secondaryBody?: string
}

/** Below this many words a sentence ("Look again.") is a beat, not a paragraph worth policing. */
const MIN_REPEAT_WORDS = 3
/** Content words a near-duplicate needs before a word-overlap match means anything. */
const MIN_NEAR_CONTENT_WORDS = 4
/** Share of a later sentence's content words found in ONE earlier sentence that makes it a repeat. */
const NEAR_REPEAT_SHARE = 0.85
/** A sentence that says "not" says the opposite of one that does not, whatever words they share. */
const NEGATIONS = new Set([
  'not', 'no', 'never', 'none', 'nor', 'neither', 'nothing', 'cannot', 'cant', 'dont', 'doesnt', 'didnt',
  'wont', 'isnt', 'arent', 'wasnt', 'werent', 'couldnt', 'shouldnt', 'wouldnt', 'hasnt', 'havent', 'hadnt',
])
/**
 * Review round 2 — words that flip a claim's direction but are function words to the overlap test
 * ("went up" / "went down", "more than" / "less than"): compared like negations.
 */
const POLARITY = new Set(['more', 'less', 'up', 'down', 'before', 'after', 'over', 'under', 'above', 'below', 'higher', 'lower'])
/** Filler of the "In short, …" kind only when the sentence is this short: a longer one carries a fact. */
const FILLER_OPENER_MAX_WORDS = 10

/**
 * Filler a writer adds to reach a word range: a sentence that only announces a conclusion, tells the
 * reader that something matters, or points them at a fact the slide already gave. English decks only.
 * Matched on writer-made sentences only — a line of the operator's own draft is never filler.
 */
const FILLER_OPENER = /^(?:in conclusion|in summary|to sum (?:it )?up|to summari[sz]e|all in all|in short|the bottom line is|the takeaway(?: here)? is)\b/i
const FILLER_PATTERNS: readonly RegExp[] = [
  /^(?:and )?(?:this|that|it)(?:['’]s| is) (?:why (?:it|this|that) matters|what matters|worth (?:noting|knowing|remembering|keeping in mind|watching))[.!]?$/i,
  /^(?:and )?(?:this|that|it|here['’]s why (?:this|that|it)) matters(?: (?:for|to) you)?[.!]?$/i,
  // Prod 7777c6d7 (ENG-918): "That's the train journey time to know when weighing your travel options."
  /^(?:this|that)(?:['’]s| is) the [\p{L}\s-]{1,60}? to (?:know|remember|watch|keep in mind)\b/iu,
  // "Check which departure suits your trip before you plan around the train."
  /^check (?:which|what|how|when|whether|if)\b[\s\S]*\bbefore you\b/i,
  /^(?:only )?time will tell\b|^stay tuned\b|^watch this space\b|^food for thought\b/i,
]

function contentWords(sentence: string): string[] {
  return passageWords(sentence).filter((word) => !isFunctionWord(word))
}

interface Sentence {
  text: string
  start: number
  end: number
  words: string[]
  /** Content words in order, each once. */
  content: string[]
  negations: number
  /** Polarity words in order ("up", "less"…): a sentence that says "down" is not one that says "up". */
  polarity: string
  /** Content words that are a figure or a name: one of these left unmatched is a different fact. */
  specific: Set<string>
}

function sentenceAt(text: string, start: number, end: number): Sentence {
  const sentence = text.slice(start, end)
  const words = passageWords(sentence)
  return {
    text: sentence,
    start,
    end,
    words,
    content: [...new Set(contentWords(sentence))],
    negations: words.filter((word) => NEGATIONS.has(word)).length,
    polarity: words.filter((word) => POLARITY.has(word)).join(' '),
    specific: new Set([
      ...words.filter((word) => /\d/.test(word)),
      // Capitalised past the sentence's first word: a name ("India", "China").
      ...passageWords(sentence.replace(/^\S+/, '').match(/\p{Lu}[\p{L}\p{N}'’]*/gu)?.join(' ') ?? ''),
    ]),
  }
}

/**
 * A field's sentences, with offsets into it. A single line break is a soft wrap inside a sentence
 * (review round 1): split per line, a sentence wrapped across two lines became two fragments, and a
 * fragment matching a headline was cut, leaving half a sentence.
 */
function sentencesOf(text: string): Sentence[] {
  return splitSentences(text).map((span) => sentenceAt(text, span.start, span.end))
}

/**
 * Does `later` say again what `earlier` said? The same words in the same order, or (for a sentence
 * with enough content words) nearly all of its content words inside the one earlier sentence, in the
 * same order and with the same negation — "Malaysia's exports to China rose" is not "China's exports
 * to Malaysia rose", and "will not raise" is not "will raise". A sentence always repeats itself.
 */
export function repeatsSentence(later: string, earlier: string): boolean {
  return isRepeat(sentenceAt(later, 0, later.length), sentenceAt(earlier, 0, earlier.length))
}

function isRepeat(later: Sentence, earlier: Sentence): boolean {
  if (later.words.length < MIN_REPEAT_WORDS || earlier.words.length === 0) return false
  if (later.words.join(' ') === earlier.words.join(' ')) return true
  if (later.content.length < MIN_NEAR_CONTENT_WORDS || later.negations !== earlier.negations) return false
  if (later.polarity !== earlier.polarity) return false
  // Review round 2 — a figure or a name the earlier sentence does not have makes it a different fact
  // ("exports to India" / "exports to China"), however many other words they share.
  if ([...later.specific].some((word) => !earlier.content.includes(word))) return false
  const positions = later.content.map((word) => earlier.content.indexOf(word)).filter((index) => index >= 0)
  if (positions.length / later.content.length < NEAR_REPEAT_SHARE) return false
  return positions.every((position, index) => index === 0 || position > positions[index - 1])
}

/** Does the operator's own draft say this sentence twice (or more)? Then repeating it is their choice. */
function draftRepeats(sentence: Sentence, draftSentences: readonly Sentence[]): boolean {
  return draftSentences.filter((candidate) => isRepeat(sentence, candidate) || isRepeat(candidate, sentence)).length >= 2
}

/** A writer-made sentence that only fills space (English). Exported for the tests. */
export function isFillerSentence(sentence: string): boolean {
  const text = sentence.trim().replace(/^["“‘'(]+/, '')
  // Review round 2 — a figure, or more after a colon or dash, is a fact, not filler.
  if (/\d|[:—–]/.test(text)) return false
  if (FILLER_OPENER.test(text)) return passageWords(text).length <= FILLER_OPENER_MAX_WORDS
  return FILLER_PATTERNS.some((pattern) => pattern.test(text))
}

function cut(text: string, spans: ReadonlyArray<{ start: number; end: number }>): string {
  let result = text
  for (const span of [...spans].sort((a, b) => b.start - a.start)) {
    result = result.slice(0, span.start) + result.slice(span.end)
  }
  return result
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').trim())
    .filter((line, index, lines) => line !== '' || (index > 0 && lines[index - 1] !== ''))
    .join('\n')
    .trim()
}

export interface DeckRepeatOptions {
  /** The operator's own draft: a sentence it says twice is theirs to repeat, and its lines are never filler. */
  operatorCopy?: string
  /** Look for filler too (own-copy decks in English). Repeats are always looked for. */
  filler?: boolean
  /** Record only, cut nothing: an exact-copy deck, or the check after the fit pass. */
  recordOnly?: boolean
}

/**
 * Every sentence in a slide's body or second text block that an earlier slide (any field) or this
 * slide's own headline already said, and — with `filler` — every writer-made filler sentence. Cut
 * unless `recordOnly`, the draft itself says it twice, it is the body's last sentence, or it is the
 * operator's own line repeating the writer's paraphrase. Headlines are never cut here
 * (`duplicate_headline` owns them). The slides come back in order, with what was found per slide.
 */
export function removeDeckRepeats<T extends DeckRepeatSlide>(
  slides: readonly T[],
  options: DeckRepeatOptions = {},
): { slides: T[]; records: DeckRepeatRecord[][] } {
  const draft = options.operatorCopy ?? ''
  const draftSentences = draft ? sentencesOf(draft) : []
  const draftText = ` ${passageWords(draft).join(' ')} `
  // Review round 1 — the operator's own line, however short ("Stay tuned."), word for word in their draft.
  const verbatimLine = (sentence: Sentence) => Boolean(draft) && draftText.includes(` ${sentence.words.join(' ')} `)
  const operatorLine = (sentence: Sentence) => verbatimLine(sentence) || isOperatorWordsText(sentence.text, draft)
  // What earlier slides said, as they will ship (after any cut on them).
  const said: Array<{ sentence: Sentence; position: number; field: DeckTextField }> = []
  const records: DeckRepeatRecord[][] = []
  const out: T[] = []
  slides.forEach((slide, index) => {
    const position = index + 1
    const slideRecords: DeckRepeatRecord[] = []
    const next: T = { ...slide }
    const ownSaid: Array<{ sentence: Sentence; position: number; field: DeckTextField }> = sentencesOf(slide.headline ?? '')
      .map((sentence) => ({ sentence, position, field: 'headline' }))
    for (const field of ['body', 'secondaryBody'] as const) {
      const text = slide[field] ?? ''
      if (!text.trim()) continue
      const sentences = sentencesOf(text)
      const removed: Sentence[] = []
      sentences.forEach((sentence, sentenceIndex) => {
        const first = [...said, ...ownSaid].find((earlier) => isRepeat(sentence, earlier.sentence))
        const filler = !first && options.filler && isFillerSentence(sentence.text) && !operatorLine(sentence)
        if (!first && !filler) {
          ownSaid.push({ sentence, position, field })
          return
        }
        // Review round 1 — a body is never cut to nothing (its last remaining sentence stays, named),
        // and the operator's own words never lose to the writer's paraphrase of them.
        const lastOfBody = field === 'body' && removed.length === sentences.length - 1 && sentenceIndex === sentences.length - 1
        // Review round 2 — decided on the verbatim test alone: a paraphrase often keeps a five-word run.
        const keptOverParaphrase = Boolean(first) && verbatimLine(sentence) && !verbatimLine(first!.sentence)
        const action: DeckRepeatRecord['action'] = first && draftRepeats(sentence, draftSentences)
          ? 'operator_repeat'
          : options.recordOnly || lastOfBody || keptOverParaphrase ? 'kept' : 'removed'
        slideRecords.push({
          field,
          sentence: sentence.text,
          kind: first ? 'repeat' : 'filler',
          ...(first ? { of: { position: first.position, field: first.field } } : {}),
          action,
        })
        if (action === 'removed') removed.push(sentence)
      })
      if (removed.length > 0) (next as DeckRepeatSlide)[field] = cut(text, removed)
    }
    said.push(...ownSaid)
    records.push(slideRecords)
    out.push(next)
  })
  return { slides: out, records }
}
