import { callOpenRouter, parseAIResponse, wrapUserContent } from '@/lib/ai'

/**
 * ENG-477 — the editorial guideline and the voice guide must agree with each other.
 *
 * Andre, on the seven-screen flow: *"whatever is being inputted over here in the editorial
 * guideline would be checked against the master house lens itself for any form of contradiction.
 * If there's a contradiction, there would be some form of review box that tells the user what the
 * contradictions are and what needs to change. Whether it's in the editorial guideline or on the
 * house lens itself, the point is that the editorial guidelines and house lenses need to be
 * coherent with each other."*
 *
 * ─── Why this is worth a model call ───
 *
 * These two documents both reach the writer, and the writer cannot arbitrate between them. If the
 * voice guide says "never open with a question" and the guideline says "open with the reader's
 * question", every article is wrong in a way nobody can point at — the rule that lost is invisible.
 * Catching that at save time is the only cheap moment; afterwards it shows up as output that reads
 * subtly off, which is the hardest kind of defect to trace back.
 *
 * ─── It BLOCKS, on Andre's instruction ───
 *
 * He chose "block the save until it's resolved" over a warning. So a `contradicts` verdict is a
 * refusal, not advice, and the caller must not offer a save-anyway.
 *
 * That makes the failure modes load-bearing in the opposite direction from most checks here: a
 * check that cannot run must NOT block, or a provider outage would make the editorial guideline
 * unsaveable and strand every onboarding behind it. `unavailable` is therefore a distinct verdict
 * from `clean`, and the caller lets the save through while saying the check did not run.
 *
 * ─── It never proposes wording ───
 *
 * It names the conflict and which document each side is in. Rewriting is the operator's, because a
 * model that resolves a conflict between two brand documents by editing one of them is choosing
 * which of the client's own rules survives, and that is not its decision to make.
 */

const MODEL = 'anthropic/claude-sonnet-4.5'
const TEMPERATURE = 0.1
const MAX_TOKENS = 2000
const TIMEOUT_MS = 60_000
/** Both documents are bounded; this is a backstop, not the real gate. */
const MAX_DOC_CHARS = 60_000

export interface GuidelineContradiction {
  /** What the voice guide says. Quoted or closely paraphrased from it. */
  voiceGuideSays: string
  /** What the editorial guideline says, in conflict with the above. */
  guidelineSays: string
  /** Why they cannot both be followed — one sentence, in plain language. */
  why: string
}

export type CoherenceVerdict =
  /** Nothing conflicts. The save proceeds. */
  | { status: 'clean' }
  /** These conflict. The save is REFUSED and these are shown. */
  | { status: 'contradicts'; contradictions: GuidelineContradiction[] }
  /** The check could not run. The save proceeds, and the screen says it was not checked. */
  | { status: 'unavailable' }

const PROMPT = `You are checking two brand documents against each other for contradictions.

The VOICE GUIDE describes how a publication writes. The EDITORIAL GUIDELINE describes what its writer must and must not do. Both are given to the same writer, and the writer cannot decide between them — so anywhere they disagree, the writer is guaranteed to get something wrong.

Find only GENUINE contradictions: places where following one instruction means breaking the other.

Examples of a real contradiction:
- the voice guide says never to ask questions in the body; the guideline says to open with a question
- the voice guide describes long, layered sentences; the guideline caps sentences at 12 words
- the voice guide says first person is never used; the guideline asks for a personal anecdote

NOT contradictions:
- one document being more specific than the other
- one mentioning something the other does not
- differences of emphasis, tone or wording

For each real contradiction, quote or closely paraphrase what EACH document says, and explain in one plain sentence why they cannot both be followed. Do not suggest replacement wording — which rule survives is the operator's decision, not yours.

Return ONLY valid JSON:
{"contradictions":[{"voiceGuideSays":"...","guidelineSays":"...","why":"..."}]}

An empty array means they are coherent. Return an empty array whenever the documents agree — including when they say the same thing in the same words.

NEVER return an entry in order to explain that something is NOT a contradiction. Every entry in the array is read by an operator as a conflict that BLOCKS them from saving, so an entry whose explanation is "these agree" stops a client's onboarding over nothing. If you have nothing to report, report nothing.`

