import type { BoardRow, BoardRowId, OnboardingBoard } from './onboarding-board'

/**
 * ENG-477 U1 (R1, R2, R23; KD13) — which chapter of onboarding a workspace is in.
 *
 * ─── Derived, never stored ───
 *
 * Same reasoning as `onboarding-board.ts`, one level up: every answer here already exists in a
 * table that owns it, so a `current_step` column would be a second copy of all of it, free to
 * disagree with the thing it describes. This is a pure function of state the page already loads —
 * it costs no extra round trip and cannot drift from the board it sits above.
 *
 * ─── It returns a SET, not an index (KD13) ───
 *
 * The single most important thing in this file. `deriveChapters` returns every chapter with its own
 * state, and **two of them can be `active` at once**.
 *
 * `transcriptRow` in `onboarding-board.ts` depends on the stored interview row and *nothing else* —
 * its own description says "Nothing else waits on you." It has no dependency on the website read,
 * the Instagram read, `sample_lens` or `interview_questions`. So the moment the brief is submitted,
 * the transcript is pasteable, and the read continues beside it.
 *
 * Return a single index instead and the frame invents a dependency the data does not have: the
 * operator's transcript work would queue behind a build it never needed to wait for. Measured
 * 2026-09-01, that build takes 1.9–2.8 minutes, so the invented wait is small — but it is still
 * a wait we would have manufactured, and the same mistake on a slower step would be expensive.
 *
 * The unlabelled trap here is the *timeout*: `BOARD_WORKING_TIMEOUT_MS` is 10 minutes and says when
 * a row is declared dead, not how long the work takes. Do not reach for it to reason about pace.
 *
 * ─── Nothing here starts work ───
 *
 * Like the board, this only reports. AE2's free resume depends on it: an operator who closes the
 * tab mid-build and returns lands on the same chapters, and nothing re-fires.
 */

export const ONBOARDING_CHAPTERS = ['brief', 'read', 'interview', 'verdict', 'proof'] as const

export type OnboardingChapterId = (typeof ONBOARDING_CHAPTERS)[number]

/**
 * Three states, and `active` is deliberately not exclusive.
 *
 *   done     nothing left to do here
 *   active   reachable now — the operator may work in it, or a machine is working in it
 *   pending  its precondition genuinely has not been met yet
 *
 * There is no `blocked`. A chapter is either reachable or its inputs do not exist; anything else
 * would be a policy invented by the frame rather than a fact read from the data.
 */
export type ChapterState = 'done' | 'active' | 'pending'

export interface ChapterView {
  id: OnboardingChapterId
  /** Client-readable, because a client is watching this rail over a screen-share (KD1). */
  label: string
  state: ChapterState
}

const CHAPTER_LABELS: Record<OnboardingChapterId, string> = {
  brief: 'Brief',
  read: 'Read',
  interview: 'Interview',
  verdict: 'Verdict',
  proof: 'Proof',
}

/** The rows the READ chapter reports. The transcript is deliberately not among them (KD13). */
const READ_ROW_IDS: readonly BoardRowId[] = [
  'website',
  'instagram',
  'sample_lens',
  'interview_questions',
]

/** The rows the VERDICT chapter reports — what the operator signs off before go-live. */
const VERDICT_ROW_IDS: readonly BoardRowId[] = ['master_lens', 'rulebook']

export interface DeriveChaptersInput {
  /**
   * Whether the intake has been submitted. Keyed on `sample_inputs`, matching the page's existing
   * fork: a workspace with samples on file has been through the brief, whatever happened to the
   * generation afterwards.
   */
  intakeSubmitted: boolean
  /**
   * The board, or null when it could not be resolved. Null is NOT read as "nothing has started" —
   * see `unknown` in `onboarding-board.ts`. It leaves the machine chapters `active`, because the
   * honest answer to "is the read finished?" when we cannot check is "we do not know", and a
   * chapter we cannot rule out is one the operator should still be able to open.
   */
  board: OnboardingBoard | null
  /** `isWorkspaceUnlocked(workspace.onboarding_status)`. The single source for go-live. */
  live: boolean
  /**
   * Whether a first article exists for this workspace. Only the PROOF chapter reads it, and only to
   * choose between `active` and `done` — never to gate anything, because a workspace that is live
   * is live whether or not the draft landed (R14).
   */
  hasFirstArticle?: boolean
}

/**
 * Every chapter, each with its own state. Two may be `active`.
 */
export function deriveChapters(input: DeriveChaptersInput): ChapterView[] {
  const { intakeSubmitted, board, live, hasFirstArticle = false } = input

  return ONBOARDING_CHAPTERS.map((id) => ({
    id,
    label: CHAPTER_LABELS[id],
    state: chapterState(id, intakeSubmitted, board, live, hasFirstArticle),
  }))
}

function chapterState(
  id: OnboardingChapterId,
  intakeSubmitted: boolean,
  board: OnboardingBoard | null,
  live: boolean,
  hasFirstArticle: boolean,
): ChapterState {
  // Before the brief is in, there is genuinely nothing else to open: every later chapter reads
  // something the intake writes.
  if (!intakeSubmitted) return id === 'brief' ? 'active' : 'pending'

  switch (id) {
    case 'brief':
      return 'done'

    case 'read':
      return allSettled(board, READ_ROW_IDS) ? 'done' : 'active'

    // KD13 / R23 — reachable on `intakeSubmitted` ALONE. It does not consult the board, because
    // `transcriptRow` does not either. If a future edit makes this branch read a read-chapter row,
    // the concurrency is gone and the frame has re-imposed a dependency the data never had.
    case 'interview':
      return transcriptDone(board) ? 'done' : 'active'

    // Go-live is the one true signal here: a live workspace has been signed off, whatever the rows
    // say afterwards. Before that, the verdict is reachable once the things it signs off exist.
    case 'verdict':
      if (live) return 'done'
      return allSettled(board, VERDICT_ROW_IDS) ? 'active' : 'pending'

    // The O6 gate makes this exact: nothing can be generated for a workspace that is not live, so
    // the proof chapter cannot open before go-live, and opens immediately after it.
    case 'proof':
      if (!live) return 'pending'
      return hasFirstArticle ? 'done' : 'active'
  }
}

/**
 * Whether every named row has reached a terminal-and-successful state.
 *
 * `not_applicable` counts — a client with no website is finished with that row. `unknown` does NOT:
 * we cannot claim a step succeeded when we could not read it, and a chapter that closed on
 * `unknown` would hide a step the operator still has to deal with.
 *
 * A null board answers false: not knowing is not the same as being finished.
 */
function allSettled(board: OnboardingBoard | null, ids: readonly BoardRowId[]): boolean {
  if (!board) return false
  const relevant = board.rows.filter((r) => ids.includes(r.id))
  // A board missing the rows entirely is not a finished board. Guards against a future row-id
  // rename silently reporting every chapter complete.
  if (relevant.length !== ids.length) return false
  return relevant.every(isSettled)
}

function isSettled(row: BoardRow): boolean {
  return row.state === 'done' || row.state === 'not_applicable'
}

function transcriptDone(board: OnboardingBoard | null): boolean {
  const row = board?.rows.find((r) => r.id === 'transcript')
  return row ? isSettled(row) : false
}
