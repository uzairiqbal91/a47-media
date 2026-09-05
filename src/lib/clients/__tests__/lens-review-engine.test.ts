/**
 * ENG-404 U12 — the Master Lens review (R20, R21, R24, R25; KD23; KTD10).
 *
 * The evidence check is what these tests are mostly about, because it is the only thing standing
 * between an operator and a card that quotes words nobody ever wrote. Four ways it could fail:
 *
 *   - too loose  → a fabricated quote is stored and reads as real
 *   - too strict → every long quote fails on line wrapping and the feature is a failure generator
 *   - wrong-source → a true quote under a false label sends the operator to edit a passage that
 *     does not exist in the document they open
 *   - partial     → one bad quote drops one finding and the rest of a degraded run looks clean
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const mocks = vi.hoisted(() => ({ callOpenRouter: vi.fn() }))
vi.mock('@/lib/ai', () => ({ callOpenRouter: mocks.callOpenRouter }))
vi.mock('@/lib/clients/lens-persistence', () => ({
  getCurrentLensVersion: vi.fn(async (_c: unknown, p: { lensType: string }) =>
    p.lensType === 'sample'
      ? { lensId: 'l-s', versionId: 'v-s', versionNumber: 1, jsonPayload: { sample_lens_md: SAMPLE_MD } }
      : { lensId: 'l-q', versionId: 'v-q', versionNumber: 1, jsonPayload: { qa_lens_md: QA_MD } },
  ),
}))
// ENG-391 — the guideline arrives through the resolver the WRITER uses, so the reviewer judges the
// string the writer is handed. Mocked at that seam rather than at the table for the same reason the
// real code calls it: a test that queried `editorial_guideline_versions` itself would prove the
// table can be read, not that this reads what production reads.
vi.mock('@/lib/brand/brand-identity', () => ({
  classifyEditorialGuidelineApproval: vi.fn(async () => ({
    state: 'approved',
    guideline: { versionId: 'g-1', markdown: GUIDELINE_MD },
  })),
}))

import {
  runLensReview,
  parseLensReviewFindings,
  validateLensReviewEvidence,
  renderInterviewAnswers,
  reapStaleLensReviews,
  deleteExpiredLensReviews,
  LENS_REVIEW_RETENTION_MONTHS,
  LensReviewParseError,
  LensReviewEvidenceError,
  LENS_REVIEW_MODEL,
  LENS_REVIEW_MAX_TOKENS,
  type LensReviewSourceTexts,
} from '@/lib/clients/lens-review-engine'
import { LENS_REVIEW_PROMPT } from '@/lib/ai/lens-prompts'

// The planted contradiction: "never use the first person" against "write as we". Both are ordinary
// sentences; only reading them together shows a writer cannot obey both.
const MASTER_MD = `# House Lens — Daman Markets

## Voice
Never use the first person. The publication speaks from outside the story.

## Register
Write as we — our readers expect a desk that stands behind its calls, and a sentence
that runs across a line break is normal in this document.

## Tone
Be authentic and write with real energy.
`
const SAMPLE_MD = `Their published pieces open with a market number, not a scene.`
const QA_MD = `The editorial team asked for short paragraphs and a named analyst in every piece.`

const WS = '11111111-1111-4111-8111-111111111111'
const LENS = '22222222-2222-4222-8222-222222222222'
const VERSION = '33333333-3333-4333-8333-333333333333'

const GUIDELINE_MD = `## 15. Recurring operational rules

Do not use overly technical language or jargon. Where jargon is necessary, explain it.`

const SOURCES: LensReviewSourceTexts = {
  master_lens: MASTER_MD,
  sample_lens: SAMPLE_MD,
  qa_lens: QA_MD,
  interview_answers: 'house_style: We never name a competitor.',
  editorial_guideline: GUIDELINE_MD,
}

/** Records every write so a test can prove a finding was NOT persisted. */
function makeClient(opts: { insertRunError?: { code?: string; message: string } } = {}) {
  const ops: Array<{ table: string; op: string; payload?: unknown }> = []
  const client = {
    ops,
    from(table: string) {
      const b: Record<string, unknown> = {}
      b.insert = (payload: unknown) => {
        ops.push({ table, op: 'insert', payload })
        const sel: Record<string, unknown> = {}
        sel.select = () => sel
        sel.single = async () =>
          table === 'lens_review_runs' && opts.insertRunError
            ? { data: null, error: opts.insertRunError }
            : { data: { id: 'run-1' }, error: null }
        // findings insert is awaited directly
        ;(sel as { then?: unknown }).then = (r: (v: unknown) => void) => r({ error: null })
        return sel
      }
      b.update = (payload: unknown) => {
        ops.push({ table, op: 'update', payload })
        const u: Record<string, unknown> = {}
        const chain = () => u
        u.eq = chain
        u.lt = chain
        u.select = async () => ({ data: [], error: null })
        // Awaited directly by the engine's completed/failed bookkeeping.
        u.then = (r?: (v: unknown) => void) => (r ? r({ data: [], error: null }) : undefined)
        return u
      }
      b.delete = () => {
        const d: Record<string, unknown> = {}
        d.lt = (col: string, val: unknown) => {
          ops.push({ table, op: 'delete', payload: { [col]: val } })
          return d
        }
        d.select = async () => ({ data: [{ id: 'gone-1' }], error: null })
        return d
      }
      b.select = () => {
        const s: Record<string, unknown> = {}
        const chain = () => s
        s.eq = chain
        s.is = chain
        s.order = chain
        s.limit = chain
        s.maybeSingle = async () => ({ data: { captured_answers: { house_style: 'We never name a competitor.' } }, error: null })
        return s
      }
      return b
    },
  }
  // The engine takes a SupabaseClient; this stub implements only the handful of builder methods it
  // touches, and keeps `ops` visible so a test can assert what was NOT written.
  return client as unknown as SupabaseClient & { ops: typeof ops; from: typeof client.from }
}

