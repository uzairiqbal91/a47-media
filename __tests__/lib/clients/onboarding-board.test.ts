/**
 * ENG-421 U6 (R6, R7, R8; KTD7, AE2, AE3, AE8, AE9) — the board's derivation.
 *
 * Every test here is about a DISCRIMINATION the old surface could not make. The board's whole
 * requirement is honesty: a stuck spinner is never an end state, "we could not check" is never
 * "it has not started", and a gap a human must fill is never a retry button.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const getCurrentLensVersion = vi.fn()
const getCurrentInterview = vi.fn()
const getLatestRegenRun = vi.fn()
const listOnboardingChainRuns = vi.fn()

vi.mock('@/lib/clients/lens-persistence', () => ({
  getCurrentLensVersion: (...a: unknown[]) => getCurrentLensVersion(...a),
}))
vi.mock('@/lib/clients/interview-persistence', () => ({
  getCurrentInterview: (...a: unknown[]) => getCurrentInterview(...a),
}))
vi.mock('@/lib/clients/guideline-regen-runs', () => ({
  getLatestRegenRun: (...a: unknown[]) => getLatestRegenRun(...a),
}))
vi.mock('@/lib/clients/onboarding-chain-runs', () => ({
  listOnboardingChainRuns: (...a: unknown[]) => listOnboardingChainRuns(...a),
}))

import {
  resolveOnboardingBoard,
  type BoardRow,
  type BoardRowId,
} from '@/lib/clients/onboarding-board'

const WS = '11111111-1111-4111-8111-111111111111'

const SIX_ANSWERS = {
  brand_voice: 'a',
  target_audience: 'b',
  topics_covered: 'c',
  tone_style: 'd',
  editorial_perspective: 'e',
  content_goals: 'f',
}

interface Script {
  ingestRuns?: Array<Record<string, unknown>>
  websiteUrl?: string | null
  ingestError?: string
  workspaceError?: string
}

function makeClient(script: Script = {}): SupabaseClient {
  return {
    from(table: string) {
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.eq = () => b
      b.order = () => b
      if (table === 'brand_kit_ingest_runs') {
        b.then = (resolve: (v: unknown) => unknown) =>
          Promise.resolve(
            script.ingestError
              ? { data: null, error: { message: script.ingestError } }
              : { data: script.ingestRuns ?? [], error: null },
          ).then(resolve)
        return b
      }
      b.maybeSingle = async () =>
        script.workspaceError
          ? { data: null, error: { message: script.workspaceError } }
          : { data: { website_url: script.websiteUrl ?? null }, error: null }
      return b
    },
  } as unknown as SupabaseClient
}

const rowOf = (board: { rows: BoardRow[] }, id: BoardRowId): BoardRow =>
  board.rows.find((r) => r.id === id)!

beforeEach(() => {
  vi.clearAllMocks()
  getCurrentLensVersion.mockResolvedValue(null)
  getCurrentInterview.mockResolvedValue(null)
  getLatestRegenRun.mockResolvedValue(null)
  listOnboardingChainRuns.mockResolvedValue([])
})

describe('AE3 — one failed source does not disturb its siblings', () => {
  it('shows the website read as a retryable failure in plain language', async () => {
    const board = await resolveOnboardingBoard(
      makeClient({
        websiteUrl: 'https://client.example',
        ingestRuns: [
          {
            source_type: 'website',
            status: 'failed',
            failure_reason: 'website_extract_failed',
            created_at: '2026-08-26T10:00:00Z',
          },
          {
            source_type: 'instagram',
            status: 'completed',
            failure_reason: null,
            created_at: '2026-08-26T10:00:00Z',
          },
        ],
      }),
      WS,
    )

    expect(rowOf(board, 'website')).toMatchObject({ state: 'failed', retryable: true })
    expect(rowOf(board, 'website').detail).toContain('could not read that website')
    // The sibling is untouched — the whole point of AE3.
    expect(rowOf(board, 'instagram').state).toBe('done')
  })

  it('contains a source READ failure to its own row', async () => {
    // A board that collapsed to an error because the ingest table was unreadable would hide the
    // fact that the Master Lens is finished.
    getCurrentLensVersion.mockImplementation(async (_c: unknown, p: { lensType: string }) =>
      p.lensType === 'master' ? { versionId: 'v-1' } : null,
    )

    const board = await resolveOnboardingBoard(makeClient({ ingestError: 'boom' }), WS)

    expect(rowOf(board, 'website').state).toBe('unknown')
    expect(rowOf(board, 'master_lens').state).toBe('done')
  })
})

describe('AE8 — a state we could not read is `unknown`, never `queued`', () => {
  it('renders unknown with something to do about it', async () => {
    const board = await resolveOnboardingBoard(makeClient({ ingestError: 'boom' }), WS)

    const row = rowOf(board, 'instagram')
    expect(row.state).toBe('unknown')
    expect(row.detail).toContain('could not check')
    // Not a spinner, and not a claim that it has not started.
    expect(row.state).not.toBe('working')
    expect(row.state).not.toBe('queued')
  })

  it('a chain-runs read failure makes the CHAIN rows unknown, not queued', async () => {
    listOnboardingChainRuns.mockRejectedValue(new Error('boom'))

    const board = await resolveOnboardingBoard(makeClient(), WS)

    expect(rowOf(board, 'sample_lens').state).toBe('unknown')
    expect(rowOf(board, 'interview_questions').state).toBe('unknown')
  })
})

describe('R2 — a source the intake left blank is terminal, not a doomed fetch', () => {
  it('renders not_applicable for a client with no website', async () => {
    const board = await resolveOnboardingBoard(makeClient({ websiteUrl: null }), WS)

    const row = rowOf(board, 'website')
    expect(row.state).toBe('not_applicable')
    expect(row.detail).toContain('does not have one')
  })

  it('a source ON FILE with no run is startable, not a permanent dead end', async () => {
    // The intake kicks these from the browser, so a failed brand-kit lookup, a navigation away
    // mid-request, or a refusal before the run row landed all leave this state. Left as a plain
    // `queued` it had no button, the board polled forever, and `complete` could never become true.
    const board = await resolveOnboardingBoard(
      makeClient({ websiteUrl: 'https://client.example', ingestRuns: [] }),
      WS,
    )

    expect(rowOf(board, 'website')).toMatchObject({ state: 'queued', retryable: true })
    expect(rowOf(board, 'website').detail).toContain('Not started yet')
  })

  it('counts not_applicable as complete — a client with no site still reaches the receipt', async () => {
    getCurrentLensVersion.mockResolvedValue({ versionId: 'v-1' })
    getCurrentInterview.mockResolvedValue({
      captured_answers: SIX_ANSWERS,
      interview_question_set: { sections: [{ section: 'x', questions: ['q'] }] },
    })
    getLatestRegenRun.mockResolvedValue({ status: 'completed', failureReason: null, startedAt: 'x' })

    const board = await resolveOnboardingBoard(makeClient({ websiteUrl: null }), WS)

    expect(rowOf(board, 'website').state).toBe('not_applicable')
    expect(board.complete).toBe(true)
  })
})

describe('R7 / AE2 — the transcript row is the only one that waits on a human', () => {
  it('waits when no answers have been captured', async () => {
    getCurrentInterview.mockResolvedValue({ captured_answers: {} })

    const board = await resolveOnboardingBoard(makeClient(), WS)

    expect(rowOf(board, 'transcript').state).toBe('waiting_on_you')
  })

  it('AE9: a 5-of-6 extraction needs input and names the section — with NO retry', async () => {
    const { editorial_perspective: _missing, ...five } = SIX_ANSWERS
    getCurrentInterview.mockResolvedValue({ captured_answers: five })

    const board = await resolveOnboardingBoard(makeClient(), WS)

    const row = rowOf(board, 'transcript')
    expect(row.state).toBe('needs_input')
    expect(row.detail).toContain('Editorial Perspective')
    // Retrying the same extraction produces the same five answers.
    expect(row.retryable).toBe(false)
  })

  it('is done once every section has an answer', async () => {
    getCurrentInterview.mockResolvedValue({ captured_answers: SIX_ANSWERS })

    const board = await resolveOnboardingBoard(makeClient(), WS)

    expect(rowOf(board, 'transcript').state).toBe('done')
  })

  it('AE2: the state comes from the row, so a returning operator sees what they left', async () => {
    // Nothing about this derivation is session-scoped: same stored rows, same board, a week later.
    getCurrentInterview.mockResolvedValue({ captured_answers: {} })
    getCurrentLensVersion.mockImplementation(async (_c: unknown, p: { lensType: string }) =>
      p.lensType === 'sample' ? { versionId: 's-1' } : null,
    )

    const first = await resolveOnboardingBoard(makeClient(), WS)
    const second = await resolveOnboardingBoard(makeClient(), WS)

    expect(second.rows).toEqual(first.rows)
    expect(rowOf(second, 'sample_lens').state).toBe('done')
    expect(rowOf(second, 'transcript').state).toBe('waiting_on_you')
  })
})

describe('the outcome outranks the run row', () => {
  it('a sample voice on file is done even if its run row was never closed', async () => {
    // A completed step whose bookkeeping failed must not read as still working — the artifact is
    // the truth, and the run row is only how we describe the gap before it exists.
    getCurrentLensVersion.mockImplementation(async (_c: unknown, p: { lensType: string }) =>
      p.lensType === 'sample' ? { versionId: 's-1' } : null,
    )
    listOnboardingChainRuns.mockResolvedValue([
      {
        id: 'r1',
        step: 'sample_lens',
        dedupeKey: 'intake',
        status: 'running',
        failureReason: null,
        needsInputDetail: null,
        startedAt: '2026-08-26T10:00:00Z',
        finishedAt: null,
      },
    ])

    const board = await resolveOnboardingBoard(makeClient(), WS)

    expect(rowOf(board, 'sample_lens').state).toBe('done')
  })

  it('a working row carries its start time, so the client can time it out (R8)', async () => {
    listOnboardingChainRuns.mockResolvedValue([
      {
        id: 'r1',
        step: 'sample_lens',
        dedupeKey: 'intake',
        status: 'running',
        failureReason: null,
        needsInputDetail: null,
        startedAt: '2026-08-26T10:00:00Z',
        finishedAt: null,
      },
    ])

    const board = await resolveOnboardingBoard(makeClient(), WS)

    expect(rowOf(board, 'sample_lens')).toMatchObject({
      state: 'working',
      startedAt: '2026-08-26T10:00:00Z',
    })
  })

  it('folds the Q&A and Master steps into ONE row — the operator does not care about the intermediate', async () => {
    listOnboardingChainRuns.mockResolvedValue([
      {
        id: 'r2',
        step: 'qa_lens',
        dedupeKey: 'interview:i-1',
        status: 'running',
        failureReason: null,
        needsInputDetail: null,
        startedAt: '2026-08-26T10:00:00Z',
        finishedAt: null,
      },
    ])

    const board = await resolveOnboardingBoard(makeClient(), WS)

    expect(board.rows.map((r) => r.id)).not.toContain('qa_lens')
    expect(rowOf(board, 'master_lens').state).toBe('working')
  })
})

describe('the rulebook row', () => {
  it('reports a regeneration in flight', async () => {
    getLatestRegenRun.mockResolvedValue({
      status: 'running',
      failureReason: null,
      startedAt: '2026-08-26T10:00:00Z',
    })

    const board = await resolveOnboardingBoard(makeClient(), WS)

    expect(rowOf(board, 'rulebook')).toMatchObject({
      state: 'working',
      startedAt: '2026-08-26T10:00:00Z',
    })
  })

  it('reports a failed regeneration with its reason, retryably', async () => {
    getLatestRegenRun.mockResolvedValue({
      status: 'failed',
      failureReason: 'upstream timeout',
      startedAt: 'x',
    })

    const board = await resolveOnboardingBoard(makeClient(), WS)

    expect(rowOf(board, 'rulebook')).toMatchObject({
      state: 'failed',
      detail: 'upstream timeout',
      retryable: true,
    })
  })

  it('has correctly NOT started before there is a voice guide to build from', async () => {
    const board = await resolveOnboardingBoard(makeClient(), WS)

    expect(rowOf(board, 'rulebook').state).toBe('queued')
  })
})

describe('completeness', () => {
  it('is NOT complete while a row is unknown — we cannot claim a step we could not read', async () => {
    getCurrentLensVersion.mockResolvedValue({ versionId: 'v-1' })
    getCurrentInterview.mockResolvedValue({
      captured_answers: SIX_ANSWERS,
      interview_question_set: { sections: [{ section: 'x', questions: ['q'] }] },
    })
    getLatestRegenRun.mockResolvedValue({ status: 'completed', failureReason: null, startedAt: 'x' })

    const board = await resolveOnboardingBoard(makeClient({ ingestError: 'boom' }), WS)

    expect(rowOf(board, 'website').state).toBe('unknown')
    expect(board.complete).toBe(false)
  })

  it('stops reporting in-flight once every row is terminal', async () => {
    getCurrentLensVersion.mockResolvedValue({ versionId: 'v-1' })
    getCurrentInterview.mockResolvedValue({
      captured_answers: SIX_ANSWERS,
      interview_question_set: { sections: [{ section: 'x', questions: ['q'] }] },
    })
    getLatestRegenRun.mockResolvedValue({ status: 'completed', failureReason: null, startedAt: 'x' })

    const board = await resolveOnboardingBoard(makeClient({ websiteUrl: null }), WS)

    expect(board.anyInFlight).toBe(false)
    expect(board.complete).toBe(true)
  })
})
