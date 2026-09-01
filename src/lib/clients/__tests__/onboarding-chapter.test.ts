import { describe, expect, it } from 'vitest'

import {
  deriveChapters,
  ONBOARDING_CHAPTERS,
  type ChapterState,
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
 * ENG-477 U1 — the chapter derivation, and above all the CONCURRENCY it protects.
 *
 * The headline test is `the interview opens while every read row is still queued`. If that ever
 * goes red, the frame has re-imposed a dependency the data does not have (KD13/R23) and the
 * transcript step is queued behind a build it never needed to wait for.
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

/** A board with every row in one state — the shape most of these cases need. */
function boardAll(state: BoardRowState): OnboardingBoard {
  const rows = BOARD_ROW_IDS.map((id) => row(id, state))
  return {
    rows,
    complete: rows.every((r) => r.state === 'done' || r.state === 'not_applicable'),
    anyInFlight: state === 'working',
  }
}

/** A board that is all `done` except the named overrides. */
function boardWith(overrides: Partial<Record<BoardRowId, BoardRowState>>): OnboardingBoard {
  const rows = BOARD_ROW_IDS.map((id) => row(id, overrides[id] ?? 'done'))
  return {
    rows,
    complete: rows.every((r) => r.state === 'done' || r.state === 'not_applicable'),
    anyInFlight: rows.some((r) => r.state === 'working'),
  }
}

function stateOf(chapters: ReturnType<typeof deriveChapters>, id: OnboardingChapterId): ChapterState {
  const found = chapters.find((c) => c.id === id)
  if (!found) throw new Error(`chapter ${id} missing from derivation`)
  return found.state
}

describe('deriveChapters — the concurrency guarantee (KD13 / R23)', () => {
  it('opens the interview while every read row is still queued', () => {
    const chapters = deriveChapters({
      intakeSubmitted: true,
      board: boardAll('queued'),
      live: false,
    })

    // THE assertion this file exists for. The transcript waits on the transcript and nothing else.
    expect(stateOf(chapters, 'interview')).toBe('active')
    expect(stateOf(chapters, 'read')).toBe('active')
  })

  it('opens the interview while the read is mid-flight', () => {
    const chapters = deriveChapters({
      intakeSubmitted: true,
      board: boardWith({
        website: 'done',
        instagram: 'working',
        sample_lens: 'working',
        interview_questions: 'queued',
        transcript: 'waiting_on_you',
        master_lens: 'queued',
        rulebook: 'queued',
      }),
      live: false,
    })

    expect(stateOf(chapters, 'read')).toBe('active')
    expect(stateOf(chapters, 'interview')).toBe('active')
  })

  it('lets two chapters be active at once — the rail must be able to light two segments', () => {
    const chapters = deriveChapters({
      intakeSubmitted: true,
      board: boardAll('queued'),
      live: false,
    })

    expect(chapters.filter((c) => c.state === 'active')).toHaveLength(2)
  })

  it('keeps the interview open even when the read has FAILED', () => {
    // A website the host refuses to serve must not strand the transcript: the two are unrelated.
    const chapters = deriveChapters({
      intakeSubmitted: true,
      board: boardWith({ website: 'failed', transcript: 'waiting_on_you' }),
      live: false,
    })

    expect(stateOf(chapters, 'interview')).toBe('active')
  })
})

describe('deriveChapters — the brief', () => {
  it('is the only thing open before the intake is submitted', () => {
    const chapters = deriveChapters({ intakeSubmitted: false, board: null, live: false })

    expect(stateOf(chapters, 'brief')).toBe('active')
    for (const id of ONBOARDING_CHAPTERS.filter((c) => c !== 'brief')) {
      expect(stateOf(chapters, id)).toBe('pending')
    }
  })

  it('is done once the intake is in, whatever happened to the generation afterwards', () => {
    const chapters = deriveChapters({
      intakeSubmitted: true,
      board: boardAll('failed'),
      live: false,
    })

    expect(stateOf(chapters, 'brief')).toBe('done')
  })
})

describe('deriveChapters — settled means terminal AND successful', () => {
  it('counts not_applicable as settled — a client with no website is finished with that row', () => {
    const chapters = deriveChapters({
      intakeSubmitted: true,
      board: boardWith({ website: 'not_applicable', instagram: 'not_applicable' }),
      live: false,
    })

    expect(stateOf(chapters, 'read')).toBe('done')
  })

  it('does NOT count unknown as settled — "we could not check" is not "it succeeded"', () => {
    const chapters = deriveChapters({
      intakeSubmitted: true,
      board: boardWith({ sample_lens: 'unknown' }),
      live: false,
    })

    expect(stateOf(chapters, 'read')).toBe('active')
  })

  it('treats a null board as not-finished rather than finished', () => {
    const chapters = deriveChapters({ intakeSubmitted: true, board: null, live: false })

    expect(stateOf(chapters, 'read')).toBe('active')
    expect(stateOf(chapters, 'interview')).toBe('active')
    expect(stateOf(chapters, 'verdict')).toBe('pending')
  })

  it('does not report a chapter finished when its rows are absent from the board', () => {
    // Guards a future row-id rename: missing rows must never read as "all settled".
    const chapters = deriveChapters({
      intakeSubmitted: true,
      board: { rows: [], complete: false, anyInFlight: false },
      live: false,
    })

    expect(stateOf(chapters, 'read')).toBe('active')
    expect(stateOf(chapters, 'verdict')).toBe('pending')
  })
})

describe('deriveChapters — the verdict', () => {
  it('waits until the things it signs off actually exist', () => {
    const chapters = deriveChapters({
      intakeSubmitted: true,
      board: boardWith({ master_lens: 'queued', rulebook: 'queued' }),
      live: false,
    })

    expect(stateOf(chapters, 'verdict')).toBe('pending')
  })

  it('opens once the master lens and rulebook are settled', () => {
    const chapters = deriveChapters({ intakeSubmitted: true, board: boardAll('done'), live: false })

    expect(stateOf(chapters, 'verdict')).toBe('active')
  })

  it('is done once the workspace is live, whatever the rows say afterwards', () => {
    const chapters = deriveChapters({
      intakeSubmitted: true,
      board: boardWith({ rulebook: 'failed' }),
      live: true,
    })

    expect(stateOf(chapters, 'verdict')).toBe('done')
  })
})

describe('deriveChapters — the proof', () => {
  it('cannot open before go-live — the O6 gate forbids generating for a workspace that is not live', () => {
    const chapters = deriveChapters({ intakeSubmitted: true, board: boardAll('done'), live: false })

    expect(stateOf(chapters, 'proof')).toBe('pending')
  })

  it('opens the moment the workspace is live', () => {
    const chapters = deriveChapters({ intakeSubmitted: true, board: boardAll('done'), live: true })

    expect(stateOf(chapters, 'proof')).toBe('active')
  })

  it('is done once a first article exists', () => {
    const chapters = deriveChapters({
      intakeSubmitted: true,
      board: boardAll('done'),
      live: true,
      hasFirstArticle: true,
    })

    expect(stateOf(chapters, 'proof')).toBe('done')
  })

  it('a missing draft never un-lives the workspace (R14)', () => {
    // The proof chapter reports the draft; it does not gate anything on it.
    const chapters = deriveChapters({
      intakeSubmitted: true,
      board: boardAll('done'),
      live: true,
      hasFirstArticle: false,
    })

    expect(stateOf(chapters, 'verdict')).toBe('done')
    expect(stateOf(chapters, 'proof')).toBe('active')
  })
})

describe('deriveChapters — shape', () => {
  it('always returns every chapter, in order, with a client-readable label', () => {
    const chapters = deriveChapters({ intakeSubmitted: false, board: null, live: false })

    expect(chapters.map((c) => c.id)).toEqual([...ONBOARDING_CHAPTERS])
    for (const chapter of chapters) {
      expect(chapter.label).toMatch(/^[A-Z][a-z]+$/)
    }
  })
})