const findingsInsert = (c: ReturnType<typeof makeClient>) =>
  c.ops.filter((o) => o.table === 'lens_review_findings' && o.op === 'insert')

const runUpdates = (c: ReturnType<typeof makeClient>) =>
  c.ops.filter((o) => o.table === 'lens_review_runs' && o.op === 'update')

function modelReturns(findings: unknown) {
  mocks.callOpenRouter.mockResolvedValue(JSON.stringify({ findings }))
}

const REVIEW = { workspaceId: WS, lensId: LENS, lensVersionId: VERSION, masterLensMarkdown: MASTER_MD, trigger: 'auto' as const }

beforeEach(() => vi.clearAllMocks())

describe('a real finding survives end to end', () => {
  it('stores a self-contradiction whose evidence quotes BOTH passages', async () => {
    modelReturns([
      {
        category: 'self_contradiction',
        summary: 'The Lens forbids the first person and then requires it.',
        evidence: [
          { source: 'master_lens', quote: 'Never use the first person.' },
          { source: 'master_lens', quote: 'Write as we' },
        ],
        proposedRewrite: 'Write in the first person plural ("we") throughout.',
      },
    ])
    const c = makeClient()
    const r = await runLensReview(c, REVIEW)

    expect(r.status).toBe('ok')
    if (r.status !== 'ok') return
    expect(r.findings[0].evidence).toHaveLength(2)
    expect(findingsInsert(c)).toHaveLength(1)
    expect(runUpdates(c)[0].payload).toMatchObject({ status: 'completed' })
  })

  it('runs on Opus 5 (KD23)', async () => {
    modelReturns([])
    await runLensReview(makeClient(), REVIEW)
    expect(mocks.callOpenRouter).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      expect.objectContaining({ model: LENS_REVIEW_MODEL, temperature: 0 }),
    )
  })

  it('records the run BEFORE calling the model, so a crash leaves a reapable row', async () => {
    // If the row were written on success only, a worker that died mid-review would be
    // indistinguishable from one that never started, and R25's badge would show nothing.
    const order: string[] = []
    mocks.callOpenRouter.mockImplementation(async () => {
      order.push('model')
      return JSON.stringify({ findings: [] })
    })
    const c = makeClient()
    const origFrom = c.from.bind(c)
    ;(c as { from: unknown }).from = (t: string) => {
      if (t === 'lens_review_runs') order.push('run-row')
      return origFrom(t)
    }
    await runLensReview(c, REVIEW)
    expect(order[0]).toBe('run-row')
    expect(order).toContain('model')
    expect(order.indexOf('run-row')).toBeLessThan(order.indexOf('model'))
  })

  it('an empty result completes cleanly and writes no findings', async () => {
    modelReturns([])
    const c = makeClient()
    const r = await runLensReview(c, REVIEW)
    expect(r.status).toBe('ok')
    expect(findingsInsert(c)).toHaveLength(0)
    expect(runUpdates(c)[0].payload).toMatchObject({ status: 'completed' })
  })
})

