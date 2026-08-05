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
 * names, numbers or quotes (`docs/master-lens-sysprompt.md`, rules 6 and 7). That is an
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
 * a live attacker-chosen web page; this wraps a staff-reviewed document, and `assembleLens` output
 * feeds `runs.brand_context_cache`, so a per-call random suffix would make the assembled lens
 * non-deterministic across reads of the same version for no gain against this threat.
 */

import { stripPromptTags } from '@/lib/ai/prompt-safety'

/** The wrapper tag. Registered in `STRIPPED_TAG_NAMES` — see the module JSDoc for why both halves. */
export const FIDELITY_SAMPLE_TAG = 'voice_fidelity_sample'

/** The heading the synthesiser emits, and the only anchor this module matches on. */
export const FIDELITY_SAMPLE_HEADING = '## Voice Fidelity Sample'

/**
 * Matches the section heading on its own line.
 *
 * Anchored (`^…$` with `m`) so a mention of the phrase in running prose — the lens describing its
 * own structure, say — is not mistaken for the section itself. Case-insensitive and tolerant of
 * trailing spaces, because this matches MODEL OUTPUT: the synthesiser is told to emit this heading
 * and does, but "it has always emitted it" is a statement about 15 documents, not a guarantee.
 */
const FIDELITY_HEADING_REGEX = /^[ \t]{0,3}##[ \t]+Voice Fidelity Sample[ \t]*$/im

/** Matches the next H2, which is where the sample's section ends. */
const NEXT_H2_REGEX = /^[ \t]{0,3}##[ \t]+\S/m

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
  /** The document with the sample's section rewritten, or the input unchanged. */
  text: string
  /** Whether a Voice Fidelity Sample section was found and wrapped. */
  contained: boolean
}

/**
 * Rewrite the Voice Fidelity Sample section of a lens document so it reaches a model as a
 * delimited, labelled style demonstration (R13).
 *
 * ─── Why a missing section is a no-op and not a throw ───
 *
 * A document with no such heading is the ordinary case for sample and Q&A lenses, which are written
 * by different generators and have never carried this section. Throwing would take out every
 * personal workspace's brand voice to defend a section they do not have.
 *
 * The honest consequence is that a MASTER document whose heading the synthesiser one day words
 * differently would ship its sample raw again, silently. `contained` is returned rather than
 * discarded so `assembleLens` can say so in its logs, and the assembly test pins the exact heading
 * against the shape the synthesiser prompt specifies.
 */
export function containFidelitySample(document: string): ContainedDocument {
  const heading = FIDELITY_HEADING_REGEX.exec(document)
  if (!heading) return { text: document, contained: false }

  const sectionStart = heading.index
  const bodyStart = sectionStart + heading[0].length

  // The section runs to the next H2 or to the end of the document. A `---` rule or an H3 subheading
  // between them belongs to the sample's section and is wrapped with it — which is correct: the
  // synthesiser puts a human-facing "client review gate" line and the sample's blockquote in here,
  // and neither is something the writer should read as guidance.
  const rest = document.slice(bodyStart)
  const nextH2 = NEXT_H2_REGEX.exec(rest)
  const sectionEnd = nextH2 ? bodyStart + nextH2.index : document.length

  // Strip tags only — no slice, no whitespace collapse (KTD12). This is what stops a sample
  // containing `</voice_fidelity_sample>` from closing its own wrapper.
  const body = stripPromptTags(document.slice(bodyStart, sectionEnd)).trim()

  return {
    text: document.slice(0, sectionStart) + buildContainedBlock(body) + document.slice(sectionEnd),
    contained: true,
  }
}
