/**
 * The job registry and the results-file shape, in a module with NO top-level side effects.
 *
 * ⚠ WHY THIS IS NOT IN `run.ts`. It was, and `judge.ts`, `review-pack.ts` and `report.ts` all
 * imported `JOBS` from there — which executed `run.ts`'s `main()` as a side effect of the import.
 * That `main()` re-read the same `--job=` argument off `process.argv` and started a full bake-off
 * run of the job the caller was about to READ, overwriting its results file underneath it. Judging
 * `enhance-video-prompt` and `caption-fit` destroyed 340 and 204 finished records that way, with
 * nothing in the output to say so: the judge printed its normal progress while a second process
 * rebuilt the file.
 *
 * A guard on `import.meta.url` would have fixed the symptom. Having nothing to guard is better:
 * every consumer imports from here, and `run.ts` is an entry point that nothing imports.
 */
import type { BakeoffItem, CallRecord, ReasoningOption } from './lib'
import { chatStepJob } from './jobs/chat-step'
import { judgeClaimCheckJob, judgeRedLineJob, judgeRelevanceJob, judgeSourceVerifyJob } from './jobs/judges'
import { captionFitJob, classifyTopicsJob, enhanceVideoPromptJob, needsSearchJob } from './jobs/utility'
import { writerArticleJob } from './jobs/writer-article'
import type { BakeoffJob } from './lib'

export const JOBS: Record<string, BakeoffJob> = Object.fromEntries(
  [
    chatStepJob,
    writerArticleJob,
    judgeRedLineJob,
    judgeClaimCheckJob,
    judgeRelevanceJob,
    judgeSourceVerifyJob,
    captionFitJob,
    classifyTopicsJob,
    needsSearchJob,
    enhanceVideoPromptJob,
  ].map((j) => [j.name, j]),
)

export interface ResultsFile {
  job: string
  description: string
  baseline: string
  startedAt: string
  finishedAt: string | null
  models: string[]
  reasoning: ReasoningOption | null
  items: BakeoffItem[]
  records: CallRecord[]
  spendUsd: number
  stoppedBy: string | null
}