describe('a fabricated quote discards the WHOLE run', () => {
  it('persists nothing when one quote appears in no source', async () => {
    modelReturns([
      {
        category: 'too_vague',
        summary: 'real one',
        evidence: [{ source: 'master_lens', quote: 'Be authentic and write with real energy.' }],
        proposedRewrite: null,
      },
      {
        category: 'self_contradiction',
        summary: 'invented one',
        evidence: [{ source: 'master_lens', quote: 'Always lead with a quotation from a minister.' }],
        proposedRewrite: null,
      },
    ])
    const c = makeClient()
    const r = await runLensReview(c, REVIEW)

    expect(r.status).toBe('failed')
    // The GOOD finding is gone too. A model that fabricated one quote was not reliably reading the
    // document for the others.
    expect(findingsInsert(c)).toHaveLength(0)
    expect(runUpdates(c)[0].payload).toMatchObject({ status: 'failed' })
  })

  it('a true quote attributed to the WRONG source fails', () => {
    // Reads as correct and sends the operator to edit a passage that is not in the document they
    // open. Worse than a fabrication, which at least looks wrong when checked.
    expect(() =>
      validateLensReviewEvidence(
        [{ category: 'sample_disproves', summary: 's', evidence: [{ source: 'master_lens', quote: SAMPLE_MD }], proposedRewrite: null }],
        SOURCES,
      ),
    ).toThrow(LensReviewEvidenceError)
  })
})

describe('what "verbatim" means', () => {
  const check = (quote: string, source: keyof LensReviewSourceTexts = 'master_lens') =>
    validateLensReviewEvidence(
      [{ category: 'too_vague', summary: 's', evidence: [{ source, quote }], proposedRewrite: null }],
      SOURCES,
    )

  it('a quote spanning a line break matches — that difference carries no meaning', () => {
    // The source wraps between "sentence" and "that". A model quoting it correctly sends a space.
    expect(() => check('our readers expect a desk that stands behind its calls, and a sentence that runs across a line break is normal')).not.toThrow()
  })

  it('a changed WORD does not match', () => {
    expect(() => check('Never use the first person voice.')).toThrow(LensReviewEvidenceError)
  })

  it('changed CASE does not match', () => {
    expect(() => check('never use the first person.')).toThrow(LensReviewEvidenceError)
  })

  it('changed PUNCTUATION does not match', () => {
    expect(() => check('Never use the first person')).not.toThrow() // a shorter true span is fine
    expect(() => check('Never, use the first person.')).toThrow(LensReviewEvidenceError)
  })

  it('an ellipsis-stitched quote does not match', () => {
    expect(() => check('Never use the first person… Write as we')).toThrow(LensReviewEvidenceError)
  })

  it('an empty quote never matches, even against an empty source', () => {
    // `''.includes('')` is true — the one input that would make the check vacuous.
    expect(() =>
      validateLensReviewEvidence(
        [{ category: 'too_vague', summary: 's', evidence: [{ source: 'master_lens', quote: '   ' }], proposedRewrite: null }],
        { ...SOURCES, master_lens: '' },
      ),
    ).toThrow(LensReviewEvidenceError)
  })
})

