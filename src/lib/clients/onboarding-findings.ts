import type { BoardRowId } from './onboarding-board'

/**
 * ENG-477 U3 (R5, R6; KD4, KD5) — what the machine noticed, said out loud.
 *
 * ─── The rule this file exists to enforce ───
 *
 * **Every finding is a fact already stored.** Not a fact we could compute for the occasion — one
 * that some step already wrote to a table that owns it, which this reads back. If a step has
 * nothing specific to say, it says nothing (R6) and the column is shorter.
 *
 * That constraint is the whole unit. A live "here's what we're learning" panel is a standing
 * invitation to invent things to fill it, and this panel is shown to a CLIENT over a screen-share,
 * at the moment they are deciding whether the product works. Invented progress there is not a nice
 * touch; it is a lie told to a customer. So each finding below names its read — the table, the
 * column — and anything that cannot name one is not shipped.
 *
 * ─── What it is worth, stated honestly ───
 *
 * Measured on prod 2026-09-01: the build these findings decorate takes **1.9–2.8 minutes**, not the
 * 5–10 everyone assumed from `BOARD_WORKING_TIMEOUT_MS` (which is a death sentence for a stuck row,
 * not a duration). So this buys **no time at all**. It exists because a client is watching (KD1),
 * and it should be argued for on that basis or dropped. The findings arrive over about 150 seconds,
 * which is what the arrival choreography should suit.
 *
 * ─── Derived, never stored ───
 *
 * Like the board and the chapters above it, this is a pure function of state the page already
 * loads. No findings table, no extra round trip, and no way for it to drift from the rows it sits
 * beside.
 */

export interface OnboardingFinding {
  /** Stable across polls so a re-render does not re-animate the whole column. */
  id: string
  /** Which step produced it — shown as the finding's attribution. */
  source: BoardRowId
  /** One sentence, past tense, specific. Never more confident than the number behind it. */
  text: string
}

export interface FindingsInput {
  /** Completed brand-kit reads. `item_count` and `source_ref` are real columns on this table. */
  ingestRuns?: Array<{
    source_type: string | null
    status: string | null
    source_ref: string | null
    item_count: number | null
  }>
  /** `client_workspaces.sample_inputs` — a jsonb array of the pasted writing samples. */
  sampleCount?: number
  /** The parsed interview question set the page already reads for `InterviewQuestionsCard`. */
  questionSections?: Array<{ section: string; questions: string[] }>
}

/**
 * Findings, oldest first — they are appended to as the build proceeds, so the newest is last.
 *
 * Note what is NOT here. `master_lens` and `rulebook` produce no finding: their outputs are
 * documents, and the only honest one-line summaries of them ("a voice guide exists") duplicate what
 * the row state already says. R6 says the absence stands rather than being filled.
 */
export function deriveFindings(input: FindingsInput): OnboardingFinding[] {
  const findings: OnboardingFinding[] = []

  /**
   * ─── The brand reads ───
   *
   * `item_count` on `brand_kit_ingest_runs`. `partial` counts alongside `completed`: it is
   * terminal-and-successful (the board reads it that way too), and a partial read of 30 posts still
   * read 30 posts.
   *
   * ONE finding per source. The page hands over EVERY run for the workspace — the query has no
   * limit and no dedupe, because retries are real: a website read that failed and was started again
   * from the board leaves two rows, and both can be terminal-ok. Iterated straight, that printed
   * the same sentence twice on a screen the client is watching, under two identical `id`s (same
   * source, same ref, same count), so React saw duplicate keys as well.
   *
   * The runs arrive `created_at` ascending, so the LAST terminal-ok run for a source is its current
   * state — which is the only one that is true now. Keyed by source rather than by row so the id
   * cannot collide no matter how many attempts a source took.
   */
  const latestBySource = new Map<BoardRowId, { count: number; where: string | null }>()
  for (const run of input.ingestRuns ?? []) {
    const count = run.item_count ?? 0
    const terminalOk = run.status === 'completed' || run.status === 'partial'
    if (!terminalOk || count <= 0) continue

    const source: BoardRowId = run.source_type === 'instagram' ? 'instagram' : 'website'
    latestBySource.set(source, { count, where: describeSource(run.source_ref) })
  }

  for (const [source, { count, where }] of latestBySource) {
    const noun = source === 'instagram' ? plural(count, 'post') : plural(count, 'page')

    findings.push({
      id: `${source}:${count}`,
      source,
      // `noun` already carries the count — `plural()` returns "30 posts", not "posts".
      text: where ? `Read ${noun} from ${where}.` : `Read ${noun}.`,
    })
  }

  // ─── Their own writing ───
  //
  // The count of samples the operator pasted. A real number, from the column the intake writes.
  const samples = input.sampleCount ?? 0
  if (samples > 0) {
    findings.push({
      id: `sample_lens:${samples}`,
      source: 'sample_lens',
      text: `Studied ${plural(samples, 'piece')} of their own writing.`,
    })
  }

  // ─── The interview questions ───
  //
  // Counted off the generated set the page already parses. Two numbers, both real: how many
  // questions, across how many sections.
  const sections = input.questionSections ?? []
  const questionCount = sections.reduce((n, s) => n + s.questions.length, 0)
  if (questionCount > 0) {
    findings.push({
      id: `interview_questions:${questionCount}`,
      source: 'interview_questions',
      text: `Prepared ${plural(questionCount, 'question')} for the call, across ${plural(
        sections.length,
        'section',
      )}.`,
    })
  }

  return findings
}

/** `3 posts` / `1 post`. Small, but "1 posts" on a client's screen is the whole impression. */
function plural(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`
}

/**
 * A source reference, as something a person would say aloud.
 *
 * Hosts only — never the full URL. The reference can be a deep link (one real run points at a
 * LinkedIn profile), and reading a path-and-query string onto a sales call is noise.
 * An unparseable value yields null, and the finding drops the clause rather than printing junk.
 */
function describeSource(ref: string | null): string | null {
  if (!ref) return null
  try {
    return new URL(ref).hostname.replace(/^www\./, '')
  } catch {
    const cleaned = ref.trim().replace(/^@/, '')
    return cleaned ? cleaned : null
  }
}
