/**
 * ENG-276 — the quality gate's VOCABULARY, with no runtime dependencies at all.
 *
 * ── Why this is a separate file from `source-quality.ts` ──
 * Not taste: a build gate. `source-quality.ts` reaches `grounded-judge.ts`, which uses `node:crypto`,
 * and the Vercel Workflow bundler REFUSES a Node.js module inside a workflow function. Two of this
 * enum's consumers — `tool-output-contracts.ts` and `tool-operation-checkpoints.ts` — are compiled
 * into that bundle, so importing the enum from the judge-bearing module fails the build outright:
 *
 *     ERROR: [plugin: workflow-node-module-error] You are attempting to use "node:crypto"
 *
 * The same split `SourceClass` takes in `src/lib/content/sources.ts`, for the same reason and with
 * the same rule: the VALUES live somewhere pure, the code that DERIVES them lives with the judge.
 *
 * Nothing here may import anything. A single import into this file is one hop from re-breaking a
 * build in a module that never mentions the gate.
 */

/**
 * Why the gate removed a source. Closed enum.
 *
 * `undated` is not new behaviour — R9's undated drop has always existed inside the ranker. What is
 * new is that it is now RECORDED: before ENG-276 a source vanished between verify and the cut with
 * nothing in the persisted row to say it was ever returned, so "why does this article cite three
 * sources?" had no answer (KTD8).
 */
export const SOURCE_DROP_REASONS = ['off_topic', 'paid_placement', 'undated'] as const
export type SourceDropReason = (typeof SOURCE_DROP_REASONS)[number]

/**
 * One audited removal.
 *
 * PAGE TEXT NEVER ENTERS THIS RECORD — url, provider and reason only. It is persisted to
 * `news.research_recency`, a jsonb column that is read back and can reach a prompt; the matched
 * paid-placement phrase stays in the server log instead, where it explains a block to an engineer
 * without carrying attacker-influenced text across a persistence boundary.
 */
export type DroppedSourceRecord = Readonly<{
  url: string
  provider: 'tavily' | 'grok'
  reason: SourceDropReason
}>

/** The relevance verdicts, worst to best. A closed enum: no free text a page could populate. */
export const RELEVANCE_VERDICTS = ['off_topic', 'tangential', 'on_topic'] as const
export type RelevanceVerdict = (typeof RELEVANCE_VERDICTS)[number]

/**
 * The keep-and-mark outcome: the judgement did not complete, so the source is not judged at all.
 *
 * Deliberately NOT a member of {@link RELEVANCE_VERDICTS}. It is the ABSENCE of a verdict, and every
 * consumer must branch on it rather than order it against the enum — a `judge_failed` sorted as if
 * it were "worse than off_topic" would sink every source in a run where the judge was down.
 */
export const RELEVANCE_JUDGE_FAILED = 'judge_failed' as const

export type RelevanceOutcome =
  | { verdict: RelevanceVerdict; score: number }
  | { verdict: typeof RELEVANCE_JUDGE_FAILED; score: null }