describe('the parser never salvages', () => {
  const cases: Array<[string, string]> = [
    ['not JSON at all', 'here are your findings:'],
    ['no findings array', '{"result":"ok"}'],
    ['an unknown category', '{"findings":[{"category":"style_nit","summary":"s","evidence":[{"source":"master_lens","quote":"x"}]}]}'],
    ['an unknown source', '{"findings":[{"category":"too_vague","summary":"s","evidence":[{"source":"the_web","quote":"x"}]}]}'],
    ['a finding with no evidence', '{"findings":[{"category":"too_vague","summary":"s","evidence":[]}]}'],
    ['a finding with no summary', '{"findings":[{"category":"too_vague","summary":"","evidence":[{"source":"master_lens","quote":"x"}]}]}'],
  ]
  for (const [name, raw] of cases) {
    it(`rejects ${name}`, () => {
      expect(() => parseLensReviewFindings(raw)).toThrow(LensReviewParseError)
    })
  }

  it('a NULL response says WHY, instead of throwing a TypeError', () => {
    // OpenRouter answers 200 with `message.content: null` when a reasoning model spends its whole
    // budget thinking (ENG-271). Reaching `.trim()` on that threw "Cannot read properties of null
    // (reading 'trim')", which got stored as the run's failure reason — a stack-trace fragment that
    // tells an operator nothing and reads like a code fault rather than a budget one.
    // Hit live on prod 2026-08-25 at maxTokens 8,192.
    expect(() => parseLensReviewFindings(null)).toThrow(LensReviewParseError)
    expect(() => parseLensReviewFindings(null)).toThrow(/token budget/)
  })

  it('the token ceiling is sized above the model’s THINKING, not its answer', () => {
    // Measured on a real lens: the answer is ~2k chars but Opus 5 burns ~12.4k completion tokens
    // getting there, and `max_tokens` bounds reasoning + content. A ceiling sized from the output
    // returns null content. Pinned so nobody "optimises" it back toward the answer size.
    expect(LENS_REVIEW_MAX_TOKENS).toBeGreaterThanOrEqual(24_000)
  })

  it('tolerates a ```json fence — that is packaging, not content', () => {
    const f = parseLensReviewFindings('```json\n{"findings":[]}\n```')
    expect(f).toEqual([])
  })

  it('a malformed response persists no findings and fails the run', async () => {
    mocks.callOpenRouter.mockResolvedValue('I reviewed the lens and found three problems.')
    const c = makeClient()
    const r = await runLensReview(c, REVIEW)
    expect(r.status).toBe('failed')
    expect(findingsInsert(c)).toHaveLength(0)
  })

  it('rejects a rewrite whose first quote is not from the lens', () => {
    // U13 substitutes the rewrite for evidence[0] in the lens markdown, so evidence[0] decides
    // which of the client's words get overwritten. Inferring it at apply time would be a guess
    // about a destructive edit — and for a self_contradiction (two lens passages, one rewrite) a
    // coin flip. The run fails instead of reaching an operator with an apply button that would do
    // the wrong thing.
    expect(() =>
      parseLensReviewFindings(
        '{"findings":[{"category":"sample_disproves","summary":"s","proposedRewrite":"new text",'
        + '"evidence":[{"source":"sample_lens","quote":"x"},'
        + '{"source":"master_lens","quote":"y"}]}]}',
      ),
    ).toThrow(LensReviewParseError)
  })

  it('allows a NON-lens first quote when there is no rewrite to apply', () => {
    // An advisory card with nothing to substitute is still worth showing.
    const [f] = parseLensReviewFindings(
      '{"findings":[{"category":"sample_disproves","summary":"s","proposedRewrite":null,'
      + '"evidence":[{"source":"sample_lens","quote":"x"}]}]}',
    )
    expect(f.proposedRewrite).toBeNull()
  })

  it('a missing proposedRewrite becomes null, not the string "undefined"', () => {
    const [f] = parseLensReviewFindings(
      '{"findings":[{"category":"too_vague","summary":"s","evidence":[{"source":"master_lens","quote":"x"}]}]}',
    )
    expect(f.proposedRewrite).toBeNull()
  })
})

describe('failure is recorded, never propagated (R24)', () => {
  it('a model error marks the run failed and returns rather than throwing', async () => {
    mocks.callOpenRouter.mockRejectedValue(new Error('OpenRouter 503'))
    const c = makeClient()
    const r = await runLensReview(c, REVIEW)
    expect(r.status).toBe('failed')
    if (r.status !== 'failed') return
    expect(r.reason).toContain('503')
    expect(runUpdates(c)[0].payload).toMatchObject({ status: 'failed' })
  })

  it('a failed run always names a reason — the DB CHECK requires it', async () => {
    mocks.callOpenRouter.mockRejectedValue(new Error('boom'))
    const c = makeClient()
    await runLensReview(c, REVIEW)
    const payload = runUpdates(c)[0].payload as { failure_reason?: string }
    expect(payload.failure_reason).toBeTruthy()
  })

  it('a second review of the same lens is reported as already running, not as an error', async () => {
    modelReturns([])
    const c = makeClient({ insertRunError: { code: '23505', message: 'duplicate key' } })
    expect((await runLensReview(c, REVIEW)).status).toBe('already_running')
    expect(mocks.callOpenRouter).not.toHaveBeenCalled()
  })

  it('an empty Master Lens is refused before a run row is written', async () => {
    const c = makeClient()
    const r = await runLensReview(c, { ...REVIEW, masterLensMarkdown: '   ' })
    expect(r.status).toBe('no_master_lens')
    expect(c.ops).toHaveLength(0)
  })
})

