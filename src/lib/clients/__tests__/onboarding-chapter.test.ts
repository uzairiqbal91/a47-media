import { describe, expect, it } from 'vitest'

import {
  deriveChapters,
  ONBOARDING_CHAPTERS,
  type ChapterView,
  type DeriveChaptersInput,
  type OnboardingChapterId,
} from '../onboarding-chapter'
import {
  BOARD_ROW_IDS,
  type BoardRow,
  type BoardRowId,
  type BoardRowState,
  type OnboardingBoard,
} from '../onboarding-board'

/**
 * ENG-477 — the seven screens, and the gate on each one.
 *
 * Rewritten from Andre's own walk-through after the second Torchlight AI run. The flow is linear
 * now, and the interesting assertions are all about NOT being allowed forward: the two worst
 * moments of that run were a Next that moved on before the voice guide existed, and a screen that
 * sat still with nothing to say it was working.
 *
 * `state` (can this screen be opened?) and `canAdvance` (is its work finished?) are separate
 * questions throughout, because conflating them is what produced both.
 */

function row(id: BoardRowId, state: BoardRowState): BoardRow {
  return {
    id,
    label: id,
    description: '',
    state,
    detail: null,
    startedAt: null,
    retryable: false,
    skippable: false,
    skipped: false,
  }
}

function board(overrides: Partial<Record<BoardRowId, BoardRowState>> = {}): OnboardingBoard {
  const rows = BOARD_ROW_IDS.map((id) => row(id, overrides[id] ?? 'done'))
  return {
    rows,
    complete: rows.every((r) => r.state === 'done' || r.state === 'not_applicable'),
    anyInFlight: rows.some((r) => r.state === 'working'),
  }
}

/** A workspace at the end of the flow, which individual cases then walk backwards from. */
function fullyBuilt(overrides: Partial<DeriveChaptersInput> = {}): DeriveChaptersInput {
  return {
    intakeSubmitted: true,
    board: board(),
    live: false,
    hasVoiceGuide: true,
    reviewState: 'clear',
    hasGuideline: true,
    guidelineHasContent: true,
    constraintsConfirmed: true,
    ...overrides,
  }
}

function view(input: DeriveChaptersInput, id: OnboardingChapterId): ChapterView {
  const found = deriveChapters(input).find((c) => c.id === id)
  if (!found) throw new Error(`chapter ${id} missing`)
  return found
}

describe('the shape', () => {
  it('is seven screens, in order', () => {
    expect(ONBOARDING_CHAPTERS).toEqual([
      'brief',
      'learned',
      'interview',
      'voice',
      'guideline',
      'verdict',
      'article',
    ])
  })

  it('opens on the brief alone for a workspace with nothing yet', () => {
    const input: DeriveChaptersInput = {
      intakeSubmitted: false,
      board: null,
      live: false,
      hasVoiceGuide: false,
      reviewState: 'clear',
      hasGuideline: false,
      guidelineHasContent: false,
      constraintsConfirmed: false,
    }

    expect(view(input, 'brief').state).toBe('active')
    for (const id of ONBOARDING_CHAPTERS.filter((c) => c !== 'brief')) {
      expect(view(input, id).state, id).toBe('pending')
    }
  })
})

describe('what we learned — you wait for the read', () => {
  it('will not release while the writing is still being read', () => {
    // Andre chose waiting over moving on early: the client is watching, and the result IS the
    // point of this screen.
    const input = fullyBuilt({ board: board({ sample_lens: 'working' }), hasVoiceGuide: false })

    expect(view(input, 'learned').canAdvance).toBe(false)
    expect(view(input, 'learned').blockedReason).toMatch(/still reading/i)
  })

  it('releases once their writing, site and Instagram are settled', () => {
    const input = fullyBuilt({ hasVoiceGuide: false })

    expect(view(input, 'learned').canAdvance).toBe(true)
    expect(view(input, 'learned').blockedReason).toBeNull()
  })

  it('counts a client with no website as settled, not as waiting', () => {
    const input = fullyBuilt({
      board: board({ website: 'not_applicable', instagram: 'not_applicable' }),
      hasVoiceGuide: false,
    })

    expect(view(input, 'learned').canAdvance).toBe(true)
  })

  it('does NOT count "we could not check" as settled', () => {
    const input = fullyBuilt({ board: board({ website: 'unknown' }), hasVoiceGuide: false })

    expect(view(input, 'learned').canAdvance).toBe(false)
  })
})

