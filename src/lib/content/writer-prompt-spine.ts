/**
 * ENG-549 — the ONE prompt spine both text writers are built from.
 *
 * ─── WHY THIS EXISTS ───
 *
 * `pipeline.ts` had two text-writer branches assembling their own user prompt from the same
 * ingredients, and they had already drifted:
 *
 *   `intent && isTextFormat`      lens ✓  red lines ✓ FRAMED   length ✓
 *   `textPrompt && isTextFormat`  lens ✓  red lines ✓ raw      length ✗   ← 17 live articles
 *
 * Nobody removed the length line from the second branch; it was never there, and nothing compared
 * the two. ENG-548 is the same defect one path over. **Two paths that must be kept in sync is the
 * root cause of the whole class**, and no amount of care fixes it — the drift is silent, and both
 * times it took an unrelated investigation to notice.
 *
 * A branch cannot forget a section it does not write.
 *
 * ─── WHY THE TWO BRANCHES ARE NOT DELETED DOWN TO ONE ───
 *
 * The obvious reading of "merge the two writer paths" is to keep the free-form branch and delete
 * the other. **That is not available, and the reason is the output contract, not effort.**
 *
 * The format-spec branch serves Blog Post Long/Short, LinkedIn Post, Newsletter and Tweet Thread N,
 * and each has its own system prompt defining its own JSON:
 *
 *   free-form      { content: { title, body } }
 *   LinkedIn Post  { generation_meta, content: { hook, body, … }, quality_checks }
 *
 * Routing those through the free-form writer would flatten a structured output that downstream
 * consumers read. That is a breaking change to four formats wearing a refactor's clothes.
 *
 * So the SPINE is one thing and the two genuinely-different pieces stay parameters: the format
 * section (an operator's words vs a spec's JSON) and the closing instruction. The system prompt and
 * token budget stay at the call site, where the format contract lives.
 *
 * ─── WHAT THIS GUARANTEES ───
 *
 * Every caller gets the source article, the verified evidence, the angle, the storyboard, the brand
 * lens, the confirmed constraint block and the client's guideline — in one order, from one place.
 * `constraint-receipt.ts` then records that they arrived.
 *
 * The FRAMED red lines and the length line are CALLER-SUPPLIED, and that is not an oversight: both
 * say things that are true of an article and false of a 280-character tweet. See their fields.
 */
import type { ResolvedWriterConstraints } from '@/lib/lens/writer-constraints'
import { buildLensPromptBlock } from '@/lib/lens/writer-constraints'

export interface WriterPromptSpineInput {
  /** The topic-protection preamble, already assembled by the caller. */
  readonly protectedTopicPrompt: string
  readonly articleTitle: string
  readonly articleContent: string
  /** Verified source excerpts block, or '' — already wrapped by the caller. */
  readonly verifiedEvidence: string
  /** Selected-angle block, or ''. */
  readonly angleContext: string
  /** The storyboard block, or ''. Headings differ per caller, so it arrives rendered. */
  readonly storyboardBlock: string
  readonly lensMarkdown: string
  readonly writerConstraints: ResolvedWriterConstraints
  /** The rendered editorial guideline, or null. */
  readonly brandContext: string | null | undefined
  /** From `buildLengthLine`. Empty string when the client confirmed no length, or when the format
   *  has its own hard limit and a word band would contradict it. */
  readonly lengthLine: string
  /**
   * The FRAMED red-lines block, rendered by the caller — or '' to omit it.
   *
   * ⚠ Deliberately a parameter rather than something this module renders for everyone.
   *
   * The block says the rules "are not optional under a tight word count" and that if honouring them
   * and the target length conflict, "let the piece run long". That is correct for an article and
   * DANGEROUS for a format with a hard platform ceiling: this spine also serves `Tweet Thread N`
   * (280 characters, "no exceptions") and `LinkedIn Post` (150 words, "strict"), and nothing
   * downstream clamps either — an overrun reaches the publish call.
   *
   * So the caller decides, because only the caller knows the format.
   */
  readonly framedRedLines: string
  /**
   * The format half — "## REQUESTED FORMAT\n<operator's words>" or
   * "## FORMAT SPECIFICATION\nFormat: …\n<spec json>". Already rendered, because the two are
   * genuinely different documents and pretending otherwise is how a spec gets described as a
   * request.
   */
  readonly formatSection: string
  /** Anything that must sit between the format section and the closing instruction. */
  readonly extraDirectives?: string
  /** The final "now write it" sentence, which names the format contract the system prompt defines. */
  readonly closingInstruction: string
}

/**
 * Assemble the writer's user prompt.
 *
 * ─── ORDER ───
 *
 * The guideline in full beside the lens, then the format, then the caller's framed rules — the
 * order the free-form branch already used, and the one ENG-438's measurement was taken against.
 */
export function buildWriterPromptSpine(input: WriterPromptSpineInput): string {
  const {
    protectedTopicPrompt,
    articleTitle,
    articleContent,
    verifiedEvidence,
    angleContext,
    storyboardBlock,
    lensMarkdown,
    writerConstraints,
    brandContext,
    lengthLine,
    framedRedLines,
    formatSection,
    extraDirectives = '',
    closingInstruction,
  } = input

  // ─── Optional parts are interpolated on their own line, EXACTLY as the free-form branch did ───
  //
  // Not "tidied" to drop the blank line an empty part leaves behind. That would be objectively
  // neater and it would also be a byte change to the prompt every chat user's writer receives, on
  // a path that was already correct. The invariant this refactor has to hold is "the free-form
  // prompt is unchanged"; a cosmetic improvement smuggled inside a refactor is how a live path
  // moves without anyone deciding it should.
  //
  // Tidying them is a separate, deliberate change if anyone wants it.
  return `
${protectedTopicPrompt}

---

## SOURCE ARTICLE
**Title:** ${articleTitle}

${articleContent}

---
${verifiedEvidence}${angleContext}
${storyboardBlock}
## CREATOR LENS
${buildLensPromptBlock(lensMarkdown, writerConstraints)}
${brandContext ? `\n${brandContext}\n` : ''}
---

${formatSection}
${lengthLine}
${extraDirectives}
${framedRedLines}
---

${closingInstruction}
`.trim()
}