describe('interview answers render stably', () => {
  it('renders what the checker will search', () => {
    expect(renderInterviewAnswers({ a: 'one', b: ['x', 'y'] })).toBe('a: one\nb: x; y')
  })
  it('skips empties rather than rendering blank lines', () => {
    expect(renderInterviewAnswers({ a: 'one', b: '', c: null })).toBe('a: one')
  })
  it('a missing interview is an empty string, not a throw', () => {
    expect(renderInterviewAnswers(null)).toBe('')
    expect(renderInterviewAnswers('nonsense')).toBe('')
  })
})

describe('the stale reaper (R25)', () => {
  it('fails runs older than the cutoff and names why', async () => {
    const c = makeClient()
    await reapStaleLensReviews(c, { now: new Date('2026-08-25T12:00:00Z') })
    const payload = runUpdates(c)[0].payload as { status: string; failure_reason: string }
    expect(payload.status).toBe('failed')
    expect(payload.failure_reason).toMatch(/did not finish/)
  })
})

describe('retention (KD22)', () => {
  it('deletes runs older than twelve months and reports the count', async () => {
    const c = makeClient()
    const removed = await deleteExpiredLensReviews(c, { now: new Date('2026-08-25T00:00:00Z') })
    expect(removed).toBe(1)
    const cut = c.ops.find((o) => o.op === 'delete')?.payload as { started_at: string }
    expect(cut.started_at).toBe('2025-08-25T00:00:00.000Z')
  })

  it('rolls the month back rather than subtracting 365 days', async () => {
    // A leap year makes "365 days" and "twelve months" disagree, and the window an operator was
    // told about is the one in months.
    const c = makeClient()
    await deleteExpiredLensReviews(c, { now: new Date('2028-03-01T00:00:00Z') })
    const cut = c.ops.find((o) => o.op === 'delete')?.payload as { started_at: string }
    expect(cut.started_at).toBe('2027-03-01T00:00:00.000Z')
  })

  it('the retention window is twelve months', () => {
    expect(LENS_REVIEW_RETENTION_MONTHS).toBe(12)
  })
})

/**
 * ENG-391 — the fifth source and the fifth category.
 *
 * The reviewer's four original sources are all descriptions of the client's VOICE, so it could find
 * a Lens arguing with itself but never a Lens arguing with the client's operational RULES — which
 * live in a different document, written by a different author, and handed to the writer alongside
 * the Lens on every run.
 *
 * Daman Markets is the live case these tests are shaped from: guideline §15 says explain jargon for
 * a beginner-level reader, the Master Lens names five terms to leave undefined. Each document is
 * reasonable on its own. That is exactly why nothing caught it.
 */
