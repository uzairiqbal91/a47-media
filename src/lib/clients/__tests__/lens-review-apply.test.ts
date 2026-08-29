/**
 * ENG-404 U13 — turning accepted cards into one new lens version (R22, R23, R24; KD14, KD19; KTD10).
 *
 * The two assertions that carry the most weight:
 *
 *   - a moved lens writes NOTHING. The rewrites describe wording from a specific version; applying
 *     them to newer text would silently edit passages nobody reviewed.
 *   - an `accepted_edited` card uses the OPERATOR's wording. That outcome exists precisely because
 *     the operator disagreed with the model, and shipping the model's text anyway would make the
 *     edit box a lie.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const mocks = vi.hoisted(() => ({
  getLensReviewRun: vi.fn(),
  saveMasterLens: vi.fn(),
  getCurrentLensVersion: vi.fn(),
}))
vi.mock('@/lib/clients/lens-review-reader', () => ({ getLensReviewRun: mocks.getLensReviewRun }))
vi.mock('@/lib/clients/master-lens-saver', () => ({ saveMasterLens: mocks.saveMasterLens }))
vi.mock('@/lib/clients/lens-persistence', async () => {
  const actual = await vi.importActual<typeof import('@/lib/clients/lens-persistence')>(
    '@/lib/clients/lens-persistence',
  )
  return { ...actual, getCurrentLensVersion: mocks.getCurrentLensVersion }
})

import { applyLensReview, rewritesToApply, applyRewrites } from '@/lib/clients/lens-review-apply'

const MD = `# House Lens

## Voice
Never use the first person. The publication speaks from outside
the story, always.

## Tone
Be authentic and write with real energy.
`

const WS = 'ws-1'
const RUN = 'run-1'
const LENS = 'lens-1'
const VER = 'lv-1'

const finding = (over: Record<string, unknown> = {}) => ({
  id: 'f-1',
  category: 'self_contradiction',
  summary: 's',
  evidence: [{ source: 'master_lens', quote: 'Never use the first person.' }],
  proposedRewrite: 'Write in the first person plural.',
  outcome: null,
  editedRewrite: null,
  decidedBy: null,
  decidedAt: null,
  ...over,
})

function run(findings: unknown[], over: Record<string, unknown> = {}) {
  return {
    id: RUN,
    lensId: LENS,
    lensVersionId: VER,
    trigger: 'auto',
    status: 'completed',
    failureReason: null,
    model: 'anthropic/claude-opus-5',
    startedAt: '2026-08-25T00:00:00Z',
    finishedAt: '2026-08-25T00:04:00Z',
    walkthroughFinishedAt: null,
    appliedLensVersionId: null,
    findings,
    ...over,
  }
}

/** Records writes so a test can prove nothing was persisted. */
function makeClient() {
  const ops: Array<{ table: string; payload: unknown }> = []
  const client = {
    ops,
    from(table: string) {
      const b: Record<string, unknown> = {}
      b.update = (payload: unknown) => {
        ops.push({ table, payload })
        const u: Record<string, unknown> = {}
        u.eq = () => u
        u.then = (r?: (v: unknown) => void) => (r ? r({ error: null }) : undefined)
        return u
      }
      return b
    },
  }
  return client as unknown as SupabaseClient & { ops: typeof ops }
}

const PARAMS = { workspaceId: WS, runId: RUN, actorUserId: 'user-1' }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getCurrentLensVersion.mockResolvedValue({
    lensId: LENS,
    versionId: VER,
    versionNumber: 4,
    jsonPayload: { master_lens_md: MD },
  })
  mocks.saveMasterLens.mockResolvedValue({
    status: 'ok',
    versionId: 'lv-2',
    versionNumber: 5,
    masterLensMd: '',
    isDefinitive: true,
  })
})

