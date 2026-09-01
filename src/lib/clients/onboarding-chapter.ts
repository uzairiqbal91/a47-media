import type { BoardRow, BoardRowId, OnboardingBoard } from './onboarding-board'

/**
 * ENG-477 — which screen of onboarding a workspace is on, and whether it may move forward.
 *
 * ─── Seven screens, strictly in order ───
 *
 * Rewritten from Andre's own walk-through of the flow (2026-09-01, second Torchlight AI run). The
 * previous version had five chapters and let two run at once; this one is linear, because he asked
 * for a sequence a client can be walked through rather than a board to supervise.
 *
 *   brief       who they are, and three pieces of their writing
 *   learned     what we read out of that writing, their site and their Instagram
 *   interview   the questions, then the transcript
 *   voice       their voice guide — read it, or edit it and clear the review
 *   guideline   the editorial guideline AND the writing constraints, on one page
 *   verdict     all three documents, read-only
 *   article     pick a story, go live, and the first article appears here
 *
 * ─── Reachability and ADVANCEABILITY are different questions ───
 *
 * `state` says whether a screen can be OPENED. `canAdvance` says whether its own work is finished
 * enough to move on. They differ constantly, and conflating them is what produced the two worst
 * moments of the last run-through: a Next that moved on before the voice guide existed, and a
 * screen that sat still because there was nothing to say it was working.
 *
 * Every gate below is a rule Andre stated:
 *   - `learned` waits for the read. He chose the wait over moving on early ("wait until it's read
 *     them") — the client is watching, and the result is the point of that screen.
 *   - `voice` will not release while a lens review has open findings. Editing the voice guide is
 *     what summons the review, and it must be cleared before anything downstream is built from it.
 *   - `guideline` will not release until the guideline is saved, and the save itself is blocked by
 *     the contradiction check.
 *
 * ─── Derived, never stored ───
 *
 * Same reasoning as the board it sits above: every answer already exists in a table that owns it,
 * so a `current_step` column would be a second copy free to disagree with the first.
 */

export const ONBOARDING_CHAPTERS = [
  'brief',
  'learned',
  'interview',
  'voice',
  'guideline',
  'verdict',
  'article',
] as const

export type OnboardingChapterId = (typeof ONBOARDING_CHAPTERS)[number]

/**
 * Three states, and none of them means "in progress" — that is `canAdvance`'s job.
 *
 *   done     finished, and behind you
 *   active   this is where the work is
 *   pending  its inputs do not exist yet
 */
export type ChapterState = 'done' | 'active' | 'pending'

export interface ChapterView {
  id: OnboardingChapterId
  /** Client-readable: a client watches this rail over a screen-share. */
  label: string
  state: ChapterState
  /**
   * Whether the operator may move PAST this screen.
   *
   * False on an active screen whose work is unfinished — which is what makes Next honest rather
   * than a way to skip past a document that does not exist yet.
   */
  canAdvance: boolean
  /** Why Next is unavailable, in the operator's language. Null when it is available. */
  blockedReason: string | null
}

const CHAPTER_LABELS: Record<OnboardingChapterId, string> = {
  brief: 'Brief',
  learned: 'What we learned',
  interview: 'Interview',
  voice: 'Voice guide',
  guideline: 'Guideline',
  verdict: 'Verdict',
  article: 'First article',
}

/** The rows the LEARNED screen reports: their writing, their site, their Instagram. */
const LEARNED_ROW_IDS: readonly BoardRowId[] = ['website', 'instagram', 'sample_lens']

export interface DeriveChaptersInput {
  /** Keyed on `sample_inputs`, matching the page's own fork. */
  intakeSubmitted: boolean
  /**
   * The board, or null when it could not be resolved. Null is NOT read as "nothing has started":
   * a screen we cannot rule out stays open, and its Next stays shut.
   */
  board: OnboardingBoard | null
  /** `isWorkspaceUnlocked(workspace.onboarding_status)`. The single source for go-live. */
  live: boolean
  /** Whether a master lens version exists — what the VOICE screen renders. */
  hasVoiceGuide: boolean
  /**
   * Whether a lens review has findings nobody has resolved.
   *
   * The voice screen will not release while this is true. A review only exists because a human
   * edited the guide and asked for one (ENG-477), so an open finding always means unfinished work.
   */
  hasOpenReviewFindings: boolean
  /** Whether an editorial guideline version exists — what the GUIDELINE screen renders. */
  hasGuideline: boolean
  /** Whether the writing constraints have been confirmed. They live on the guideline screen. */
  constraintsConfirmed: boolean
  /** Whether a first article exists. Only the ARTICLE screen reads it, and only to say `done`. */
  hasFirstArticle?: boolean
}

export function deriveChapters(input: DeriveChaptersInput): ChapterView[] {
  return ONBOARDING_CHAPTERS.map((id) => {
    const state = chapterState(id, input)
    const gate = advanceGate(id, input)
    return {
      id,
      label: CHAPTER_LABELS[id],
      state,
      // Only an ACTIVE screen has anything to gate. A finished one is behind you.
      canAdvance: state === 'done' ? true : state === 'active' && gate === null,
      blockedReason: state === 'active' ? gate : null,
    }
  })
}

