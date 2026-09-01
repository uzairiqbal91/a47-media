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
    hasOpenReviewFindings: false,
    hasGuideline: true,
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
      hasOpenReviewFindings: false,
      hasGuideline: false,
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
    const input = fullyBuilt({ hasOpenReviewFindings: true, hasGuideline: false })

    expect(view(input, 'voice').canAdvance).toBe(false)
    expect(view(input, 'voice').blockedReason).toMatch(/review findings/i)
  })

  it('releases when nobody has edited it, so no review was ever raised', () => {
    const input = fullyBuilt({ hasOpenReviewFindings: false, hasGuideline: false })

    expect(view(input, 'voice').canAdvance).toBe(true)
  })

  it('says it is still compiling rather than sitting silent', () => {
    // The second-worst moment of the run-through: a screen that showed nothing while it worked.
    const input = fullyBuilt({ hasVoiceGuide: false, hasGuideline: false })

    expect(view(input, 'voice').state).toBe('pending')
  })
})

describe('the guideline — and the constraints that live on the same screen', () => {
  it('does NOT hold you for the writing limits — they are pre-filled and count as agreed', () => {
    // They were buried at the bottom of a long page, and then briefly a hard gate. Andre asked for
    // neither: *"the writing constraint page should be open by default, and the user shouldn't need
    // to click on Confirm Writing Constraint."* They are visible and editable on this screen, and
    // moving on does not wait for a click.
    //
    // The cost is recorded in `advanceGate`: the attestation is what arms the forbid-rules, so
    // auto-confirming switches on rules nobody ticked. Andre was shown that and chose it.
    const input = fullyBuilt({ constraintsConfirmed: false })

    expect(view(input, 'guideline').canAdvance).toBe(true)
    expect(view(input, 'guideline').blockedReason).toBeNull()
  })

  it('releases once the guideline exists and the limits are confirmed', () => {
    expect(view(fullyBuilt(), 'guideline').canAdvance).toBe(true)
  })

  it('keeps the verdict reachable once the guideline exists', () => {
    // Gating the verdict on the limits too would have made it unopenable the moment they stopped
    // requiring a click — a screen nobody could reach, produced by relaxing a rule elsewhere.
    expect(view(fullyBuilt({ constraintsConfirmed: false }), 'verdict').state).toBe('active')
  })
})

describe('the verdict and the article', () => {
  it('opens the verdict once everything upstream is settled', () => {
    expect(view(fullyBuilt(), 'verdict').state).toBe('active')
  })

  it('never blocks the verdict — it is read-only', () => {
    expect(view(fullyBuilt(), 'verdict').canAdvance).toBe(true)
  })

  it('opens the article screen BEFORE the workspace is live', () => {
    // Unique to this screen: go-live happens ON it, with the same click that writes the article.
    // Every other screen precedes go-live; this one contains it.
    expect(view(fullyBuilt({ live: false }), 'article').state).toBe('active')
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
    const input = fullyBuilt({ board: null, hasVoiceGuide: false, hasGuideline: false })

    expect(view(input, 'learned').state).toBe('active')
    expect(view(input, 'learned').canAdvance).toBe(false)
    expect(view(input, 'interview').state).toBe('pending')
  })
})
