/**
 * ENG-421 U2 — the onboarding chain's states, exercised against the real run-row bookkeeping.
 *
 * The generators are mocked (they are frontier-model calls, covered by their own suites), but
 * `onboarding-chain-runs.ts` is NOT: the fake client below enforces both partial unique indexes the
 * migration declares, because the idempotency this unit promises IS those indexes. A test that
 * asserted "we called `insert` once" would pass against a chain that bills two Master Lenses.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'

const generateSampleLensForClient = vi.fn()
const generateInterviewQuestions = vi.fn()
const generateQaLensForClient = vi.fn()
const generateMasterLensForClient = vi.fn()
const getCurrentLensVersion = vi.fn()
const getCurrentInterview = vi.fn()
const enqueueLensReview = vi.fn()
const enqueueGuidelineRegen = vi.fn()

vi.mock('@/lib/clients/sample-lens-generator', () => ({
  generateSampleLensForClient: (...a: unknown[]) => generateSampleLensForClient(...a),
}))
vi.mock('@/lib/clients/interview-question-generator', () => ({
  generateInterviewQuestions: (...a: unknown[]) => generateInterviewQuestions(...a),
}))
vi.mock('@/lib/clients/qa-lens-generator', () => ({
  generateQaLensForClient: (...a: unknown[]) => generateQaLensForClient(...a),
}))
vi.mock('@/lib/clients/master-lens-generator', () => ({
  generateMasterLensForClient: (...a: unknown[]) => generateMasterLensForClient(...a),
}))
vi.mock('@/lib/clients/lens-persistence', () => ({
  getCurrentLensVersion: (...a: unknown[]) => getCurrentLensVersion(...a),
}))
vi.mock('@/lib/clients/interview-persistence', () => ({
  getCurrentInterview: (...a: unknown[]) => getCurrentInterview(...a),
}))
vi.mock('@/lib/clients/enqueue-lens-review', () => ({
  enqueueLensReview: (...a: unknown[]) => enqueueLensReview(...a),
}))
vi.mock('@/lib/clients/enqueue-guideline-regen', () => ({
  enqueueGuidelineRegen: (...a: unknown[]) => enqueueGuidelineRegen(...a),
}))
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: async () => fakeClient,
}))

import { onboardingLensChainWorkflow } from '../onboarding-lens-chain'

const WS = '11111111-1111-4111-8111-111111111111'
const STAFF = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const INTERVIEW = '22222222-2222-4222-8222-222222222222'
const SAMPLE_VERSION = '33333333-3333-4333-8333-333333333333'

interface ChainRow {
  id: string
  client_workspace_id: string
  step: string
  dedupe_key: string
  status: string
  failure_reason: string | null
  needs_input_detail: string | null
  finished_at: string | null
}

let rows: ChainRow[] = []
let nextId = 0

/**
 * A Supabase stand-in for the two tables the chain touches.
 *
 * The insert path enforces both partial unique indexes and raises `23505` exactly as Postgres
 * would, so `startChainStep`'s "insert and read the error" guard is under test rather than stubbed.
 */
const fakeClient = {
  from(table: string) {
    if (table === 'client_workspaces') {
      const builder: Record<string, unknown> = {}
      builder.select = () => builder
      builder.eq = () => builder
      builder.is = () => builder
      builder.maybeSingle = async () => ({
        data: {
          name: 'Test Client',
          editorial_owner_name: null,
          interview_date: null,
          primary_beats: [],
          next_refresh_due: null,
          am_user_id: null,
          sample_inputs: ['a'.repeat(200), 'b'.repeat(200), 'c'.repeat(200)],
        },
        error: null,
      })
      return builder
    }

    if (table !== 'onboarding_chain_runs') throw new Error(`Unexpected table: ${table}`)

    const filters: Record<string, unknown> = {}
    const builder: Record<string, unknown> = {}
    builder.select = () => builder
    builder.eq = (column: string, value: unknown) => {
      filters[column] = value
      return builder
    }
    builder.order = () => builder
    builder.limit = () => builder
    builder.maybeSingle = async () => {
      const hit = rows.find((row) =>
        Object.entries(filters).every(([k, v]) => (row as unknown as Record<string, unknown>)[k] === v),
      )
      return { data: hit ? { id: hit.id } : null, error: null }
    }
    builder.insert = (payload: Record<string, unknown>) => {
      const inserted: ChainRow = {
        id: `run-${++nextId}`,
        client_workspace_id: payload.client_workspace_id as string,
        step: payload.step as string,
        dedupe_key: payload.dedupe_key as string,
        status: (payload.status as string) ?? 'running',
        failure_reason: null,
        needs_input_detail: null,
        finished_at: null,
      }
      const violatesRunning =
        inserted.status === 'running' &&
        rows.some(
          (row) =>
            row.client_workspace_id === inserted.client_workspace_id &&
            row.step === inserted.step &&
            row.status === 'running',
        )
      const violatesCompleted =
        inserted.status === 'completed' &&
        rows.some(
          (row) =>
            row.client_workspace_id === inserted.client_workspace_id &&
            row.step === inserted.step &&
            row.dedupe_key === inserted.dedupe_key &&
            row.status === 'completed',
        )
      const conflict = violatesRunning || violatesCompleted
      return {
        select: () => ({
          single: async () =>
            conflict
              ? { data: null, error: { code: '23505', message: 'duplicate key' } }
              : ((rows.push(inserted), { data: { id: inserted.id }, error: null })),
        }),
      }
    }
    builder.update = (patch: Record<string, unknown>) => ({
      eq: async (_column: string, id: string) => {
        const row = rows.find((r) => r.id === id)
        if (row) Object.assign(row, patch)
        return { error: null }
      },
    })
    return builder
  },
} as never

