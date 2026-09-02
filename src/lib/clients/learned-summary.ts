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
 * One readable line describing a section — the claim, not the evidence for it.
 *
 * ─── Why this is not "the first sentence" ───
 *
 * It was, and the end-to-end run on 2026-09-02 showed what that produces. These lens sections are
 * not prose: they are a sub-heading, then bullets of the form
 *
 *     <claim>: "<quoted evidence>" [sample 2]
 *
 * then another sub-heading and a list of open questions. Taking "the first sentence" of that
 * flattened text yielded, verbatim on screen 2:
 *
 *     Observed patterns Sentences predominantly short and declarative: "Regulators have been
 *     slow." [sample 1] / "Cooling is the harder problem." [sample 2] … Average sentence length?
 *
 * — the whole section, headings and citations included, ending mid-question. On the one screen
 * designed to be read aloud to a client.
 *
 * Two separate causes, both worth naming because either alone would still break it: the sub-heading
 * is not a markdown `#` heading so it was never stripped, and the sentence regex required a full
 * stop followed by a capital, which `slow." [sample 1]` is not.
 *
 * ─── What it takes instead ───
 *
 * The first BULLET's claim, cut at the colon that introduces its evidence. That is a phrase the
 * analysis already wrote to be read — "Sentences predominantly short and declarative" — rather than
 * something assembled here.
 */
function firstSentence(section: string | undefined): string | null {
  if (!section) return null

  for (const raw of section.split('\n')) {
    const line = raw
      .replace(/^\s*[-*•]\s*/, '')
      .replace(/^#+\s*/, '')
      .replace(/\*\*/g, '')
      .trim()
    if (!line) continue
    // A sub-heading: a short line that states no claim. "Observed patterns", "Observable signals",
    // "Avoid". Skipping by SHAPE rather than by a list of known headings — the list would go stale
    // the first time the lens prompt gained a section.
    if (isSubHeading(line)) continue

    const claim = readClaim(line)
    if (claim) return claim
  }

  return null
}

/**
 * A short line with no sentence punctuation is a label, not a claim.
 *
 * A COMMA disqualifies it: the sub-headings a lens writes ('Observed patterns', 'Observable
 * signals', 'Avoid', 'Signals & Uncertainties') never contain one, while a short comma-separated
 * topic list — 'AI infrastructure, enterprise buying, regulation' — is five words and no full stop,
 * and was being skipped as a heading. That emptied the Covers line for every client whose lens
 * writes topics as prose rather than bullets.
 */
function isSubHeading(line: string): boolean {
  if (/[.!?:,]/.test(line)) return false
  return line.split(/\s+/).length <= 5
}

/**
 * The claim a bullet makes, without the evidence it cites.
 *
 * Cut at the colon ONLY when what follows looks like quoted evidence or a citation — a colon inside
 * ordinary prose ("The dispute turns on this: nobody agrees") is part of the sentence, and cutting
 * there would truncate a real answer. Then trim to one sentence and drop any `[sample 2]` marker,
 * which is a provenance tag for a reader of the full document, not part of the description.
 */
function readClaim(line: string): string | null {
  let text = line

  const colon = text.indexOf(': ')
  if (colon > 0 && /^["“'\[]/.test(text.slice(colon + 2).trim())) {
    text = text.slice(0, colon)
  }

  text = text
    .replace(/\[sample[^\]]*\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim()

  // A trailing question ("Average sentence length?") is a prompt to the interviewer, not a
  // description of the client. Better to say nothing about the voice than to ask the client a
  // question on the screen that is supposed to be telling them about themselves.
  if (text.endsWith('?')) return null

  // One sentence, when there are several. The lookahead is a space then a capital OR an opening
  // quote — the previous version only accepted a capital, which is why a quoted sentence never
  // terminated.
  const match = text.match(/^(.*?[.!?])(?:\s+["“(A-Z]|$)/)
  const sentence = (match?.[1] ?? text).trim().replace(/[;,]$/, '')

  if (sentence.length === 0) return null
  // A whole paragraph is not a summary line. Nothing usable was found rather than a wall of text.
  return sentence.length <= 200 ? sentence : null
}

/**
 * A section's items, whether it was written as bullets or as a comma-separated line.
 *
 * Both shapes occur in real lenses, and a bullets-only reader silently produced an empty topic list
 * for every client whose lens used the prose form.
 */
function listItems(section: string | undefined): string[] {
  if (!section) return []

  /**
   * Only the FIRST sub-section lists topics. Everything after it is scaffolding.
   *
   * A generated lens section is a sequence of sub-headings: "Observed patterns" holds the claims,
   * then "Observable signals" holds the interviewer's prompts, then "Avoid", then "Signals &
   * Uncertainties". Reading the whole section put the prompts on screen as topics — Torchlight 10's
   * Covers line read "Consistent attention to regulatory gaps or inaction · Dominant subjects ·
   * Niche or breadth · Recurring frames" on the screen that tells a client what they write about.
   *
   * The first attempt filtered bullets that open with a question. That was the wrong discriminator
   * and it is worth recording why: this client's prompts are written `Dominant subjects: Platform
   * economics`, with a COLON, so they read as ordinary claims and sailed through. The shape that
   * actually separates them is the sub-heading, not the punctuation — which is the same structure
   * `firstSentence` already navigates.
   *
   * Stopping at the second sub-heading needs no list of known headings, so a renamed or added one
   * cannot silently reopen this.
   */
  const lines: string[] = []
  let started = false
  for (const raw of section.split('\n')) {
    const line = raw.replace(/\*\*/g, '').trim()
    if (!line) continue
    // A BULLETED line is never a sub-heading, however short. Sub-headings carry no marker, and
    // testing them alike made '- Enterprise buying cycles' look like one and truncated the list.
    const isBullet = /^[-*•]/.test(line)
    if (!isBullet && isSubHeading(line)) {
      if (started) break
      continue
    }
    started = true
    lines.push(raw)
  }

  const bullets = lines
    .filter((line) => /^\s*[-*•]/.test(line))
    .map((line) => line.replace(/^\s*[-*•]\s*/, '').replace(/\*\*/g, '').trim())
    // A bullet that runs to a full sentence is a paragraph wearing a dash. Keep the part before the
    // first colon or full stop, which is where these lenses put the topic itself.
    .map((line) => line.split(/[:.]/)[0].trim())
    .filter((line) => line.length > 0 && line.length <= 60)

  if (bullets.length > 0) return bullets

  // Both shapes occur in real lenses. A bullets-only reader produced an empty topic list for every
  // client whose lens used the prose form.
  const flat = (lines[0] ?? '').replace(/\*\*/g, '')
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
    /**
     * The LATEST run for this source that finished with something.
     *
     * `partial` counts, and must: the Instagram path writes it whenever some images were skipped or
     * truncated, and `deriveFindings` and the board both treat it as terminal-and-successful. This
     * read accepted only `completed`, so on the end-to-end run the findings panel said "Read 30
     * posts from restofworld" while the summary's own source line omitted Instagram entirely — two
     * lines on one screen disagreeing about whether we had read it.
     *
     * Summing every run instead of taking the last would double-count a re-ingest, which is the
     * reading an operator spots instantly and never trusts again.
     */
    const run = runs
      .filter((r) => r.source_type === type && (r.status === 'completed' || r.status === 'partial'))
      .at(-1)
    const count = run?.item_count ?? 0
    if (count > 0) {
      lines.push({ label, detail: `${count} ${count === 1 ? noun : `${noun}s`} read` })
    }
  }

  return lines
}
