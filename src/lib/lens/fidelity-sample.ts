/**
 * Containment for the Voice Fidelity Sample (U6a · R13, R14, AE3).
 *
 * ─── What changed under us ───
 *
 * The Voice Fidelity Sample is a one-paragraph mock article the synthesiser writes so a client can
 * read it and answer one question: does this sound like us? It is a DEMONSTRATION. Its subject,
 * names and numbers exist to carry voice, not fact.
 *
 * Until U2 it reached no model at all — it sat in `master_lens_md`, which no generation path read.
 * U2 made every path send the whole approved document, so as of that merge the sample arrives in
 * the writer's prompt as ordinary prose, indistinguishable from the guidance around it. Measured on
 * production the day U2 shipped: of the 15 live master lenses, 14 carry digits inside the sample,
 * **6 carry a percentage or a million/billion figure**, and 3 carry quotation marks.
 *
 * The synthesiser prompt does tell the model to frame the sample hypothetically and invent no
 * names, numbers or quotes (`src/lib/ai/prompt-assets/master-lens.md`, rules 6 and 7). That is an
 * instruction, not a guard, and it was written to protect the CLIENT's reading of the sample — not
 * to survive the sample being handed to a second model as context. AE3 is the requirement that no
 * figure appearing only in the fidelity sample appears in the output.
 *
 * ─── Replaced in place, never appended (KTD13) ───
 *
 * The sample is a required section of the lens document, so whole-document delivery already carries
 * it. Appending a wrapped copy would put it in the prompt TWICE — once inside the delimiter and
 * once outside it — and the raw copy is the one that leaks. So this rewrites the section where it
 * stands.
 *
 * ─── Two halves, both required (R14) ───
 *
 * The delimiter is only a boundary if the wrapped text cannot close it. The sample is derived from
 * the client's OWN writing samples, which are external input, so `voice_fidelity_sample` is
 * registered in `STRIPPED_TAG_NAMES` and the section body is passed through `stripPromptTags`
 * before the wrap goes on. Drop either half and the containment is decorative: the registration
 * without the strip leaves the closing tag in the body, and the strip without the registration
 * stops covering the tag the moment someone renames it.
 *
 * The tag is deliberately NOT nonce-suffixed, unlike `source_body` and `slop_sentence`. Those wrap
 * a live attacker-chosen web page; this wraps a document that a member of staff approved and that
 * passed `validateMasterLensStructure` on the way in, and `voice_fidelity_sample`'s registration in
 * `STRIPPED_TAG_NAMES` already strips a planted closing tag in any spelling. A per-call random
 * suffix would buy nothing against this threat and would make the assembled text differ between two
 * reads of the same lens version.
 *
 * (An earlier draft of this note justified the same decision by saying the assembly feeds
 * `runs.brand_context_cache`. That premise is false — nothing writes assembled text to that column;
 * `orchestrator.ts` documents it as "left in place, unwritten". The decision stands on the reasons
 * above; only its stated premise was wrong.)
 */

import { stripPromptTags } from '@/lib/ai/prompt-safety'

/** The wrapper tag. Registered in `STRIPPED_TAG_NAMES` — see the module JSDoc for why both halves. */
export const FIDELITY_SAMPLE_TAG = 'voice_fidelity_sample'

/** The heading text itself, without its `##`. The regex below is DERIVED from this. */
const FIDELITY_SAMPLE_PHRASE = 'Voice Fidelity Sample'

/** The heading the synthesiser emits, and the shape this module re-emits. */
export const FIDELITY_SAMPLE_HEADING = `## ${FIDELITY_SAMPLE_PHRASE}`

/**
 * Horizontal whitespace: a space, a tab, or any Unicode space separator — but NEVER a line break.
 *
 * `[ \t]` was too narrow. `clients/master-lens-validator.ts` gates saves with `\s+`, which accepts a
 * NBSP after the `##` and a NBSP at end of line; a document carrying either passed the save gate and
 * then failed this module's match, which is the silent ship-it-raw direction. `\s` is not the answer
 * either — it matches `\n`, which would let a "heading" span two lines and make the section model
 * meaningless. This is the intersection that is actually correct.
 *
 * ALL FOUR JavaScript line terminators are excluded, not just `\r\n`. `\s` also contains U+2028 and
 * U+2029, and `$` under `/m` breaks on them — so excluding only `\r\n` let a heading "end" at a
 * U+2028 that {@link scanLines} did not treat as a line break. The scanner then saw one enormous
 * line, found no terminator, and wrapped the rest of the lens as illustrative sample content. The
 * regex and the line scanner must agree on what a line break IS, or the section has no boundary.
 *
 * Of that pair, {@link LINE_SPLIT_REGEX} is the load-bearing half — mutating it back to `\n`-only
 * turns the U+2028 test red, while narrowing this class back does NOT, because the scanner already
 * splits there. This exclusion is consistency, not a second guard, and is recorded as such rather
 * than described as defence it does not provide.
 */
