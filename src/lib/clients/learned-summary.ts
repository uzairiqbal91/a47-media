import { parseMarkdownToLensData } from '@/lib/lens/lens-parser'
import { deriveConstraintsFromLens } from '@/lib/lens/writer-constraints'

/**
 * ENG-477 screen 2 — the short read-back of everything we learned.
 *
 * ─── The defect ───
 *
 * Andre, fourth run-through: *"Screen number two should be showing a summary about everything that
 * it has learned from the writings and from the website links."*
 *
 * It was showing the whole sample-lens document — six long prose sections, the same document the
 * operator meets again in a different form on screen 4. On a screen-share that is a wall of text
 * nobody reads out loud, and the one thing it was supposed to deliver — *here is your voice, read
 * back to you, before we asked you anything* — was buried inside it.
 *
 * So the document moves behind a disclosure and this takes its place: four facts and two counts,
 * each traceable to something that was actually read.
 *
 * ─── Nothing here is written by a model for this screen ───
 *
 * Every line is lifted or measured:
 *
 *   voice     the lens's own Tone & Style (or Brand Voice) section, first sentence
 *   audience  its Target Audience section, first sentence
 *   covers    its Topics Covered section, split into items
 *   never     `deriveConstraintsFromLens` — the same extraction that pre-fills the writing limits
 *   length    the measured average of the samples the operator pasted
 *   sources   `item_count` from the ingest runs — pages and posts actually read
 *
 * That constraint is deliberate. A summary generated separately would be a second opinion about the
 * client, free to disagree with the document it summarises — and the disagreement would surface as
 * a screen-share where the summary says one thing and screen 4 says another.
 *
 * A field that cannot be read comes back null and is simply not shown. Half a summary is honest;
 * a filled-in one is not.
 */

export interface LearnedSummary {
  /** How they sound — one sentence. */
  voice: string | null
  /** Who they write for — one sentence. */
  audience: string | null
  /** What they cover. At most four, because this is read aloud. */
  covers: string[]
  /** What their writing does not do, in the client's language. */
  never: string[]
  /** The measured average length of the samples the operator pasted. */
  typicalWords: number | null
  /** What was read, and how much of it. */
  sources: Array<{ label: string; detail: string }>
}

/** At most this many topics on screen. Beyond four it stops being a summary. */
const MAX_TOPICS = 4

export interface LearnedSummaryInput {
  /** The sample lens document. Null while the read is still running. */
  sampleLensMarkdown: string | null
  /** The measured average words across the pasted samples, from `seedTargetFromSampleAverage`. */
  typicalWords: number | null
  /** Ingest runs, as the findings panel already reads them. */
  ingestRuns: Array<{
    source_type: string | null
    status: string | null
    item_count: number | null
  }>
  /** How many pieces of writing the operator pasted. */
  sampleCount: number
}

export function buildLearnedSummary(input: LearnedSummaryInput): LearnedSummary {
  const lens = input.sampleLensMarkdown ? parseMarkdownToLensData(input.sampleLensMarkdown) : null

  return {
    // Tone & Style is the section that answers "how do they sound"; Brand Voice is the fallback
    // because an older generation put the same answer there.
    voice: firstSentence(lens?.tone_style) ?? firstSentence(lens?.brand_voice),
    audience: firstSentence(lens?.target_audience),
    covers: listItems(lens?.topics_covered).slice(0, MAX_TOPICS),
    never: input.sampleLensMarkdown ? neverList(input.sampleLensMarkdown) : [],
    typicalWords: input.typicalWords,
    sources: sourceLines(input.ingestRuns, input.sampleCount),
  }
}

/** Whether there is enough here to be worth showing at all. */
export function summaryHasContent(summary: LearnedSummary): boolean {
  return Boolean(
    summary.voice ||
      summary.audience ||
      summary.covers.length > 0 ||
      summary.never.length > 0 ||
      summary.typicalWords !== null,
  )
}

/**
 * The first sentence of a section, trimmed of markdown furniture.
 *
 * Bullets, bold markers and headings are stripped rather than rendered: this lands in a definition
 * list, not a prose block, so a stray `**` would show as literal asterisks on a client's screen.
 */
function firstSentence(section: string | undefined): string | null {
  if (!section) return null
  const flat = section
    .split('\n')
    .map((line) => line.replace(/^[-*•]\s*/, '').replace(/^#+\s*/, '').trim())
    .filter((line) => line.length > 0)
    .join(' ')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!flat) return null

  // Split on a full stop followed by a space and a capital — not on every full stop, which would
  // cut "e.g." and decimals mid-sentence.
  const match = flat.match(/^(.*?[.!?])(?:\s+[A-Z(]|$)/)
  const sentence = (match?.[1] ?? flat).trim()
  return sentence.length > 0 ? sentence : null
}

/**
 * A section's items, whether it was written as bullets or as a comma-separated line.
 *
 * Both shapes occur in real lenses, and a bullets-only reader silently produced an empty topic list
 * for every client whose lens used the prose form.
 */
function listItems(section: string | undefined): string[] {
  if (!section) return []

  const bullets = section
    .split('\n')
    .filter((line) => /^\s*[-*•]/.test(line))
    .map((line) => line.replace(/^\s*[-*•]\s*/, '').replace(/\*\*/g, '').trim())
    // A bullet that runs to a full sentence is a paragraph wearing a dash. Keep the part before the
    // first colon or full stop, which is where these lenses put the topic itself.
    .map((line) => line.split(/[:.]/)[0].trim())
    .filter((line) => line.length > 0 && line.length <= 60)

  if (bullets.length > 0) return bullets

  const flat = section.replace(/\*\*/g, '').split('\n')[0]
  return flat
    .split(/[,;]/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && part.length <= 60)
}

/**
 * What their writing does not do — read from the same extraction that pre-fills the writing limits.
 *
 * Sharing that extraction is the point: screen 5 asks the operator to confirm these very rules, so
 * a client who is told "never uses exclamation marks" here and then shown an unticked exclamation
 * rule two screens later has been shown two different beliefs about themselves.
 */
function neverList(markdown: string): string[] {
  const derived = deriveConstraintsFromLens(markdown)
  const never: string[] = []
  if (derived.forbidBodyQuestions) {
    never.push(
      derived.questionExemption
        ? `Asks questions in the body — except ${derived.questionExemption}`
        : 'Asks questions in the body',
    )
  }
  if (derived.forbidBodyExclamations) {
    never.push(
      derived.exclamationExemption
        ? `Uses exclamation marks — except ${derived.exclamationExemption}`
        : 'Uses exclamation marks',
    )
  }
  return never
}

/** What was read, and how much of it. Only sources that actually returned something. */
function sourceLines(
  runs: LearnedSummaryInput['ingestRuns'],
  sampleCount: number,
): Array<{ label: string; detail: string }> {
  const lines: Array<{ label: string; detail: string }> = []

  if (sampleCount > 0) {
    lines.push({
      label: 'Their writing',
      detail: `${sampleCount} ${sampleCount === 1 ? 'piece' : 'pieces'} read`,
    })
  }

  for (const [type, label, noun] of [
    ['website', 'Their website', 'page'],
    ['instagram', 'Their Instagram', 'post'],
  ] as const) {
    // The LATEST completed run for this source. Summing every run would double-count a re-ingest,
    // which is the reading an operator would spot instantly and never trust again.
    const run = runs.filter((r) => r.source_type === type && r.status === 'completed').at(-1)
    const count = run?.item_count ?? 0
    if (count > 0) {
      lines.push({ label, detail: `${count} ${count === 1 ? noun : `${noun}s`} read` })
    }
  }

  return lines
}