describe('ENG-391 · guideline_conflict', () => {
  beforeEach(() => vi.clearAllMocks())

  it('hands the model the editorial guideline as a labelled block', async () => {
    modelReturns([])
    await runLensReview(makeClient(), REVIEW)
    const userPrompt = mocks.callOpenRouter.mock.calls[0][1] as string
    expect(userPrompt).toContain('<editorial_guideline>')
    expect(userPrompt).toContain('</editorial_guideline>')
    // The guideline's CONTENT, not just the tag: an empty labelled block would satisfy a tag-only
    // assertion while showing the reviewer nothing to find a conflict against.
    expect(userPrompt).toContain('Do not use overly technical language or jargon')
  })

  it('reads the guideline through the resolver the writer uses, not a second query', async () => {
    // ENG-170 is the recorded case of a writer and a gate reading two derivations of one document
    // and silently disagreeing. The reviewer must judge the string the writer is handed.
    const { classifyEditorialGuidelineApproval } = await import('@/lib/brand/brand-identity')
    modelReturns([])
    await runLensReview(makeClient(), REVIEW)
    expect(classifyEditorialGuidelineApproval).toHaveBeenCalledWith(REVIEW.workspaceId, expect.anything())
  })

  it('stores a conflict quoting BOTH documents', async () => {
    modelReturns([
      {
        category: 'guideline_conflict',
        summary: 'The guideline asks for jargon to be explained; the Lens says to leave it undefined.',
        evidence: [
          { source: 'master_lens', quote: 'Never use the first person.' },
          { source: 'editorial_guideline', quote: 'Do not use overly technical language or jargon' },
        ],
        proposedRewrite: 'Explain any specialist term on first use.',
      },
    ])
    const c = makeClient()
    const r = await runLensReview(c, REVIEW)
    expect(r.status).toBe('ok')
    const rows = findingsInsert(c)[0].payload as Array<{ category: string; evidence: unknown[] }>
    expect(rows).toHaveLength(1)
    expect(rows[0].category).toBe('guideline_conflict')
    // Both documents, not just the Lens — a conflict quoting one side is not a conflict.
    expect(rows[0].evidence).toHaveLength(2)
  })

  it('fails the whole run on a quote the guideline does not contain', async () => {
    // The same rule the other four sources get. A fabricated guideline quote is the most costly
    // kind here: it reads as the CLIENT's own words, so an operator has no reason to doubt it.
    modelReturns([
      {
        category: 'guideline_conflict',
        summary: 'Invented rule.',
        evidence: [
          { source: 'master_lens', quote: 'Never use the first person.' },
          { source: 'editorial_guideline', quote: 'Always write at a fifth-grade reading level' },
        ],
        proposedRewrite: null,
      },
    ])
    const c = makeClient()
    const r = await runLensReview(c, REVIEW)
    expect(r.status).toBe('failed')
    expect(findingsInsert(c)).toHaveLength(0)
  })

  it('a quote real in the guideline but LABELLED master_lens still fails', async () => {
    // Wrong-source, the failure that reads as correct: the card would send an operator to edit a
    // Lens passage that does not exist.
    modelReturns([
      {
        category: 'guideline_conflict',
        summary: 'Mislabelled.',
        evidence: [{ source: 'master_lens', quote: 'Do not use overly technical language or jargon' }],
        proposedRewrite: null,
      },
    ])
    expect((await runLensReview(makeClient(), REVIEW)).status).toBe('failed')
  })

  it('refuses a rewrite aimed at the guideline instead of the Lens', async () => {
    // The apply path substitutes the rewrite for evidence[0]. For a guideline_conflict that must
    // never be the guideline: it is the client's own instruction, not our synthesis, and it is not
    // ours to overwrite. The engine's existing evidence[0] rule already carries this — asserted
    // here because THIS category is the one where a model is most tempted to break it.
    modelReturns([
      {
        category: 'guideline_conflict',
        summary: 'Proposes editing the client own rule.',
        evidence: [
          { source: 'editorial_guideline', quote: 'Do not use overly technical language or jargon' },
          { source: 'master_lens', quote: 'Never use the first person.' },
        ],
        proposedRewrite: 'Jargon is fine for this audience.',
      },
    ])
    const c = makeClient()
    const r = await runLensReview(c, REVIEW)
    expect(r.status).toBe('failed')
    if (r.status !== 'failed') return
    expect(r.reason).toMatch(/not master_lens/)
    expect(findingsInsert(c)).toHaveLength(0)
  })

  it('allows a null-rewrite conflict, so "this is the client\'s call" is reportable', async () => {
    modelReturns([
      {
        category: 'guideline_conflict',
        summary: 'The two documents disagree about the audience; only the client can settle it.',
        evidence: [
          { source: 'master_lens', quote: 'Never use the first person.' },
          { source: 'editorial_guideline', quote: 'Do not use overly technical language or jargon' },
        ],
        proposedRewrite: null,
      },
    ])
    const c = makeClient()
    expect((await runLensReview(c, REVIEW)).status).toBe('ok')
    expect(findingsInsert(c)).toHaveLength(1)
  })

  it('an absent guideline is an empty block, not a missing one', async () => {
    // Same reasoning the other four blocks carry: "the guideline says nothing about X" and "there
    // is no guideline" must not become the same input, or the reviewer reports conflicts against a
    // document that does not exist.
    const { classifyEditorialGuidelineApproval } = await import('@/lib/brand/brand-identity')
    vi.mocked(classifyEditorialGuidelineApproval).mockResolvedValueOnce({
      state: 'none', guideline: null,
    } as never)
    modelReturns([])
    await runLensReview(makeClient(), REVIEW)
    const userPrompt = mocks.callOpenRouter.mock.calls[0][1] as string
    expect(userPrompt).toContain('<editorial_guideline>')
    expect(userPrompt).toContain('(none supplied)')
  })
})