export async function checkGuidelineAgainstLens(input: {
  voiceGuideMarkdown: string
  guidelineText: string
}): Promise<CoherenceVerdict> {
  const voice = input.voiceGuideMarkdown?.trim()
  const guideline = input.guidelineText?.trim()

  // Nothing to compare. Not a pass and not a failure — there is no second document yet, and
  // refusing a save because one side is empty would block the very first save of the guideline.
  if (!voice || !guideline) return { status: 'clean' }

  let raw: string
  try {
    raw = await callOpenRouter(
      PROMPT,
      [
        wrapUserContent('master_lens', voice, MAX_DOC_CHARS),
        wrapUserContent('current_payload', guideline, MAX_DOC_CHARS),
      ].join('\n\n'),
      {
        model: MODEL,
        temperature: TEMPERATURE,
        maxTokens: MAX_TOKENS,
        timeout: TIMEOUT_MS,
        /**
         * ENG-477 — ONE retry, and JSON asked for explicitly.
         *
         * Observed on the end-to-end run (2026-09-02): a real onboarding saved its rules with
         * "We could not run the check just now, so these rules were saved unchecked." The check
         * fails open by design, so nothing broke — which is exactly why a check that quietly stops
         * working is worth guarding twice.
         *
         * `responseFormat` was missing, alone among this codebase's JSON calls (the competitor
         * sweep, the company-facts sweep and the lens review all pass it). Without it the model is
         * free to wrap its object in prose, and `parseAIResponse` then answers null — which lands
         * in the same `unavailable` as a provider outage.
         *
         * `maxRetries` was 0, so a single transient blip disabled the check for that save. One
         * retry, because this is an advisory gate an operator is waiting on: two would push a bad
         * minute past the 60s timeout twice over.
         */
        maxRetries: 1,
        responseFormat: { type: 'json_object' },
        tag: 'judge.lens-coherence',
      },
    )
  } catch (err) {
    // A provider outage must not make the guideline unsaveable. See the docblock: this check blocks
    // on a VERDICT, never on its own inability to reach one.
    //
    // The REASON is logged; the verdict and the documents are not. Both failure paths used to be
    // the same silent `unavailable`, so a check that had stopped working entirely was
    // indistinguishable from one bad minute — and the screen says the same sentence either way.
    console.warn('[guideline-coherence] check could not run', {
      cause: 'provider',
      error: err instanceof Error ? err.message : String(err),
    })
    return { status: 'unavailable' }
  }

  const parsed = parseAIResponse<{ contradictions?: unknown }>(raw)
  if (!parsed || !Array.isArray(parsed.contradictions)) {
    console.warn('[guideline-coherence] check could not run', { cause: 'unparsable_response' })
    return { status: 'unavailable' }
  }

  const contradictions = parsed.contradictions.flatMap((entry) => {
    const row = entry as Partial<GuidelineContradiction>
    if (
      typeof row?.voiceGuideSays !== 'string'
      || typeof row?.guidelineSays !== 'string'
      || typeof row?.why !== 'string'
    ) {
      return []
    }
    const voiceGuideSays = row.voiceGuideSays.trim()
    const guidelineSays = row.guidelineSays.trim()
    const why = row.why.trim()
    // A contradiction missing either side cannot be acted on: the operator would be told something
    // conflicts without being told with what.
    if (!voiceGuideSays || !guidelineSays || !why) return []
    return [{ voiceGuideSays, guidelineSays, why }]
  })

  return contradictions.length > 0 ? { status: 'contradicts', contradictions } : { status: 'clean' }
}