const run = (stage: 'sample_lens' | 'interview_questions' | 'master_lens') =>
  onboardingLensChainWorkflow({ workspaceId: WS, actorUserId: STAFF, stage })

const rowFor = (step: string) => rows.find((r) => r.step === step)

beforeEach(() => {
  vi.clearAllMocks()
  rows = []
  nextId = 0
  getCurrentInterview.mockResolvedValue({ id: INTERVIEW, captured_answers: { sample_count: 3 } })
  getCurrentLensVersion.mockResolvedValue({
    lensId: 'lens-1',
    versionId: SAMPLE_VERSION,
    versionNumber: 1,
    jsonPayload: {},
  })
  generateSampleLensForClient.mockResolvedValue({ ok: true, status: 201, body: {} })
  generateInterviewQuestions.mockResolvedValue({
    status: 'ok',
    questionSet: { sections: [] },
    interviewId: INTERVIEW,
  })
  generateQaLensForClient.mockResolvedValue({
    status: 'ok',
    lensId: 'lens-2',
    versionId: 'v-qa',
    versionNumber: 1,
    jsonPayload: {},
  })
  generateMasterLensForClient.mockResolvedValue({
    status: 'ok',
    lensId: 'lens-3',
    versionId: 'v-master',
    versionNumber: 1,
    jsonPayload: {},
    masterLensMd: '# md',
  })
  enqueueLensReview.mockResolvedValue({ started: true })
  enqueueGuidelineRegen.mockResolvedValue({ started: true })
})

describe('the sample-voice stage (R2, R10)', () => {
  it('writes the interview questions with no UI action once the sample voice lands', async () => {
    await run('sample_lens')

    expect(generateSampleLensForClient).toHaveBeenCalledTimes(1)
    expect(generateInterviewQuestions).toHaveBeenCalledTimes(1)
    expect(rowFor('sample_lens')?.status).toBe('completed')
    expect(rowFor('interview_questions')?.status).toBe('completed')
  })

  it('does not write questions from a sample voice that failed to generate', async () => {
    generateSampleLensForClient.mockResolvedValue({
      ok: false,
      status: 500,
      body: { error: 'AI generation failed', detail: 'upstream 503' },
    })

    await run('sample_lens')

    expect(generateInterviewQuestions).not.toHaveBeenCalled()
    expect(rowFor('sample_lens')).toMatchObject({ status: 'failed', failure_reason: 'upstream 503' })
  })

  it('keys the question run on the sample version, so a regenerated voice re-runs them', async () => {
    await run('sample_lens')
    expect(rowFor('interview_questions')?.dedupe_key).toBe(`sample_version:${SAMPLE_VERSION}`)

    // A new sample voice → a new version id → a legitimately new question run.
    getCurrentLensVersion.mockResolvedValue({
      lensId: 'lens-1',
      versionId: 'a-newer-version',
      versionNumber: 2,
      jsonPayload: {},
    })
    await run('interview_questions')

    expect(generateInterviewQuestions).toHaveBeenCalledTimes(2)
  })
})