/**
 * ENG-469 — a finding may nominate MORE THAN ONE lens passage for rewriting.
 *
 * The parser is where this is made safe: a rewrite may only ever attach to a `master_lens` quote,
 * because the apply path writes the lens and nothing else. A rewrite aimed at the client's own
 * guideline, samples or interview is a model error that must FAIL rather than be dropped — dropping
 * it would leave an operator believing an edit applied when nothing could have.
 */
describe('ENG-469 · per-passage rewrites', () => {
  beforeEach(() => vi.clearAllMocks())

  const withEvidence = (evidence: unknown[]) => JSON.stringify({
    findings: [{
      category: 'self_contradiction',
      summary: 'two passages disagree',
      evidence,
      proposedRewrite: 'Write in the first person plural.',
    }],
  })

  it('accepts a rewrite on a second master_lens passage', () => {
    const parsed = parseLensReviewFindings(withEvidence([
      { source: 'master_lens', quote: 'Never use the first person.' },
      { source: 'master_lens', quote: 'Write as we', rewrite: 'Write as the publication' },
    ]))
    expect(parsed[0].evidence[1].rewrite).toBe('Write as the publication')
  })

  it('leaves rewrite ABSENT when the model did not supply one', () => {
    // Absent must stay absent rather than becoming '' or null: "this passage is fine" and "this
    // passage should become nothing" are different instructions about a client's document.
    const parsed = parseLensReviewFindings(withEvidence([
      { source: 'master_lens', quote: 'Never use the first person.' },
      { source: 'master_lens', quote: 'Write as we' },
    ]))
    expect(parsed[0].evidence[1].rewrite).toBeUndefined()
    expect('rewrite' in parsed[0].evidence[1]).toBe(false)
  })

  it('REJECTS a rewrite aimed at a document we may not edit', () => {
    expect(() => parseLensReviewFindings(withEvidence([
      { source: 'master_lens', quote: 'Never use the first person.' },
      { source: 'editorial_guideline', quote: 'their rule', rewrite: 'not ours to write' },
    ]))).toThrow(LensReviewParseError)
  })

  it('treats an explicit null as absent, because it fails the WHOLE run otherwise', () => {
    // A model told a field exists routinely emits `null` for the case it was told to omit, and null
    // means exactly what absence means. `LensReviewParseError` is caught by the runner and marks
    // the review `failed`, discarding every OTHER finding with it — so throwing here turned one
    // out-of-spec field into a wholesale loss of reviews that pass today.
    const parsed = parseLensReviewFindings(withEvidence([
      { source: 'master_lens', quote: 'Never use the first person.' },
      { source: 'master_lens', quote: 'Write as we', rewrite: null },
    ]))
    expect(parsed[0].evidence[1].rewrite).toBeUndefined()
    expect('rewrite' in parsed[0].evidence[1]).toBe(false)
  })

  it('a null rewrite on a NON-lens source is also just absent, not a rejection', () => {
    const parsed = parseLensReviewFindings(withEvidence([
      { source: 'master_lens', quote: 'Never use the first person.' },
      { source: 'editorial_guideline', quote: 'their rule', rewrite: null },
    ]))
    expect(parsed[0].evidence[1].rewrite).toBeUndefined()
  })

  it('REJECTS an empty rewrite rather than treating it as a deletion', () => {
    expect(() => parseLensReviewFindings(withEvidence([
      { source: 'master_lens', quote: 'Never use the first person.' },
      { source: 'master_lens', quote: 'Write as we', rewrite: '   ' },
    ]))).toThrow(LensReviewParseError)
  })

  it('tells the model how to nominate a second passage', () => {
    // The capability is worthless if the prompt never asks for it — the shipped default would stay
    // one-passage-per-finding forever and this whole change would be inert.
    expect(LENS_REVIEW_PROMPT).toContain('"rewrite"')
    expect(LENS_REVIEW_PROMPT).toMatch(/Only `master_lens` entries may carry a `rewrite`/)
  })
})