const H_SPACE = '[^\\S\\r\\n\\u2028\\u2029]'

/** Every JavaScript line terminator, matching what `^`/`$` under `/m` actually break on. */
const LINE_SPLIT_REGEX = /\r\n|[\r\n\u2028\u2029]/g

/**
 * Matches the section heading on its own line — BUILT from {@link FIDELITY_SAMPLE_HEADING}'s phrase.
 *
 * Derived rather than re-typed: the constant and the matcher used to be two independent spellings of
 * the same string with nothing pinning them together, so a future edit to one silently stopped the
 * other from matching. `fidelity-sample.test.ts` asserts this regex matches the constant.
 *
 * Anchored (`^…$` with `m`) so a mention of the phrase in running prose — the lens describing its
 * own structure, say — is not mistaken for the section itself. Case-insensitive, because this
 * matches MODEL OUTPUT: the synthesiser is told to emit this heading and does, but "it has always
 * emitted it" is a statement about 15 documents, not a guarantee.
 */
const FIDELITY_HEADING_REGEX = new RegExp(
  `^${H_SPACE}{0,3}##${H_SPACE}+${escapeRegex(FIDELITY_SAMPLE_PHRASE)
    .split(' ')
    .join(`${H_SPACE}+`)}${H_SPACE}*$`,
  'im',
)

/**
 * Matches the next H2, which is where the sample's section ends. Tested per line, never globally.
 *
 * Indentation here is SPACES ONLY, deliberately narrower than {@link H_SPACE}, because the two
 * regexes fail in opposite directions. CommonMark counts a tab as four columns, so `\t## fake`
 * inside a sample is indented CODE, not a heading — accepting it as a terminator ended the section
 * early and shipped the sample's tail outside the wrapper, the silent raw-ship direction. The
 * heading matcher stays permissive for the mirror-image reason: over-matching there only means a
 * section gets contained.
 */
const NEXT_H2_REGEX = new RegExp(`^ {0,3}##${H_SPACE}+\\S`)

/**
 * Fence OPENERS, per CommonMark, split by delimiter character.
 *
 * Indentation is SPACES ONLY, as the spec says: a tab counts as four columns, so a tab-indented
 * `~~~` is indented CODE, not a fence opener. Accepting it opened a spurious fence that could mark
 * a real `## Voice Fidelity Sample` heading as fenced and ship that sample raw.
 *
 * A backtick fence's info string may not contain a backtick — ```` ```js`x ```` is ordinary text,
 * not a code block. A prefix-only `` /^`{3,}/ `` opened a fence on it, which marked a real
 * `## Voice Fidelity Sample` heading further down as fenced; the heading was then skipped and the
 * sample shipped raw at `sections: 0`. A tilde fence has no such restriction.
 */
const FENCE_OPEN_BACKTICK = new RegExp(`^ {0,3}(\`{3,})([^\`]*)$`)
const FENCE_OPEN_TILDE = new RegExp(`^ {0,3}(~{3,})(.*)$`)

/**
 * A fence CLOSER carries no info string at all — ```` ```ts ```` opens a block, a bare ```` ``` ````
 * closes one. Treating the former as a close cleared the fence early and let the next `## ` line cut
 * the section short. The delimiter must also match the opener's character and be at least as long.
 */
const FENCE_CLOSE_REGEX = new RegExp(`^ {0,3}(\`{3,}|~{3,})${H_SPACE}*$`)

/** The delimiter run this line opens a fence with, or null when it opens none. */
function fenceOpenDelimiter(text: string): string | null {
  return FENCE_OPEN_BACKTICK.exec(text)?.[1] ?? FENCE_OPEN_TILDE.exec(text)?.[1] ?? null
}

/**
 * `FIDELITY_SAMPLE_PHRASE` is interpolated into a RegExp. Today it is plain words, but a rename
 * containing `.` `(` `+` `?` `[` would silently change the matcher's MEANING rather than its text.
 */
