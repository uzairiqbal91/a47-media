import { callOpenRouter } from '@/lib/ai'
import { validateMasterLensStructure } from './master-lens-validator'

/**
 * ENG-477 — the voice guide checks itself for contradictions before anyone sees it.
 *
 * ─── Why this exists ───
 *
 * Andre, from the Torchlight AI run-through: *"The master house lens that is being produced should
 * itself be cleared of any sort of contradiction. As part of it being generated, an alignment check
 * should be done to make sure that it is all coherent, so that's the first version that the user
 * will see."*
 *
 * This is the half that makes "no review unless you ask for one" safe rather than merely quieter.
 * The advisory lens review used to fire automatically on every generation, which put a task in
 * front of an operator who had not read the document yet — but the reasoning behind it was sound: a
 * contradiction in a voice guide sends the writer wrong on every article until someone notices.
 * Removing the automatic review without this would have traded a bad interaction for a real risk.
 *
 * So the check moves to where it belongs. A generated document is checked by the thing that
 * generated it; a REVIEW is what a human asks for after they have edited.
 *
 * ─── Three properties, and the second is the important one ───
 *
 * 1. **Bounded.** One call, short timeout, no retries. Generation itself is measured at 34–57s
 *    against a 300s route budget, so there is room — but this must never be the reason a generation
 *    dies, so its budget is small and separate.
 *
 * 2. **FAIL-OPEN, and structurally verified.** If the pass errors, times out, or returns something
 *    that no longer satisfies the master-lens skeleton, the ORIGINAL is returned unchanged. Losing
 *    a completed voice guide to a nice-to-have check would be a far worse outcome than shipping one
 *    with a contradiction in it — the operator can fix a contradiction, they cannot recover a
 *    generation that was thrown away. This is why the repaired text is re-validated here rather than
 *    trusted: a model asked to edit a structured document can quietly drop a required heading, and
 *    that would turn a successful generation into a `validation_error` the operator reads as the
 *    generator failing.
 *
 * 3. **Repair, never rewrite.** The prompt is explicit that it may only resolve conflicts between
 *    statements already present. A pass with licence to improve the prose would rewrite the client's
 *    voice on the way through, which is the one thing this document exists to preserve.
 */

/** Small budget of its own. Generation is the expensive call; this is a check, not a second draft. */
const COHERENCE_TIMEOUT_MS = 60_000
/**
 * ONE attempt, no retry — this budget shares a 300s route with a 200s generation and must stay
 * bounded. Named for what the number MEANS to `callOpenRouter`, because reading `maxRetries: 1` as
 * "one retry" is exactly the mistake that made `0` look correct.
 */
const COHERENCE_ATTEMPTS = 1
const COHERENCE_MAX_TOKENS = 12288
/** Low, because the job is adjudication, not writing. */
const COHERENCE_TEMPERATURE = 0.1

const COHERENCE_PROMPT = `You are checking a publication's voice guide for internal contradictions before anyone reads it.

A contradiction is where two statements in the document cannot both be followed. For example: one section says never to ask questions in the body, another says to open with a question. Or a stated word count that conflicts with a stated structure.

Your job:
1. Find statements that genuinely conflict with each other.
2. Resolve each one, keeping whichever statement is better supported by the rest of the document.
3. Return the WHOLE document, with those conflicts resolved.

Hard rules:
- Change ONLY what is needed to resolve a genuine conflict. This is a repair pass, not an edit pass.
- Do NOT improve the writing, reword for style, or add anything.
- Do NOT remove, rename or reorder any heading. The document's structure is consumed by other software and must come back identical.
- If you find no contradictions, return the document completely unchanged.
- Return the document only. No preamble, no explanation, no code fences.`

export interface CoherenceOutcome {
  /** The document to use — repaired if the pass succeeded, the original otherwise. */
  markdown: string
  /** What happened, for the caller's log. Never surfaced to an operator as an error. */
  status: 'repaired' | 'unchanged' | 'skipped_failed' | 'skipped_invalid'
}

/**
 * Resolve contradictions in a freshly generated master lens.
 *
 * Never throws. Never returns something that fails `validateMasterLensStructure` when the input
 * passed it.
 */
export async function resolveMasterLensContradictions(
  originalMd: string,
): Promise<CoherenceOutcome> {
  let repaired: string
  try {
    repaired = await callOpenRouter(COHERENCE_PROMPT, originalMd, {
      maxTokens: COHERENCE_MAX_TOKENS,
      temperature: COHERENCE_TEMPERATURE,
      timeout: COHERENCE_TIMEOUT_MS,
      // ONE attempt. `maxRetries` counts ATTEMPTS, not retries — `callOpenRouterBaseDetailed`
      // loops `for (attempt = 0; attempt < maxRetries)`. This said `0`, which is not "no retries":
      // the loop never ran, no request was ever sent, and the function threw
      // "Failed API after 0 attempts" every single time. The catch below turned that into
      // `skipped_failed` without a word, so the coherence pass shipped inert — it has never
      // repaired a contradiction. Same convention as every other caller here; see the note at
      // `src/lib/content/slop/enforce-constraints.ts`.
      maxRetries: COHERENCE_ATTEMPTS,
      tag: 'judge.master-lens-coherence',
    })
  } catch {
    // The provider failed or the budget lapsed. The lens is fine; it just was not checked.
    return { markdown: originalMd, status: 'skipped_failed' }
  }

  const trimmed = (repaired ?? '').trim()
  if (!trimmed) return { markdown: originalMd, status: 'skipped_failed' }

  // The guard that makes this safe to run on a completed generation: a repair that broke the
  // skeleton is discarded outright. A model asked to edit a structured document can drop a heading
  // without noticing, and that would convert a successful generation into a `validation_error`
  // the operator would read as "the generator failed".
  if (!validateMasterLensStructure(trimmed).valid) {
    return { markdown: originalMd, status: 'skipped_invalid' }
  }

  // Nothing to resolve: return the ORIGINAL, byte for byte, rather than the model's echo of it.
  // The echo is only ever trimmed-equal, and shipping it would make every generation that had no
  // contradictions still differ from what the generator produced — an incidental whitespace edit to
  // a stored document, attributable to a pass that found nothing.
  if (trimmed === originalMd.trim()) {
    return { markdown: originalMd, status: 'unchanged' }
  }

  return { markdown: trimmed, status: 'repaired' }
}