describe('AE7 — accepting some of the findings', () => {
  it('accepting 2 of 3 writes exactly ONE new version carrying both changes', async () => {
    mocks.getLensReviewRun.mockResolvedValue(
      run([
        finding({ id: 'a', outcome: 'accepted' }),
        finding({
          id: 'b',
          outcome: 'accepted',
          evidence: [{ source: 'master_lens', quote: 'Be authentic and write with real energy.' }],
          proposedRewrite: 'Open on the number that moved.',
        }),
        finding({ id: 'c', outcome: 'rejected' }),
      ]),
    )
    const r = await applyLensReview(makeClient(), PARAMS)

    expect(r.status).toBe('ok')
    if (r.status !== 'ok') return
    expect(r.applied).toBe(2)
    expect(mocks.saveMasterLens).toHaveBeenCalledTimes(1)

    const saved = mocks.saveMasterLens.mock.calls[0][1].masterLensMd as string
    expect(saved).toContain('Write in the first person plural.')
    expect(saved).toContain('Open on the number that moved.')
    // The rejected card changed nothing.
    expect(saved).toContain('the story, always.')
  })

  it('an accept-with-edit stores the OPERATOR’s wording, not the model’s', async () => {
    mocks.getLensReviewRun.mockResolvedValue(
      run([finding({ outcome: 'accepted_edited', editedRewrite: 'Use "we" throughout.' })]),
    )
    await applyLensReview(makeClient(), PARAMS)
    const saved = mocks.saveMasterLens.mock.calls[0][1].masterLensMd as string
    expect(saved).toContain('Use "we" throughout.')
    expect(saved).not.toContain('Write in the first person plural.')
  })

  it('all rejected → no version written, and the walk-through still closes', async () => {
    mocks.getLensReviewRun.mockResolvedValue(run([finding({ outcome: 'rejected' })]))
    const c = makeClient()
    const r = await applyLensReview(c, PARAMS)

    expect(r.status).toBe('nothing_to_apply')
    expect(mocks.saveMasterLens).not.toHaveBeenCalled()
    // Closed anyway: a finished review left open shows an in-progress badge forever.
    expect(c.ops[0].payload).toMatchObject({ applied_lens_version_id: null })
    expect((c.ops[0].payload as { walkthrough_finished_at: string }).walkthrough_finished_at)
      .toBeTruthy()
  })

  it('an undecided card REFUSES the apply rather than silently discarding it', async () => {
    // It used to answer `nothing_to_apply`, which stamps `walkthrough_finished_at` — and that stamp
    // locks every card (`locked={Boolean(run.walkthroughFinishedAt)}`, and the decision route
    // answers 409 `already_applied`). So finishing early did not merely skip the card, it made the
    // whole review permanently undecidable.
    const client = makeClient()
    mocks.getLensReviewRun.mockResolvedValue(run([finding({ outcome: null })]))
    const r = await applyLensReview(client, PARAMS)
    expect(r.status).toBe('undecided_findings')
    expect(r.status === 'undecided_findings' && r.undecided).toBe(1)
    expect(client.ops).toEqual([])
  })

  it('a review that is still RUNNING cannot close its own walk-through', async () => {
    // The workflow inserts findings after the run row exists. Applying in that window used to take
    // the empty-rewrites branch and lock a review whose cards had not been written yet.
    const client = makeClient()
    mocks.getLensReviewRun.mockResolvedValue(run([], { status: 'running' }))
    const r = await applyLensReview(client, PARAMS)
    expect(r.status).toBe('run_not_finished')
    expect(r.status === 'run_not_finished' && r.runStatus).toBe('running')
    expect(client.ops).toEqual([])
  })

  it('a FAILED review is not "nothing to apply" — that reads as a clean review', async () => {
    const client = makeClient()
    mocks.getLensReviewRun.mockResolvedValue(run([], { status: 'failed' }))
    const r = await applyLensReview(client, PARAMS)
    expect(r.status).toBe('run_not_finished')
    expect(client.ops).toEqual([])
  })

  it('an already-finished walk-through is refused rather than re-stamped', async () => {
    const client = makeClient()
    mocks.getLensReviewRun.mockResolvedValue(
      run([finding({ outcome: 'rejected' })], {
        walkthroughFinishedAt: '2026-08-25T01:00:00Z',
        appliedLensVersionId: 'lv-9',
      }),
    )
    const r = await applyLensReview(client, PARAMS)
    expect(r.status).toBe('already_finished')
    expect(client.ops).toEqual([])
  })
})

