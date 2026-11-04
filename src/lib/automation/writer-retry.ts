/**
 * ENG-848 (A3) — one in-step retry for a writer call whose ANSWER was unusable.
 *
 * Before this, an angles / storyboard / carousel-copy reply that failed to parse, or a storyboard
 * that wrote its own Sources block, threw out of the pipeline. The chat model then re-called the
 * WHOLE pipeline, so angles and storyboard ran again from scratch: +150–250 s on 9% of storyboards
 * (19 of 206 in the 7 days to 26 Sept 2026 were refused for a Sources block).
 *
 * What this changes, and what it does not:
 *   - The same call is asked ONCE more, with the refusal stated, inside the same step. Nothing is
 *     persisted by either attempt; the caller writes its artifact only after this returns.
 *   - Every gate still runs on the retried answer exactly as on the first. A Sources block is never
 *     stripped, ignored or approved — a second one fails the step with the original error, exactly
 *     as a first one did before.
 *   - The retry prompt adds no source: it points back at the sources already in the prompt, which
 *     are the run's one stored source set. No search, no second source selection.
 *   - A transport failure (timeout, 5xx) is NOT an unusable answer and is not retried here — the
 *     OpenRouter client already owns that retry.
 *
 * Countable: the retried call carries the tag `<tag>.retry-<reason>` in `ai_call_usage`, and both
 * outcomes log one `[writer-retry]` line.
 *
 * ENG-858 — the final writer (articles, text formats, audio and video scripts) and the carousel copy
 * writer use this for their own Sources block too, and record the outcome in
 * `runs.metadata.writer_diagnostics.sourcesRetry`.
 */

export type WriterRetryReason = 'invalid_json' | 'unverified_sources_block' | 'slide_count' | 'invented_quote'

/** What the retried call is told. Appended to the SAME user prompt; the system prompt is unchanged. */
export const WRITER_RETRY_FEEDBACK: Record<WriterRetryReason, string> = {
  invalid_json: `YOUR PREVIOUS REPLY COULD NOT BE USED: it was not valid JSON in the requested shape.
Answer the same request again. Return ONLY the one JSON object requested above — no prose before or
after it, no markdown fences — complete and closed.`,
  unverified_sources_block: `YOUR PREVIOUS DRAFT WAS DISCARDED: it contained its own "Sources" list or label, which is never
yours to write. Answer the same request again with NO "Sources", "References", "Citations",
"Further reading" or "Bibliography" list, heading or label in ANY field. Use only the facts in the
article and the sources already listed above — the verified source list is appended for you from
those same sources after you answer.`,
  // ENG-974 — own copy only: the operator's copy lays out its slides, and the deck is one per slide.
  slide_count: `YOUR PREVIOUS REPLY HAD THE WRONG NUMBER OF SLIDES. Answer the same request again with EXACTLY the
number of slides the rules above state: one slide for each slide of the operator's copy, in its
order. Never merge two of their slides into one, split one across two, or drop one.`,
  // ENG-1820 — a span in quotation marks that the article does not contain word for word.
  invented_quote: `YOUR PREVIOUS REPLY PUT WORDS IN QUOTATION MARKS THAT THE ARTICLE DOES NOT CONTAIN WORD FOR WORD.
Answer the same request again. Quotation marks mean "these are their exact words": use them ONLY
around words the article itself puts in quotation marks, or the storyboard quotes from a source,
copied exactly (you may end a quote early, never change, add or drop a word inside it), and name who
said it. A video's summary is never quotable. Anything else is written as plain reported speech with
no quotation marks.`,
}

/** The `ai_call_usage.tag` for a retried call, so retries can be counted apart from first calls. */
export function writerRetryTag(tag: string, reason: WriterRetryReason): string {
  return `${tag}.retry-${reason === 'invalid_json' ? 'json' : reason === 'slide_count' ? 'slides' : reason === 'invented_quote' ? 'quote' : 'sources'}`
}

/** The user prompt for a retried call: the original prompt, then the refusal, stated once. */
export function withWriterRetryFeedback(userPrompt: string, reason: WriterRetryReason): string {
  return `${userPrompt}\n\n---\n\n${WRITER_RETRY_FEEDBACK[reason]}`
}

export type WriterAttemptResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: WriterRetryReason; error: Error }

/**
 * Run `attempt` once; if its answer was refused for a {@link WriterRetryReason}, run it exactly one
 * more time with that reason, and throw the second refusal's error if it is refused again.
 *
 * `attempt` must be free of persistent side effects — it calls the model and checks the answer; the
 * caller persists only what this returns. A throw from `attempt` propagates untouched (not retried).
 */
export async function withOneWriterRetry<T>(params: {
  step: string
  runId: string
  attempt: (retry: WriterRetryReason | null) => Promise<WriterAttemptResult<T>>
}): Promise<T> {
  const first = await params.attempt(null)
  if (first.ok) return first.value

  console.warn(
    `[writer-retry] step=${params.step} run=${params.runId} reason=${first.reason} — retrying once in-step`,
  )
  const second = await params.attempt(first.reason)
  if (second.ok) {
    console.log(
      `[writer-retry] step=${params.step} run=${params.runId} reason=${first.reason} outcome=recovered`,
    )
    return second.value
  }
  console.warn(
    `[writer-retry] step=${params.step} run=${params.runId} reason=${first.reason} outcome=failed_again second_reason=${second.reason}`,
  )
  throw second.error
}