describe('the master-lens stage (R11, R29, AE9)', () => {
  it('runs Q&A then Master Lens', async () => {
    await run('master_lens')

    expect(generateQaLensForClient).toHaveBeenCalledTimes(1)
    expect(generateMasterLensForClient).toHaveBeenCalledTimes(1)
    expect(rowFor('master_lens')?.status).toBe('completed')
  })

  it('ENG-477: does NOT queue a review for a lens no human has touched', async () => {
    // This inverts ENG-404 U12, deliberately. That version fired an advisory review on every
    // generated Master Lens, on the reasoning that a contradiction is cheapest to fix early.
    //
    // What that produced on screen: a review task appearing before the operator had read the
    // document, asking them to adjudicate something the generator had just written — and returning
    // on every page refresh, because the run row persists. Reported from a live run-through: "why
    // does the lens review screen come up again? I did not make any changes to the lens."
    //
    // A freshly generated lens contains nothing a human wrote. Checking it for coherence belongs
    // inside generation. A REVIEW is what a human asks for after editing, behind an explicit
    // control — which is the only remaining trigger.
    await run('master_lens')

    expect(enqueueLensReview).not.toHaveBeenCalled()
  })

  it('R14: builds the rulebook from the first Master Lens, so the board can complete', async () => {
    // The defect this closes was fatal and silent: nothing enqueued a regeneration during
    // onboarding, so `guideline_regen_runs` stayed empty, the board's rulebook row sat at `queued`
    // forever, and the receipt — the ONLY thing that takes a workspace live — never rendered. No
    // fresh client could be onboarded at all.
    await run('master_lens')

    expect(enqueueGuidelineRegen).toHaveBeenCalledWith({
      workspaceId: WS,
      lensId: 'lens-3',
      versionId: 'v-master',
      savedByUserId: STAFF,
      // Not a default: this branch only runs during onboarding, and a regeneration must never
      // promote a workspace the receipt has not opened (R29).
      savedFromLiveWorkspace: false,
    })
  })

  it('does not build a rulebook from a Master Lens that failed to generate', async () => {
    generateMasterLensForClient.mockResolvedValue({ status: 'ai_error', message: 'upstream 503' })

    await run('master_lens')

    expect(enqueueGuidelineRegen).not.toHaveBeenCalled()
  })

  it('never promotes — go-live belongs to the receipt (R29/KTD3)', async () => {
    // The chain has no promotion path at all: the assertion is that the module never reaches for
    // one. A `markMasterDefinitive` import here would be the regression.
    const [fs, path] = await Promise.all([import('node:fs'), import('node:path')])
    const source = fs.readFileSync(
      path.resolve(process.cwd(), 'src/workflows/onboarding-lens-chain.ts'),
      'utf8',
    )
    expect(source).not.toContain('markMasterDefinitive')
    expect(source).not.toContain('promote_master_to_definitive')
  })

  it('AE9: a 5-of-6 extraction parks the chain as needs_input naming the section', async () => {
    generateQaLensForClient.mockResolvedValue({
      status: 'incomplete_answers',
      missing: ['editorial_perspective'],
    })

    await run('master_lens')

    expect(rowFor('qa_lens')).toMatchObject({
      status: 'needs_input',
      needs_input_detail: 'The interview is missing an answer for Editorial Perspective.',
    })
    // NOT a retry: rerunning the same extraction yields the same five answers.
    expect(rowFor('qa_lens')?.failure_reason).toBeNull()
    expect(generateMasterLensForClient).not.toHaveBeenCalled()
  })

  it('resumes to a Master Lens once the missing section is supplied', async () => {
    generateQaLensForClient.mockResolvedValueOnce({
      status: 'incomplete_answers',
      missing: ['content_goals'],
    })
    await run('master_lens')
    expect(generateMasterLensForClient).not.toHaveBeenCalled()

    // The operator fills the section in; the same chain is enqueued again.
    await run('master_lens')

    expect(generateMasterLensForClient).toHaveBeenCalledTimes(1)
    expect(rowFor('master_lens')?.status).toBe('completed')
  })

  it('enqueued twice for the same interview, it generates ONE Master Lens', async () => {
    await run('master_lens')
    await run('master_lens')

    expect(generateQaLensForClient).toHaveBeenCalledTimes(1)
    expect(generateMasterLensForClient).toHaveBeenCalledTimes(1)
  })

  it('records a retryable failure with a plain message when the model call fails', async () => {
    generateMasterLensForClient.mockResolvedValue({ status: 'ai_error', message: 'upstream timeout' })

    await run('master_lens')

    expect(rowFor('master_lens')).toMatchObject({
      status: 'failed',
      failure_reason: 'upstream timeout',
    })
  })

  it('records a failure rather than throwing when a step blows up', async () => {
    generateQaLensForClient.mockRejectedValue(new Error('connection reset'))

    await expect(run('master_lens')).resolves.toBeUndefined()

    expect(rowFor('qa_lens')).toMatchObject({ status: 'failed', failure_reason: 'connection reset' })
  })
})
