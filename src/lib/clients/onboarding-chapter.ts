import type { BoardRow, BoardRowId, OnboardingBoard } from './onboarding-board'
import type { LensReviewGateState } from './lens-review-open-findings'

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
   * Where the lens review has got to — `clear`, or one of three ways of being unfinished.
   *
   * The voice screen will not release unless this is `clear`. A review only exists because a human
   * edited the guide and asked for one (ENG-477), so anything else always means unfinished work.
   *
   * Four states rather than a boolean because each wants a different sentence from the operator's
   * point of view, and the boolean gave them all the same one. ENG-477, fifth run-through: an
   * operator whose edit had no review yet was told to *"clear the review findings"* — work that did
   * not exist, with no hint that pressing Review now was the move.
   */
  reviewState: LensReviewGateState
  /** Whether an editorial guideline version exists — what the GUIDELINE screen renders. */
  hasGuideline: boolean
  /**
   * Whether that version has anything WRITTEN in it.
   *
   * Separate from `hasGuideline`, and the separation is the whole point. ENG-477, fourth
   * run-through: *"the editorial rule has not been written, and the writing limits have not even
   * been confirmed yet. But yet I could still go over to the next article."*
   *
   * A guideline version row is created before the sections are filled, so "a version exists" was
   * true for a completely blank rulebook — and every gate keyed on it opened. This asks the question
   * the operator thought was being asked.
   */
  guidelineHasContent: boolean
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
      /**
       * The gate is consulted for every screen that is not PENDING — including `done` ones.
       *
       * ⚠ This used to read `state === 'done' ? true : …`, and that shortcut silently disabled the
       * most important rule in the flow. `voice` becomes `done` the moment a guideline version
       * exists, and the onboarding chain generates the guideline automatically from the first
       * master lens (R14) — so by the time an operator is reading screen 4, `hasGuideline` is
       * usually already true. Their edit raised a lens review, `advanceGate` correctly answered
       * "clear the findings first", and nothing ever asked it: the screen showed an enabled button
       * and no reason, and the click failed at the route with a raw 409.
       *
       * Worse, it depended on timing. Reach screen 4 before the guideline lands and the gate works;
       * a few seconds later it does not. Every test covering this gate passed `hasGuideline: false`,
       * so the suite only ever exercised the half that worked.
       *
       * A `pending` screen still reports nothing: its inputs do not exist, so it has no work to
       * finish and nothing to explain.
       */
      canAdvance: state !== 'pending' && gate === null,
      blockedReason: state === 'pending' ? null : gate,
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
      // editorial guideline itself"), and confirming them is what marks it finished.
      return input.guidelineHasContent && input.constraintsConfirmed ? 'done' : 'active'

    case 'verdict':
      // Reachable on the guideline VERSION alone, deliberately — even a blank one. This screen is
      // where an operator finds out what is still missing, so making it unreachable while something
      // is missing would hide the answer behind the problem. What it does NOT do is release: see
      // `advanceGate`.
      //
      // (Gating its reachability on the limits also strands it outright the moment the limits stop
      // requiring a click — a screen nobody can open, produced by relaxing a rule somewhere else.
      // That nearly shipped once already.)
      if (!hasGuideline) return 'pending'
      return live ? 'done' : 'active'

    /**
     * Go-live happens ON this screen, with the same click that writes the article. So it opens
     * before the workspace is live — unlike every other screen, this one is where live happens.
     *
     * But it does not open on a half-built client. Both halves of the rulebook must be real:
     * something written in the guideline, and the writing limits confirmed by a person. Andre chose
     * this over a warning that lets you through — *"you could take a client live with no rules"* is
     * the outcome a warning permits, and this screen's button is the one that takes them live.
     */
    case 'article':
      if (!hasGuideline || !input.guidelineHasContent || !input.constraintsConfirmed) {
        return 'pending'
      }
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

    /**
     * The rule that makes editing safe: a review exists only because a human edited the guide, so
     * anything unfinished is unfinished work on the document everything else is built from.
     *
     * Each state names the operator's next move. They used to share one sentence, which was wrong
     * for two of the three — "clear the findings" to someone with no findings yet, and "clear the
     * findings" to someone who is simply waiting.
     */
    case 'voice':
      if (!input.hasVoiceGuide) return 'Their voice guide is still being compiled.'
      if (input.reviewState === 'needs_review') {
        return 'You edited their voice guide. Press “Review now” above and clear what it finds.'
      }
      if (input.reviewState === 'running') {
        return 'The review of your edit is still reading. It takes a few minutes.'
      }
      if (input.reviewState === 'undecided') {
        return 'Decide on each review finding above, then finish the walk-through.'
      }
      return null

    /**
     * ENG-477 — the writing limits are OPEN and PRE-FILLED, and you still click once.
     *
     * This landed in three moves across two run-throughs, and the middle one was wrong.
     *
     *   3rd run: *"the writing constraint page should be open by default, and the user shouldn't
     *            need to click on Confirm Writing Constraint."*  → read as "auto-confirm", so the
     *            gate came out entirely.
     *   4th run: *"Didn't we agree that the writing constraints section here should already be
     *            open and ready, have stuff filled in, ready for confirmation, for the user to
     *            click on that?"*  → the ask was about the CARD being open and pre-filled, not
     *            about removing the click. Asked directly, Andre chose "rules with content AND
     *            limits explicitly confirmed".
     *
     * So the click is back, and it is a real gate. What changed for good is the card: open on
     * arrival, pre-filled from the client's own writing, one button.
     *
     * Why the click matters, recorded because this codebase has been bitten here before (ENG-404 /
     * KD19): the confirmation attestation is what ARMS the forbid-rules. An unconfirmed workspace
     * gets `HOUSE_DEFAULT_CONSTRAINTS`, where `forbidBodyQuestions` and `forbidBodyExclamations`
     * are FALSE. Auto-confirming would have switched on rules for clients who never agreed to them
     * — a real cost that the earlier reading of Andre's words would have paid silently.
     */
    case 'guideline':
      if (!input.hasGuideline || !input.guidelineHasContent) {
        return 'Their editorial guideline is still being written.'
      }
      if (!input.constraintsConfirmed) return 'Confirm their writing limits below.'
      return null

    /**
     * The verdict is read-only, and still it can refuse to release.
     *
     * Nothing on this screen can be unfinished — but it is the last screen before the one that
     * takes the client live, and it is where a half-built rulebook is visible. Andre reached the
     * article screen with an empty guideline and unconfirmed limits; the state that let that happen
     * was `hasGuideline` answering true for a blank version.
     *
     * Repeating the guideline screen's own gate here is deliberate belt-and-braces: the next
     * chapter being `pending` already blocks the move, and this says WHY in words the operator can
     * act on, on the screen they are actually looking at.
     */
    case 'verdict':
      if (!input.guidelineHasContent) {
        return 'Their editorial guideline is still empty. Go back and write it before going live.'
      }
      if (!input.constraintsConfirmed) {
        return 'Their writing limits have not been confirmed. Go back to the guideline screen.'
      }
      return null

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