function chapterState(id: OnboardingChapterId, input: DeriveChaptersInput): ChapterState {
  const { intakeSubmitted, board, live, hasVoiceGuide, hasGuideline, hasFirstArticle } = input

  // Before the brief is in, nothing later has inputs: every screen reads something it writes.
  if (!intakeSubmitted) return id === 'brief' ? 'active' : 'pending'

  switch (id) {
    case 'brief':
      return 'done'

    case 'learned':
      return allSettled(board, LEARNED_ROW_IDS) ? 'done' : 'active'

    case 'interview':
      // Reachable once the read is done; finished once the transcript has produced a voice guide.
      if (!allSettled(board, LEARNED_ROW_IDS)) return 'pending'
      return hasVoiceGuide ? 'done' : 'active'

    case 'voice':
      if (!hasVoiceGuide) return 'pending'
      return hasGuideline ? 'done' : 'active'

    case 'guideline':
      if (!hasGuideline) return 'pending'
      // The writing limits sit on this screen (Andre: "writing constraints are part of the
      // editorial guideline itself"), and confirming them is what marks it finished — but it no
      // longer HOLDS anyone here. See `advanceGate`.
      return input.constraintsConfirmed ? 'done' : 'active'

    case 'verdict':
      // Keyed on the guideline alone. Gating on `constraintsConfirmed` too would have made the
      // verdict unreachable the moment the limits stopped requiring a click — a screen nobody could
      // open, produced by relaxing a rule somewhere else.
      if (!hasGuideline) return 'pending'
      return live ? 'done' : 'active'

    // Go-live happens ON this screen, with the same click that writes the article. So it opens
    // before the workspace is live — unlike every other screen, this one is where live happens.
    case 'article':
      if (!hasGuideline) return 'pending'
      return hasFirstArticle ? 'done' : 'active'
  }
}

/**
 * Why this screen will not release, or null.
 *
 * Every string here is read by an operator standing in front of a client, so each one says what is
 * missing rather than that something is missing.
 */
function advanceGate(id: OnboardingChapterId, input: DeriveChaptersInput): string | null {
  switch (id) {
    case 'brief':
      return input.intakeSubmitted ? null : 'Add their details and three pieces of their writing.'

    case 'learned':
      // Andre chose the wait over moving on early: the client is watching, and the result of the
      // read is the whole point of this screen.
      return allSettled(input.board, LEARNED_ROW_IDS)
        ? null
        : 'Still reading their writing and their site.'

    case 'interview':
      return input.hasVoiceGuide ? null : 'Paste the interview transcript to build their voice guide.'

    case 'voice':
      if (!input.hasVoiceGuide) return 'Their voice guide is still being compiled.'
      // The rule that makes editing safe: a review exists only because a human edited the guide,
      // so an open finding is always unfinished work on the document everything else is built from.
      if (input.hasOpenReviewFindings) return 'Clear the review findings on their voice guide first.'
      return null

    /**
     * ENG-477 — the writing limits no longer BLOCK.
     *
     * Andre, third run-through: *"the writing constraint page should be open by default, and the
     * user shouldn't need to click on Confirm Writing Constraint."* He then chose the strongest
     * form of that: pre-filled values count as agreed.
     *
     * So the screen releases on the guideline alone. The limits are visible, editable and
     * pre-filled from the client's own writing, and the card records them without a separate act.
     *
     * ⚠ What this trades, recorded because it has bitten this codebase before (ENG-404 / KD19):
     * the confirmation attestation is what ARMS the forbid-rules — an unconfirmed workspace gets
     * `HOUSE_DEFAULT_CONSTRAINTS`, where `forbidBodyQuestions` and `forbidBodyExclamations` are
     * FALSE. Auto-confirming therefore switches on rules nobody explicitly ticked. Andre was shown
     * that consequence and chose it. The mitigation is in the card: only values DERIVED from the
     * client's own samples are auto-confirmed, so a rule is never armed from a house default that
     * no evidence supports.
     */
    case 'guideline':
      if (!input.hasGuideline) return 'Their editorial guideline is still being written.'
      return null

    case 'verdict':
      return null // read-only; there is nothing here that can be unfinished

    case 'article':
      return null // the button on this screen is the end of the flow
  }
}

/**
 * Whether every named row has reached a terminal-and-successful state.
 *
 * `not_applicable` counts — a client with no website is finished with that row. `unknown` does NOT:
 * we cannot claim a step succeeded when we could not read it. A null board answers false, because
 * not knowing is not the same as being finished.
 */
function allSettled(board: OnboardingBoard | null, ids: readonly BoardRowId[]): boolean {
  if (!board) return false
  const relevant = board.rows.filter((r) => ids.includes(r.id))
  // A board missing the rows entirely is not a finished board — guards a future row-id rename from
  // silently reporting every screen complete.
  if (relevant.length !== ids.length) return false
  return relevant.every(isSettled)
}

function isSettled(row: BoardRow): boolean {
  return row.state === 'done' || row.state === 'not_applicable'
}