describe('interview — the transcript is what releases it', () => {
  it('will not release until a voice guide exists', () => {
    const input = fullyBuilt({ hasVoiceGuide: false, hasGuideline: false })

    expect(view(input, 'interview').canAdvance).toBe(false)
    expect(view(input, 'interview').blockedReason).toMatch(/transcript/i)
  })

  it('is not even reachable until the read is done', () => {
    const input = fullyBuilt({ board: board({ sample_lens: 'working' }), hasVoiceGuide: false })

    expect(view(input, 'interview').state).toBe('pending')
  })
})

describe('the voice guide — an open review holds the door', () => {
  it('will not release while a review has unresolved findings', () => {
    // THE rule that makes editing safe. A review exists only because a human edited the guide, so
    // an open finding is always unfinished work on the document everything downstream is built from.
    const input = fullyBuilt({ reviewState: 'undecided', hasGuideline: false })

    expect(view(input, 'voice').canAdvance).toBe(false)
    expect(view(input, 'voice').blockedReason).toMatch(/decide on each review finding/i)
  })

  /**
   * The three ways of being unfinished say three different things.
   *
   * ENG-477, fifth run-through: an operator whose edit had no review YET was told to *"clear the
   * review findings"* — naming work that did not exist, with nothing to say that pressing Review
   * now was the move. One sentence for three states is a block with no action in two of them.
   */
  it('tells an operator who has not run the review to run it', () => {
    const input = fullyBuilt({ reviewState: 'needs_review', hasGuideline: false })

    expect(view(input, 'voice').canAdvance).toBe(false)
    expect(view(input, 'voice').blockedReason).toMatch(/review now/i)
  })

  it('tells an operator whose review is still reading to wait', () => {
    const input = fullyBuilt({ reviewState: 'running', hasGuideline: false })

    expect(view(input, 'voice').canAdvance).toBe(false)
    expect(view(input, 'voice').blockedReason).toMatch(/still reading/i)
  })

  it('gives each unfinished state its OWN sentence', () => {
    // A set-level assertion, because the defect was three states sharing one string — which every
    // per-state test above would still pass if a later edit collapsed them again.
    const reasons = (['needs_review', 'running', 'undecided'] as const).map(
      (reviewState) => view(fullyBuilt({ reviewState, hasGuideline: false }), 'voice').blockedReason,
    )

    expect(new Set(reasons).size).toBe(3)
  })

  it('releases when nobody has edited it, so no review was ever raised', () => {
    const input = fullyBuilt({ reviewState: 'clear', hasGuideline: false })

    expect(view(input, 'voice').canAdvance).toBe(true)
  })

  it('says it is still compiling rather than sitting silent', () => {
    // The second-worst moment of the run-through: a screen that showed nothing while it worked.
    const input = fullyBuilt({ hasVoiceGuide: false, hasGuideline: false })

    expect(view(input, 'voice').state).toBe('pending')
  })
})

/**
 * ENG-477 — the voice gate, in the state it is ACTUALLY in.
 *
 * Every case above passes `hasGuideline: false`, and that is what hid the defect for the whole
 * ticket. The onboarding chain generates the guideline automatically from the first master lens
 * (R14), so by the time an operator is reading screen 4 the guideline usually already exists —
 * which made `voice` a `done` chapter, and `done` used to mean `canAdvance: true` without ever
 * asking the gate.
 *
 * So the rule the PR calls "THE rule that makes editing safe" was dead in production, and dead
 * intermittently: reach screen 4 fast enough and it worked.
 */
describe('the voice gate holds even once the guideline exists', () => {
  it('BLOCKS an edited guide with open findings, guideline or no guideline', () => {
    for (const hasGuideline of [false, true]) {
      const input = fullyBuilt({ reviewState: 'undecided', hasGuideline })

      expect(view(input, 'voice').canAdvance, `hasGuideline=${hasGuideline}`).toBe(false)
      expect(view(input, 'voice').blockedReason, `hasGuideline=${hasGuideline}`).toMatch(
        /decide on each review finding/i,
      )
    }
  })

  it('BLOCKS while the review of an edit has not been run', () => {
    const input = fullyBuilt({ reviewState: 'needs_review', hasGuideline: true })

    expect(view(input, 'voice').canAdvance).toBe(false)
    expect(view(input, 'voice').blockedReason).toMatch(/review now/i)
  })

  it('releases once the review is clear', () => {
    expect(view(fullyBuilt({ hasGuideline: true }), 'voice').canAdvance).toBe(true)
  })

  it('says nothing about a screen whose inputs do not exist yet', () => {
    // A `pending` chapter has no work to finish, so it reports no reason. That half of the old
    // shortcut was correct and must stay.
    const input = fullyBuilt({ hasVoiceGuide: false, reviewState: 'undecided' })

    expect(view(input, 'voice').state).toBe('pending')
    expect(view(input, 'voice').blockedReason).toBeNull()
    expect(view(input, 'voice').canAdvance).toBe(false)
  })
})

