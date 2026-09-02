import { describe, expect, it, vi, beforeEach } from 'vitest'

vi.mock('../lens-review-reader', () => ({ listLensReviewRuns: vi.fn() }))

import { listLensReviewRuns } from '../lens-review-reader'
import { hasOpenLensReviewFindings, lensReviewGateState } from '../lens-review-open-findings'

/**
 * ENG-477 — the gate that holds the voice-guide screen shut.
 *
 * ─── The loop this file exists to prevent ───
 *
 * Fifth Torchlight run. Andre edited the guide, ran the review, accepted every finding — and was
 * still refused. Accepting writes a NEW lens version carrying the rewrites; that version had no
 * review of its own, so the gate reported open findings again and offered another review, which
 * would produce another version. *"I could click Review Now once again on the lens review, although
 * I've already reviewed something before this."*
 *
 * The escape is `applied_lens_version_id`: a version an apply PRODUCED is already reviewed.
 */

const V2 = 'version-2'
const V3 = 'version-3'
const WS = 'ws-1'

type Run = Parameters<typeof mockRuns>[0][number]

function run(overrides: Partial<Run> = {}): Run {
  return {
    id: 'run-1',
    lensId: 'lens-1',
    lensVersionId: V2,
    trigger: 'on_demand',
    status: 'completed',
    failureReason: null,
    model: 'anthropic/claude-opus-5',
    startedAt: '2026-09-02T00:00:00Z',
    finishedAt: '2026-09-02T00:03:00Z',
    walkthroughFinishedAt: null,
    appliedLensVersionId: null,
    findings: [],
    ...overrides,
  } as Run
}

function mockRuns(runs: Array<Record<string, unknown>>) {
  vi.mocked(listLensReviewRuns).mockResolvedValue(runs as never)
}

const client = {} as never

beforeEach(() => vi.clearAllMocks())

describe('the accept-everything loop', () => {
  it('CLEARS a version that an applied review produced', () => {
    // The whole fix. v3 is the output of the walk-through on v2: every line of it is either
    // untouched or a rewrite a person read and accepted, one card at a time.
    mockRuns([
      run({
        lensVersionId: V2,
        status: 'completed',
        walkthroughFinishedAt: '2026-09-02T00:10:00Z',
        appliedLensVersionId: V3,
      }),
    ])

    return expect(
      lensReviewGateState(client, WS, { versionId: V3, versionNumber: 3 }),
    ).resolves.toBe('clear')
  })

  it('still blocks a version nobody reviewed and no apply produced', async () => {
    // The gate's actual job: a human edit that has never been checked.
    mockRuns([])

    await expect(
      lensReviewGateState(client, WS, { versionId: V2, versionNumber: 2 }),
    ).resolves.toBe('needs_review')
  })

  it('does not let a review of an EARLIER version clear a later edit', async () => {
    // v2 was reviewed and the walk-through applied nothing; v3 is a fresh human edit on top.
    mockRuns([
      run({ lensVersionId: V2, walkthroughFinishedAt: '2026-09-02T00:10:00Z', appliedLensVersionId: null }),
    ])

    await expect(
      lensReviewGateState(client, WS, { versionId: V3, versionNumber: 3 }),
    ).resolves.toBe('needs_review')
  })

  it('does not count an UNFINISHED run as having produced anything', async () => {
    // `applied_lens_version_id` is only written by `markWalkthroughFinished`, but a run row that
    // somehow carries one while still running must not clear the gate.
    mockRuns([run({ status: 'running', appliedLensVersionId: V3 })])

    await expect(
      lensReviewGateState(client, WS, { versionId: V3, versionNumber: 3 }),
    ).resolves.toBe('running')
  })
})

describe('the four states', () => {
  it('says RUNNING while a review of an unreviewed edit is in flight', async () => {
    // Otherwise this reads as "press Review now" to someone who already did.
    mockRuns([run({ lensVersionId: V2, status: 'running' })])

    await expect(
      lensReviewGateState(client, WS, { versionId: V2, versionNumber: 2 }),
    ).resolves.toBe('running')
  })

  it('says UNDECIDED while cards await a decision', async () => {
    mockRuns([
      run({
        lensVersionId: V2,
        findings: [{ id: 'f1', outcome: null }, { id: 'f2', outcome: 'accepted' }],
      }),
    ])

    await expect(
      lensReviewGateState(client, WS, { versionId: V2, versionNumber: 2 }),
    ).resolves.toBe('undecided')
  })

  it('clears an undecided card on a FINISHED walk-through', async () => {
    // Nothing anyone can do: every further decision on a finished run is refused 409, and the cards
    // render locked. Blocking here would be a gate with no action that opens it.
    mockRuns([
      run({
        lensVersionId: V2,
        walkthroughFinishedAt: '2026-09-02T00:10:00Z',
        findings: [{ id: 'f1', outcome: null }],
      }),
    ])

    await expect(
      lensReviewGateState(client, WS, { versionId: V2, versionNumber: 2 }),
    ).resolves.toBe('clear')
  })

  it('asks for a re-run when the review of an edit FAILED', async () => {
    // A failed review did not check anything, so the edit is still unchecked and the gate holds.
    // `needs_review` rather than a failure state: the operator’s move is the same button either
    // way, and naming the outage would tell them about our infrastructure instead of their work.
    //
    // (The `failed` → clear branch below still applies to a version that HAS been reviewed, where a
    // later failed re-run has nothing in it to decide.)
    mockRuns([run({ lensVersionId: V2, status: 'failed', failureReason: 'timeout' })])

    await expect(
      lensReviewGateState(client, WS, { versionId: V2, versionNumber: 2 }),
    ).resolves.toBe('needs_review')
  })

  it('clears a failed RE-run of a version that was already reviewed', async () => {
    mockRuns([
      run({ id: 'run-2', lensVersionId: V2, status: 'failed', failureReason: 'timeout' }),
      run({ id: 'run-1', lensVersionId: V2, walkthroughFinishedAt: '2026-09-02T00:10:00Z' }),
    ])

    await expect(
      lensReviewGateState(client, WS, { versionId: V2, versionNumber: 2 }),
    ).resolves.toBe('clear')
  })

  it('clears version 1 — the generator already checked it', async () => {
    mockRuns([])

    await expect(
      lensReviewGateState(client, WS, { versionId: 'version-1', versionNumber: 1 }),
    ).resolves.toBe('clear')
  })

  it('fails OPEN when the read throws', async () => {
    // A review whose findings we cannot read is one nobody can clear either, so blocking would be
    // a dead end with no exit.
    vi.mocked(listLensReviewRuns).mockRejectedValue(new Error('supabase down'))

    await expect(
      lensReviewGateState(client, WS, { versionId: V2, versionNumber: 2 }),
    ).resolves.toBe('clear')
  })
})

describe('the boolean is the same answer', () => {
  it('is false exactly when the state is clear', async () => {
    // One implementation, two shapes. Written as two readers they would drift, and the drift would
    // show as a screen whose explanation disagrees with the gate that produced it.
    mockRuns([
      run({
        lensVersionId: V2,
        walkthroughFinishedAt: '2026-09-02T00:10:00Z',
        appliedLensVersionId: V3,
      }),
    ])
    await expect(
      hasOpenLensReviewFindings(client, WS, { versionId: V3, versionNumber: 3 }),
    ).resolves.toBe(false)

    mockRuns([])
    await expect(
      hasOpenLensReviewFindings(client, WS, { versionId: V2, versionNumber: 2 }),
    ).resolves.toBe(true)
  })
})