describe('the lens must not have moved (KTD10)', () => {
  it('reports lens_changed and writes NOTHING when the current version is a different row', async () => {
    mocks.getLensReviewRun.mockResolvedValue(run([finding({ outcome: 'accepted' })]))
    mocks.getCurrentLensVersion.mockResolvedValue({
      lensId: LENS,
      versionId: 'lv-OTHER',
      versionNumber: 5,
      jsonPayload: { master_lens_md: MD },
    })
    const c = makeClient()
    const r = await applyLensReview(c, PARAMS)

    expect(r.status).toBe('lens_changed')
    expect(mocks.saveMasterLens).not.toHaveBeenCalled()
    // Not even the walk-through is closed — the operator has to re-run, and a closed run would
    // hide the findings they still need.
    expect(c.ops).toHaveLength(0)
  })

  it('compares by version IDENTITY, not by number', async () => {
    // Same number, different row — a regenerate can produce exactly this.
    mocks.getLensReviewRun.mockResolvedValue(run([finding({ outcome: 'accepted' })]))
    mocks.getCurrentLensVersion.mockResolvedValue({
      lensId: LENS,
      versionId: 'lv-DIFFERENT',
      versionNumber: 4,
      jsonPayload: { master_lens_md: MD },
    })
    expect((await applyLensReview(makeClient(), PARAMS)).status).toBe('lens_changed')
  })

  it('a stale answer from the RPC is surfaced as lens_changed, not as a crash', async () => {
    mocks.getLensReviewRun.mockResolvedValue(run([finding({ outcome: 'accepted' })]))
    mocks.saveMasterLens.mockResolvedValue({ status: 'stale', currentVersion: 9 })
    const r = await applyLensReview(makeClient(), PARAMS)
    expect(r).toMatchObject({ status: 'lens_changed', currentVersion: 9 })
  })

  it('a rewrite whose passage vanished writes nothing and names the card', async () => {
    mocks.getLensReviewRun.mockResolvedValue(
      run([finding({ id: 'gone', evidence: [{ source: 'master_lens', quote: 'Not in the lens.' }], outcome: 'accepted' })]),
    )
    const r = await applyLensReview(makeClient(), PARAMS)
    expect(r).toMatchObject({ status: 'passage_missing', findingId: 'gone' })
    expect(mocks.saveMasterLens).not.toHaveBeenCalled()
  })

  it('a rewrite that breaks the lens structure writes nothing and names the sections', async () => {
    mocks.getLensReviewRun.mockResolvedValue(run([finding({ outcome: 'accepted' })]))
    mocks.saveMasterLens.mockResolvedValue({ status: 'validation_error', missing: ['## Voice'] })
    const r = await applyLensReview(makeClient(), PARAMS)
    expect(r).toMatchObject({ status: 'invalid_result', missing: ['## Voice'] })
  })
})