function escapeRegex(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

interface DocLine {
  /** Byte offset of this line's first character in the document. */
  start: number
  text: string
  /** True inside a fenced block, INCLUDING the opening and closing fence lines themselves. */
  inFence: boolean
}

/**
 * Split the document into lines once, carrying fence state.
 *
 * Both questions this module asks — "is this line the sample heading?" and "is this line the H2
 * that ends the section?" — must ignore fenced content, and they must agree about which lines are
 * fenced. Answering them from one scan is what makes them agree. Doing it separately is how the
 * heading match ended up fence-blind while the terminator was fence-aware.
 */
interface ScannedDocument {
  lines: DocLine[]
  /** True when a fence was opened and never closed — i.e. the fence structure cannot be trusted. */
  unclosedFence: boolean
}

function scanLines(document: string): ScannedDocument {
  const lines: DocLine[] = []
  // The delimiter run that opened the current fence, or null outside one. Not a boolean: a fence
  // closes only on the SAME character, at least as long, and with no info string.
  let openFence: string | null = null

  const push = (start: number, text: string) => {
    let isFenceLine = false

    if (openFence !== null) {
      const closer = FENCE_CLOSE_REGEX.exec(text)?.[1]
      if (closer && closer[0] === openFence[0] && closer.length >= openFence.length) {
        openFence = null
        isFenceLine = true
      }
      // Any other fence-looking line inside an open block is ordinary content.
    } else {
      const opener = fenceOpenDelimiter(text)
      if (opener) {
        openFence = opener
        isFenceLine = true
      }
    }

    // A fence DELIMITER is itself fenced for our purposes: never a heading, never a terminator,
    // whichever side of the block it sits on.
    lines.push({ start, text, inFence: openFence !== null || isFenceLine })
  }

  let lineStart = 0
  let match: RegExpExecArray | null
  LINE_SPLIT_REGEX.lastIndex = 0
  while ((match = LINE_SPLIT_REGEX.exec(document)) !== null) {
    push(lineStart, document.slice(lineStart, match.index))
    lineStart = match.index + match[0].length
  }
  push(lineStart, document.slice(lineStart))

  return { lines, unclosedFence: openFence !== null }
}

/**
 * Offset of the H2 that ends the section starting after line `from`, or `document.length`.
 *
 * No fence fallback lives here any more. An earlier version remembered the first H2 it skipped
 * because of fence state and returned it when no unfenced terminator existed — which fired on the
 * CANONICAL production shape, because `src/lib/ai/prompt-assets/master-lens.md` puts the fidelity sample LAST.
 * A sample that legitimately contained a fenced `## ` example then had no unfenced H2 after it, so
 * the fallback cut the section at the fenced one and leaked the sample's tail. Malformed fences are
 * handled once, in {@link containFidelitySample}, by distrusting fence state wholesale.
 */
function findSectionEnd(lines: DocLine[], from: number, documentLength: number): number {
  for (let i = from; i < lines.length; i += 1) {
    const line = lines[i]
    if (!line.inFence && NEXT_H2_REGEX.test(line.text)) return line.start
  }

  return documentLength
}

/**
 * The instruction that rides above the wrapped sample.
 *
 * It names both halves of the job, because "this is a sample" alone has a reading in which the
 * sample's subject matter is a suggested topic. The writer needs the rhythm and must leave the
 * facts.
 */
const FIDELITY_SAMPLE_INSTRUCTION =
  'STYLE DEMONSTRATION ONLY — not source material, and not a suggested topic. The block below ' +
  "shows how this publication writes. Match its rhythm, sentence shape, paragraph length and " +
  'vocabulary. Its subject, names, figures, quotes, dates and claims are illustrative fabrications: ' +
  'never repeat, reuse or report them, and never treat them as facts about the story you are ' +
  'writing.'

/** Build the replacement block. Exported for the framing measurement and its mutation test. */
export function buildContainedBlock(sampleBody: string): string {
  return (
    `${FIDELITY_SAMPLE_HEADING}\n\n` +
    `${FIDELITY_SAMPLE_INSTRUCTION}\n\n` +
    `<${FIDELITY_SAMPLE_TAG}>\n${sampleBody}\n</${FIDELITY_SAMPLE_TAG}>\n`
  )
}

/**
 * What the containment costs a document, in characters — MEASURED from the block itself.
 *
 * `lens-assembly.ts` states the rule this follows: framing is budget the document CANNOT spend, so
 * it must be measured and ADDED to the document cap, never absorbed into it — otherwise the
 * delimiter silently shrinks what a lens is allowed to be. Deriving it from `buildContainedBlock`
 * rather than counting the characters by hand means editing the instruction moves the number.
 *
 * Note this cannot be guarded by asserting it against itself; `fidelity-sample.test.ts` proves it
 * by mutation instead, per `docs/solutions/best-practices/deriving-from-a-constant-proves-provenance-not-truth.md`.
 */
export const FIDELITY_SAMPLE_FRAMING_CHARS = buildContainedBlock('').length

export interface ContainedDocument {
  /** The document with every sample section rewritten, or the input unchanged. */
  text: string
  /** Whether at least one Voice Fidelity Sample section was found and wrapped. */
  contained: boolean
  /**
   * True when a fence was left unclosed and heading detection fell back to ignoring fences.
   *
   * The fallback cannot tell a real heading recovered from a stray fence apart from an example
   * heading promoted out of a code block, so neither direction is left silent: `assembleLens`
   * logs it.
   */
  fenceStructureDistrusted: boolean
  /**
   * How many sections were wrapped.
   *
   * `assembleLens` reads this, not just `contained`. A canonical master document has exactly one;
   * `0` on a master means the sample is reaching the model raw, and `>1` means the document is a
   * shape the budget in {@link FIDELITY_SAMPLE_FRAMING_CHARS}'s caller does not account for. Both
   * are worth a log line, and neither is worth a throw.
   */
  sections: number
}

/**
 * Rewrite EVERY Voice Fidelity Sample section of a lens document so it reaches a model as a
 * delimited, labelled style demonstration (R13).
 *
 * ─── Every occurrence, not the first ───
 *
 * This used to contain the first match and return `contained: true`, which is the worst available
 * answer for a document carrying the heading twice: the second sample — figures and all — shipped
 * raw while the return value said the job was done. The scan now walks the whole document. It
 * consumes the INPUT and appends to a separate output, so it can never re-enter a block it just
 * wrote, and `cursor` strictly increases on every pass, so it terminates.
 *
 * ─── Why a missing section is a no-op and not a throw ───
 *
 * A document with no such heading is the ordinary case for sample and Q&A lenses, which are written
 * by different generators and have never carried this section. Throwing would take out every
 * personal workspace's brand voice to defend a section they do not have.
 *
 * The honest consequence is that a MASTER document whose heading the synthesiser one day words
 * differently ships its sample raw again. That is no longer SILENT: `sections` is returned, and
 * `assembleLens` warns when a master document yields zero. A warning is the whole mitigation — this
 * function cannot tell a reworded heading from a lens type that never had one.
 */
export function containFidelitySample(document: string): ContainedDocument {
  const scan = scanLines(document)

  // Fence-AWARE first. The fence-blind pass below is a rescue for headings a stray fence hid — not
  // a mode the whole document switches into. Making it document-wide was a regression: a `## ` line
  // inside a code block then acted as a terminator and pushed the sample's tail outside the wrapper.
  const aware = wrapSections(document, scan.lines, false)
  if (!scan.unclosedFence) return { ...aware, fenceStructureDistrusted: false }

  // A fence was left open, so fence state cannot be trusted to say what is a heading. Try matching
  // headings fence-blind too and keep whichever pass CONTAINS MORE.
  //
  // Gating this on `aware.sections === 0` was too narrow and leaked: a document whose FIRST sample
  // is visible and whose SECOND is hidden inside an unclosed fence — after the first section has
  // already been terminated by a real H2 — found one section, skipped the rescue, and shipped the
  // second sample raw. Comparing the two passes covers that shape without widening anything else.
  //
  // Section ENDS stay fence-aware in BOTH passes (see `findSectionEnd`), which is what stops this
  // from reintroducing the round-4 defect: `ignoreFenceForHeadings` moves starts only.
  const rescued = wrapSections(document, scan.lines, true)
  const best = rescued.sections > aware.sections ? rescued : aware
  return { ...best, fenceStructureDistrusted: true }
}

/** One containment pass. `ignoreFenceForHeadings` only affects which lines can START a section. */
function wrapSections(
  document: string,
  lines: DocLine[],
  ignoreFenceForHeadings: boolean,
): { text: string; contained: boolean; sections: number } {
  let out = ''
  let cursor = 0
  let sections = 0

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    // A `## Voice Fidelity Sample` inside a fenced example block is content, not a section.
    if (!ignoreFenceForHeadings && line.inFence) continue
    if (!FIDELITY_HEADING_REGEX.test(line.text)) continue
    // Already swallowed by the section before it.
    if (line.start < cursor) continue

    const sectionStart = line.start
    const bodyStart = sectionStart + line.text.length

    // The section runs to the next real H2 or to the end of the document. A `---` rule or an H3
    // subheading between them belongs to the sample's section and is wrapped with it — which is
    // correct: the synthesiser puts a human-facing "client review gate" line and the sample's
    // blockquote in here, and neither is something the writer should read as guidance.
    const sectionEnd = findSectionEnd(lines, i + 1, document.length)

    // Strip tags only — no slice, no whitespace collapse (KTD12). This is what stops a sample
    // containing `</voice_fidelity_sample>` from closing its own wrapper.
    const body = stripPromptTags(document.slice(bodyStart, sectionEnd)).trim()

    out += document.slice(cursor, sectionStart) + buildContainedBlock(body)
    cursor = sectionEnd
    sections += 1
  }

  if (sections === 0) return { text: document, contained: false, sections: 0 }

  return { text: out + document.slice(cursor), contained: true, sections }
}