describe('the guideline — and the constraints that live on the same screen', () => {
  it('HOLDS you until the writing limits are confirmed', () => {
    // Reversed from the third run-through's reading. Andre's words there — *"the writing constraint
    // page should be open by default, and the user shouldn't need to click on Confirm Writing
    // Constraint"* — were about the CARD being open and pre-filled, not about removing the click:
    // *"have stuff filled in, ready for confirmation, for the user to click on that."* Asked
    // directly, he chose "rules with content AND limits explicitly confirmed".
    //
    // The click matters because the attestation is what ARMS the forbid-rules (ENG-404 / KD19).
    // Auto-confirming switched them on for clients who never agreed to them.
    const input = fullyBuilt({ constraintsConfirmed: false })

    expect(view(input, 'guideline').canAdvance).toBe(false)
    expect(view(input, 'guideline').blockedReason).toMatch(/writing limits/i)
  })

  it('holds you while the guideline exists but has nothing written in it', () => {
    // The state that let an operator reach the go-live screen with no rules: a version row is
    // created before its sections are filled, so "a version exists" was true for a blank rulebook.
    const input = fullyBuilt({ guidelineHasContent: false })

    expect(view(input, 'guideline').canAdvance).toBe(false)
    expect(view(input, 'guideline').blockedReason).toMatch(/still being written/i)
  })

  it('releases once the guideline has content and the limits are confirmed', () => {
    expect(view(fullyBuilt(), 'guideline').canAdvance).toBe(true)
  })

  it('keeps the verdict REACHABLE even with the limits unconfirmed', () => {
    // The verdict is where an operator finds out what is missing, so it must open while something
    // is missing. Gating its reachability on the limits also strands it outright the moment they
    // stop requiring a click — a screen nobody can reach, produced by relaxing a rule elsewhere.
    expect(view(fullyBuilt({ constraintsConfirmed: false }), 'verdict').state).toBe('active')
  })
})

describe('the verdict and the article', () => {
  it('opens the verdict once everything upstream is settled', () => {
    expect(view(fullyBuilt(), 'verdict').state).toBe('active')
  })

  it('releases the verdict when everything is genuinely finished', () => {
    expect(view(fullyBuilt(), 'verdict').canAdvance).toBe(true)
  })

  it('holds the verdict when the guideline is empty, read-only though it is', () => {
    // Read-only is not the same as always-finished. This is the last screen before the click that
    // takes a client live, and Andre reached the one after it with no rules written at all.
    const input = fullyBuilt({ guidelineHasContent: false })

    expect(view(input, 'verdict').canAdvance).toBe(false)
    expect(view(input, 'verdict').blockedReason).toMatch(/empty/i)
  })

  it('holds the verdict when the writing limits are unconfirmed', () => {
    const input = fullyBuilt({ constraintsConfirmed: false })

    expect(view(input, 'verdict').canAdvance).toBe(false)
    expect(view(input, 'verdict').blockedReason).toMatch(/not been confirmed/i)
  })

  it('opens the article screen BEFORE the workspace is live', () => {
    // Unique to this screen: go-live happens ON it, with the same click that writes the article.
    // Every other screen precedes go-live; this one contains it.
    expect(view(fullyBuilt({ live: false }), 'article').state).toBe('active')
  })

  it('does NOT open the article screen on a half-built rulebook', () => {
    // Both halves, because the button on that screen is the one that takes the client live.
    expect(view(fullyBuilt({ guidelineHasContent: false }), 'article').state).toBe('pending')
    expect(view(fullyBuilt({ constraintsConfirmed: false }), 'article').state).toBe('pending')
  })

  it('is done once the first article exists', () => {
    expect(view(fullyBuilt({ live: true, hasFirstArticle: true }), 'article').state).toBe('done')
  })

  it('stays open when the workspace went live but the article did not land', () => {
    // A failed write must not present as a finished onboarding.
    expect(view(fullyBuilt({ live: true, hasFirstArticle: false }), 'article').state).toBe('active')
  })
})

describe('a board we could not read', () => {
  it('leaves the early screens open and their doors shut', () => {
    const input = fullyBuilt({
      board: null,
      hasVoiceGuide: false,
      hasGuideline: false,
      guidelineHasContent: false,
    })

    expect(view(input, 'learned').state).toBe('active')
    expect(view(input, 'learned').canAdvance).toBe(false)
    expect(view(input, 'interview').state).toBe('pending')
  })
})
