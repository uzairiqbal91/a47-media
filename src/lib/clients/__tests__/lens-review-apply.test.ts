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
  promoteDraftAndRegen: vi.fn(),
}))
vi.mock('@/lib/clients/lens-review-reader', () => ({ getLensReviewRun: mocks.getLensReviewRun }))
vi.mock('@/lib/clients/master-lens-saver', () => ({ saveMasterLens: mocks.saveMasterLens }))
vi.mock('@/lib/clients/lens-draft-promotion', () => ({ promoteDraftAndRegen: mocks.promoteDraftAndRegen }))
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
function makeClient(opts: { onboardingStatus?: string } = {}) {
  const ops: Array<{ table: string; payload: unknown }> = []
  const client = {
    ops,
    from(table: string) {
      const b: Record<string, unknown> = {}
      // ENG-481 round 2 — the apply asks whether the workspace is live before promoting. A read,
      // never recorded in `ops`: the "touches only lens_review_runs" assertion is about WRITES.
      b.select = () => {
        const q: Record<string, unknown> = {}
        q.eq = () => q
        q.maybeSingle = async () => ({
          data: table === 'client_workspaces' ? { onboarding_status: opts.onboardingStatus ?? 'onboarding' } : null,
          error: null,
        })
        return q
      }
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

describe('AE8 / R24 — before go-live, the apply never promotes and never unlocks', () => {
  it('inherits is_definitive from the replaced version rather than setting it', async () => {
    // The RPC carries `is_definitive` across. An onboarding client's version stays a draft the AM
    // settles on screen 4; nothing here promotes.
    mocks.getLensReviewRun.mockResolvedValue(run([finding({ outcome: 'accepted' })]))
    mocks.saveMasterLens.mockResolvedValue({
      status: 'ok', versionId: 'lv-2', versionNumber: 5, masterLensMd: '', isDefinitive: false,
    })
    const r = await applyLensReview(makeClient(), PARAMS)
    expect(r).toMatchObject({ status: 'ok', isDefinitive: false, promotion: null })
    expect(mocks.promoteDraftAndRegen).not.toHaveBeenCalled()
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

/**
 * ENG-469 — a finding that names two Lens passages must change both.
 *
 * Before this, `proposedRewrite` replaced `evidence[0]` and nothing else. On Daman Markets
 * 2026-08-31 an operator accepted all six findings and FOUR left their second cited passage
 * untouched, while the card reported `accepted`. One survivor still told the writer to end articles
 * with a source list — an instruction that gets the piece DISCARDED.
 *
 * A `self_contradiction` is defined as two passages that cannot both be followed. Rewriting one and
 * closing the card was, by that definition, half a fix the operator had no way to see.
 */
describe('ENG-469 · per-passage rewrites', () => {
  const twoPassage = (over: Record<string, unknown> = {}) =>
    finding({
      outcome: 'accepted',
      evidence: [
        { source: 'master_lens', quote: 'Never use the first person.' },
        { source: 'master_lens', quote: 'Be authentic and write with real energy.', rewrite: 'Name the mechanism before the consequence.' },
      ],
      ...over,
    })

  it('rewrites the second nominated passage as well as the first', () => {
    const out = rewritesToApply([twoPassage()] as never)
    expect(out).toHaveLength(2)
    expect(out[1]).toMatchObject({
      target: 'Be authentic and write with real energy.',
      replacement: 'Name the mechanism before the consequence.',
    })
  })

  it('both passages actually change in the document', () => {
    const { markdown, missing } = applyRewrites(MD, rewritesToApply([twoPassage()] as never))
    expect(missing).toBeNull()
    expect(markdown).not.toContain('Never use the first person.')
    expect(markdown).not.toContain('Be authentic and write with real energy.')
    expect(markdown).toContain('Name the mechanism before the consequence.')
  })

  it('ignores a rewrite attached to a source that is not the lens', () => {
    // The guideline, samples and interview are the publisher's own material. The apply path only
    // ever writes the lens, so a rewrite aimed elsewhere must not become an edit.
    const out = rewritesToApply([
      twoPassage({
        evidence: [
          { source: 'master_lens', quote: 'Never use the first person.' },
          { source: 'editorial_guideline', quote: 'a rule', rewrite: 'NOT OURS TO WRITE' },
        ],
      }),
    ] as never)
    expect(out).toHaveLength(1)
    expect(out.some((r) => r.replacement === 'NOT OURS TO WRITE')).toBe(false)
  })

  it('an ADVISORY finding still edits nothing, even when a later passage carries a rewrite', () => {
    // A card with no finding-level rewrite is "noted", not applied. It must stay advisory WHOLE —
    // half-applying it would edit a client's lens off a decision the operator never made.
    const out = rewritesToApply([
      twoPassage({ proposedRewrite: null, editedRewrite: null }),
    ] as never)
    expect(out).toHaveLength(0)
  })

  it('the operator edit governs the first passage, the model still supplies the second', () => {
    const out = rewritesToApply([
      twoPassage({ outcome: 'accepted_edited', editedRewrite: 'THE OPERATOR WORDING' }),
    ] as never)
    expect(out[0].replacement).toBe('THE OPERATOR WORDING')
    expect(out[1].replacement).toBe('Name the mechanism before the consequence.')
  })

  it('a rejected finding contributes nothing', () => {
    expect(rewritesToApply([twoPassage({ outcome: 'rejected' })] as never)).toHaveLength(0)
  })

  /**
   * The shape a residue WARNING would have fired on, measured before shipping.
   *
   * A first cut of ENG-469 also reported every cited-but-not-rewritten lens passage. Two real
   * Opus 5 reviews of Daman's lens (v3 and v5) found 6 of 6 of them were correct BY DESIGN: for a
   * `self_contradiction` the second quote is the rule being BROKEN, and it is meant to survive.
   * Three were literally the corrected rules — "No sentence exceeds 20 words.", "Do not write out a
   * source list at the end…". Warning about those tells an operator their lens is inconsistent
   * because it contains the right rule.
   *
   * So the absence of a `rewrite` is not residue. It is the model saying "this passage is fine",
   * and it must produce no edit and no alarm.
   */
  it('a passage cited as the rule being BROKEN is left alone, and is not an edit', () => {
    const out = rewritesToApply([
      twoPassage({
        evidence: [
          { source: 'master_lens', quote: 'Never use the first person.' },
          // no `rewrite` — this is the rule the first passage breaks, and it stays
          { source: 'master_lens', quote: 'Be authentic and write with real energy.' },
        ],
      }),
    ] as never)
    expect(out).toHaveLength(1)
    expect(out[0].target).toBe('Never use the first person.')
  })

  it('leaves that passage in the document', () => {
    const { markdown, missing } = applyRewrites(MD, rewritesToApply([
      twoPassage({
        evidence: [
          { source: 'master_lens', quote: 'Never use the first person.' },
          { source: 'master_lens', quote: 'Be authentic and write with real energy.' },
        ],
      }),
    ] as never))
    expect(missing).toBeNull()
    expect(markdown).toContain('Be authentic and write with real energy.')
  })
})


/**
 * ENG-469 turned one rewrite per finding into several, and several rewrites against ONE document
 * can collide. Both cases below were caught in review of #755 and reproduced against the real code:
 * the first silently corrupted the lens, the second made an already-decided review permanently
 * un-appliable.
 */
describe('ENG-469 · rewrites that collide with each other', () => {
  /**
   * The lens states a rule in two places — the shape the prompt explicitly asks the model to find,
   * and the shape that broke. `proposedRewrite` makes the first passage agree with the second, so
   * the replacement text IS the second passage, word for word.
   */
  const CONTRADICTION = `# Lens

Articles end with numbered source lists, not engagement prompts.

## House rules

Do not write out a source list at the end of the article.
`

  const collidingFinding = finding({
    outcome: 'accepted',
    proposedRewrite: 'Do not write out a source list at the end of the article.',
    evidence: [
      { source: 'master_lens', quote: 'Articles end with numbered source lists, not engagement prompts.' },
      {
        source: 'master_lens',
        quote: 'Do not write out a source list at the end of the article.',
        rewrite: 'End with the story itself.',
      },
    ],
  })

  it('a secondary rewrite never lands on text the primary rewrite just inserted', () => {
    const { markdown, missing } = applyRewrites(
      CONTRADICTION,
      rewritesToApply([collidingFinding] as never),
    )
    expect(missing).toBeNull()

    // Searching the MUTATING document found the freshly inserted copy first: the primary
    // replacement was overwritten, the house rule was left untouched, and this returned `ok`.
    const lines = markdown.split('\n').filter((l) => l.trim() !== '')
    expect(lines[1]).toBe('Do not write out a source list at the end of the article.')
    expect(lines[3]).toBe('End with the story itself.')

    // The passage the operator approved a change to must not survive.
    expect(markdown).not.toContain('Articles end with numbered source lists')
  })

  it('the same passage cited twice drops the duplicate instead of refusing the whole apply', () => {
    const dup = finding({
      outcome: 'accepted',
      proposedRewrite: 'NEW WORDING.',
      evidence: [
        { source: 'master_lens', quote: 'Do not write out a source list at the end of the article.' },
        {
          source: 'master_lens',
          quote: 'Do not write out a source list at the end of the article.',
          rewrite: 'ALSO NEW.',
        },
      ],
    })
    const { markdown, missing } = applyRewrites(CONTRADICTION, rewritesToApply([dup] as never))

    // `missing` here bricks the review: every card is decided, so the retry reproduces forever.
    expect(missing).toBeNull()
    // The finding-level rewrite — the one the operator's edit box governs — is the claim that wins.
    expect(markdown).toContain('NEW WORDING.')
    expect(markdown).not.toContain('ALSO NEW.')
  })

  it('a passage genuinely absent from the lens still refuses the whole apply', () => {
    const { markdown, missing } = applyRewrites(CONTRADICTION, [
      { findingId: 'f-absent', target: 'a sentence this lens has never contained', replacement: 'x' },
    ])
    expect(missing).toBe('f-absent')
    expect(markdown).toBe(CONTRADICTION)
  })

  it('two findings quoting one repeated line still edit one occurrence each', () => {
    const repeated = '# Lens\n\nKeep it short.\n\n## Also\n\nKeep it short.\n'
    const { markdown, missing } = applyRewrites(repeated, [
      { findingId: 'a', target: 'Keep it short.', replacement: 'FIRST.' },
      { findingId: 'b', target: 'Keep it short.', replacement: 'SECOND.' },
    ])
    expect(missing).toBeNull()
    expect(markdown).toContain('FIRST.')
    expect(markdown).toContain('SECOND.')
    expect(markdown).not.toContain('Keep it short.')
  })
})

describe('ENG-481 round 2 — on a LIVE workspace, applying the review is what puts the draft in front of the writer', () => {
  it('promotes the version the apply just wrote — never the pre-save one — and reports it', async () => {
    mocks.getLensReviewRun.mockResolvedValue(run([finding({ outcome: 'accepted' })]))
    mocks.saveMasterLens.mockResolvedValue({
      status: 'ok', versionId: 'lv-2', versionNumber: 5, masterLensMd: '', isDefinitive: false,
    })
    mocks.promoteDraftAndRegen.mockResolvedValue({ status: 'promoted', regenStarted: true })
    const r = await applyLensReview(makeClient({ onboardingStatus: 'onboarded' }), PARAMS)
    expect(mocks.promoteDraftAndRegen).toHaveBeenCalledWith(
      expect.anything(),
      { workspaceId: WS, lensId: LENS, versionId: 'lv-2', actorUserId: 'user-1' },
    )
    expect(r).toMatchObject({ status: 'ok', isDefinitive: true, promotion: { status: 'promoted' } })
  })

  it('an all-rejected review is the clear path: the reviewed draft goes live as it stands', async () => {
    mocks.getLensReviewRun.mockResolvedValue(run([finding({ outcome: 'rejected' })]))
    mocks.promoteDraftAndRegen.mockResolvedValue({ status: 'promoted', regenStarted: true })
    const r = await applyLensReview(makeClient({ onboardingStatus: 'onboarded' }), PARAMS)
    expect(mocks.saveMasterLens).not.toHaveBeenCalled()
    expect(mocks.promoteDraftAndRegen).toHaveBeenCalledWith(
      expect.anything(),
      { workspaceId: WS, lensId: LENS, versionId: VER, actorUserId: 'user-1' },
    )
    expect(r).toMatchObject({ status: 'nothing_to_apply', promotion: { status: 'promoted' } })
  })

  it('a refused promotion is reported by name, never folded into ok', async () => {
    mocks.getLensReviewRun.mockResolvedValue(run([finding({ outcome: 'accepted' })]))
    mocks.promoteDraftAndRegen.mockResolvedValue({ status: 'no_am' })
    const r = await applyLensReview(makeClient({ onboardingStatus: 'onboarded' }), PARAMS)
    expect(r).toMatchObject({ status: 'ok', isDefinitive: true, promotion: { status: 'no_am' } })
  })
})