describe('AE8 / R24 — the apply never promotes and never unlocks', () => {
  it('inherits is_definitive from the replaced version rather than setting it', async () => {
    // The RPC carries `is_definitive` across. An onboarded client's writer reads the new version
    // immediately; an onboarding client's stays a draft the AM promotes.
    mocks.getLensReviewRun.mockResolvedValue(run([finding({ outcome: 'accepted' })]))
    mocks.saveMasterLens.mockResolvedValue({
      status: 'ok', versionId: 'lv-2', versionNumber: 5, masterLensMd: '', isDefinitive: false,
    })
    const r = await applyLensReview(makeClient(), PARAMS)
    expect(r).toMatchObject({ status: 'ok', isDefinitive: false })
  })

  it('touches only lens_review_runs — never client_workspaces', async () => {
    // `onboarding_status` is not this path's business (R24). A write here would let a lens review
    // take a client live.
    mocks.getLensReviewRun.mockResolvedValue(run([finding({ outcome: 'accepted' })]))
    const c = makeClient()
    await applyLensReview(c, PARAMS)
    expect(c.ops.map((o) => o.table)).toEqual(['lens_review_runs'])
  })

  it('records which version the review produced', async () => {
    mocks.getLensReviewRun.mockResolvedValue(run([finding({ outcome: 'accepted' })]))
    const c = makeClient()
    await applyLensReview(c, PARAMS)
    expect(c.ops[0].payload).toMatchObject({ applied_lens_version_id: 'lv-2' })
  })

  it('a missing run is reported, not invented', async () => {
    mocks.getLensReviewRun.mockResolvedValue(null)
    expect((await applyLensReview(makeClient(), PARAMS)).status).toBe('run_not_found')
  })
})

describe('rewritesToApply', () => {
  it('ignores a finding with no rewrite, even when accepted', () => {
    // "Accept" on an advisory card means "noted", not "edit my lens to say nothing".
    expect(rewritesToApply([finding({ outcome: 'accepted', proposedRewrite: null })] as never)).toEqual([])
  })

  it('ignores an accepted_edited card whose wording was never typed', () => {
    expect(
      rewritesToApply([finding({ outcome: 'accepted_edited', editedRewrite: null })] as never),
    ).toEqual([])
  })

  it('ignores a finding whose first quote is not from the lens', () => {
    expect(
      rewritesToApply([
        finding({ outcome: 'accepted', evidence: [{ source: 'sample_lens', quote: 'x' }] }),
      ] as never),
    ).toEqual([])
  })
})

describe('applyRewrites', () => {
  it('matches a quote that spans a line break in the source', () => {
    // The evidence check normalises whitespace, so the apply must find it the same way or an
    // accepted card reports its own passage missing.
    const { markdown, missing } = applyRewrites(MD, [
      {
        findingId: 'x',
        target: 'The publication speaks from outside the story, always.',
        replacement: 'We speak from inside the story.',
      },
    ])
    expect(missing).toBeNull()
    expect(markdown).toContain('We speak from inside the story.')
    expect(markdown).not.toContain('speaks from outside')
  })

  it('preserves the text around the replaced span exactly', () => {
    const { markdown } = applyRewrites(MD, [
      { findingId: 'x', target: 'Never use the first person.', replacement: 'Use "we".' },
    ])
    expect(markdown).toContain('# House Lens')
    expect(markdown).toContain('## Tone')
    expect(markdown.startsWith('# House Lens')).toBe(true)
  })

  it('replaces a repeated phrase ONCE', () => {
    // Twice in a lens is two different passages; rewriting both from one card edits something the
    // operator never saw.
    const doc = 'Be brief. Then more. Be brief.'
    const { markdown } = applyRewrites(doc, [
      { findingId: 'x', target: 'Be brief.', replacement: 'Keep it under 300 words.' },
    ])
    expect(markdown).toBe('Keep it under 300 words. Then more. Be brief.')
  })

  it('returns the ORIGINAL document untouched when any target is missing', () => {
    const { markdown, missing } = applyRewrites(MD, [
      { findingId: 'ok', target: 'Never use the first person.', replacement: 'A' },
      { findingId: 'bad', target: 'nowhere in this document', replacement: 'B' },
    ])
    expect(missing).toBe('bad')
    expect(markdown).toBe(MD)
  })

  it('an empty target never matches', () => {
    const { missing } = applyRewrites(MD, [{ findingId: 'x', target: '   ', replacement: 'B' }])
    expect(missing).toBe('x')
  })
})
