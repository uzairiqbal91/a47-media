/**
 * ENG-421 U3 — the lens-saved pipeline, exercised against the real coalescing.
 *
 * The regeneration itself is mocked (a 60-90 second model call with its own suites), but
 * `guideline-regen-runs.ts` is NOT: the fake client below enforces the one-running partial unique
 * index, because the coalescing this unit promises IS that index. A test that counted calls to a
 * stubbed `startRegenRun` would pass against a workflow that bills nine regenerations.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'

const regenerateEditorialGuideline = vi.fn()
const markMasterDefinitive = vi.fn()
const reportOpsAlert = vi.fn()
const enqueueLensReview = vi.fn()
const getCurrentLensVersion = vi.fn()
const getMasterLensMarkdown = vi.fn()

vi.mock('@/lib/clients/guideline-regeneration', () => ({
  regenerateEditorialGuideline: (...a: unknown[]) => regenerateEditorialGuideline(...a),
}))
vi.mock('@/lib/clients/master-lens-definitive', () => ({
  markMasterDefinitive: (...a: unknown[]) => markMasterDefinitive(...a),
  WORKSPACE_UNLOCK_FAILURE_KIND: 'workspace_unlock_failure',
}))
vi.mock('@/lib/ops/report-ops-alert', () => ({
  reportOpsAlert: (...a: unknown[]) => reportOpsAlert(...a),
}))
vi.mock('@/lib/clients/enqueue-lens-review', () => ({
  enqueueLensReview: (...a: unknown[]) => enqueueLensReview(...a),
}))
vi.mock('@/lib/clients/lens-persistence', () => ({
  getCurrentLensVersion: (...a: unknown[]) => getCurrentLensVersion(...a),
  getMasterLensMarkdown: (...a: unknown[]) => getMasterLensMarkdown(...a),
}))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: async () => fakeClient }))
vi.mock('@/lib/lens/approved-lens', () => ({ resolveApprovedLensVersion: vi.fn() }))

import { guidelineRegenWorkflow } from '../guideline-regen'
import { resolveApprovedLensVersion } from '@/lib/lens/approved-lens'

const WS = '11111111-1111-4111-8111-111111111111'
const LENS = '22222222-2222-4222-8222-222222222222'
const V1 = '33333333-3333-4333-8333-333333333331'
const V9 = '33333333-3333-4333-8333-333333333339'
const STAFF = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

interface RegenRow {
  id: string
  client_workspace_id: string
  lens_version_id: string | null
  status: string
  failure_reason: string | null
  rerun_requested: boolean
  finished_at: string | null
}

let rows: RegenRow[] = []
let nextId = 0

/** Enforces the one-running partial unique index, and PostgREST's filtered-update semantics. */
const fakeClient = {
  from(table: string) {
    if (table === 'client_workspaces') {
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.eq = () => b
      b.is = () => b
      b.maybeSingle = async () => ({
        data: {
          name: 'Test Client',
          am_user_id: STAFF,
          editorial_owner_name: null,
          interview_date: null,
          primary_beats: [],
        },
        error: null,
      })
      return b
    }
    if (table === 'lens_versions') {
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.eq = () => b
      b.maybeSingle = async () => ({
        data: { lens_type: 'master', json_payload: { master_lens_md: '# Master' } },
        error: null,
      })
      return b
    }
    if (table !== 'guideline_regen_runs') throw new Error(`Unexpected table: ${table}`)

    const filters: Record<string, unknown> = {}
    const b: Record<string, unknown> = {}
    b.select = () => b
    b.eq = (column: string, value: unknown) => {
      filters[column] = value
      return b
    }
    b.insert = (payload: Record<string, unknown>) => {
      const running = rows.some(
        (r) => r.client_workspace_id === payload.client_workspace_id && r.status === 'running',
      )
      const row: RegenRow = {
        id: `regen-${++nextId}`,
        client_workspace_id: payload.client_workspace_id as string,
        lens_version_id: (payload.lens_version_id as string) ?? null,
        status: 'running',
        failure_reason: null,
        rerun_requested: false,
        finished_at: null,
      }
      return {
        select: () => ({
          single: async () =>
            running
              ? { data: null, error: { code: '23505', message: 'duplicate key' } }
              : ((rows.push(row), { data: { id: row.id }, error: null })),
        }),
      }
    }
    b.update = (patch: Record<string, unknown>) => {
      const apply = () => {
        const matched = rows.filter((row) =>
          Object.entries(filters).every(
            ([k, v]) => (row as unknown as Record<string, unknown>)[k] === v,
          ),
        )
        matched.forEach((row) => Object.assign(row, patch))
        return matched
      }
      const chain: Record<string, unknown> = {}
      chain.eq = (column: string, value: unknown) => {
        filters[column] = value
        return chain
      }
      chain.select = () => ({
        then: (resolve: (v: unknown) => unknown) =>
          Promise.resolve({ data: apply().map((r) => ({ id: r.id })), error: null }).then(resolve),
      })
      chain.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ data: apply(), error: null }).then(resolve)
      return chain
    }
    return b
  },
} as never

const run = (overrides: Partial<Parameters<typeof guidelineRegenWorkflow>[0]> = {}) =>
  guidelineRegenWorkflow({
    workspaceId: WS,
    lensId: LENS,
    versionId: V1,
    savedByUserId: STAFF,
    savedFromLiveWorkspace: false,
    ...overrides,
  })

beforeEach(() => {
  vi.clearAllMocks()
  rows = []
  nextId = 0
  regenerateEditorialGuideline.mockResolvedValue({
    status: 'ok',
    guidelineId: 'g1',
    versionId: 'gv1',
    versionNumber: 2,
    payload: {},
    carriedFields: [],
  })
  markMasterDefinitive.mockResolvedValue({ status: 'ok', unlock: 'unlocked' })
  reportOpsAlert.mockResolvedValue(undefined)
  enqueueLensReview.mockResolvedValue({ started: true })
  getCurrentLensVersion.mockResolvedValue({
    lensId: LENS,
    versionId: V9,
    versionNumber: 9,
    jsonPayload: {},
  })
  getMasterLensMarkdown.mockReturnValue('# Master')
})

describe('an onboarding workspace', () => {
  it('regenerates and does not promote (R29/KTD3)', async () => {
    await run({ savedFromLiveWorkspace: false })

    expect(markMasterDefinitive).not.toHaveBeenCalled()
    expect(regenerateEditorialGuideline).toHaveBeenCalledTimes(1)
    expect(rows[0]).toMatchObject({ status: 'completed', lens_version_id: V1 })
  })

  it('ENG-477: does NOT start a review — a human asks for those now', async () => {
    // This workflow ran a review after every rules rebuild. The onboarding chain rebuilds the rules
    // from the FIRST generated lens (R14), so that put a review in front of an operator during
    // onboarding for a document nobody had edited. It was the third of three triggers and the one
    // that survived removing the two obvious ones.
    await run({ savedFromLiveWorkspace: false })

    expect(enqueueLensReview).not.toHaveBeenCalled()
  })

  it('regenerates from the version that was SAVED, not the resolver default', async () => {
    // `resolveApprovedLensVersion` serves the promoted row, which between a save and this workflow
    // is still the PREVIOUS version — seeding from it rebuilds the rulebook from the lens the
    // operator just edited away from.
    await run({ versionId: V1 })

    expect(rows[0]?.lens_version_id).toBe(V1)
  })
})

describe('a live workspace (R24/KTD2)', () => {
  it('promotes the saved version FIRST, then regenerates', async () => {
    const order: string[] = []
    markMasterDefinitive.mockImplementation(async () => {
      order.push('promote')
      return { status: 'ok', unlock: 'unlocked' }
    })
    regenerateEditorialGuideline.mockImplementation(async () => {
      order.push('regen')
      return { status: 'ok', guidelineId: 'g', versionId: 'v', versionNumber: 2, payload: {}, carriedFields: [] }
    })

    await run({ savedFromLiveWorkspace: true })

    expect(order).toEqual(['promote', 'regen'])
    expect(markMasterDefinitive).toHaveBeenCalledWith(expect.anything(), {
      workspaceId: WS,
      lensId: LENS,
      targetVersionId: V1,
      changedByUserId: STAFF,
    })
  })

  it('stops loudly and regenerates NOTHING when the promotion cannot land', async () => {
    // Rules rebuilt from a voice the writer is not using are worse than stale rules: they read as
    // current.
    markMasterDefinitive.mockResolvedValue({ status: 'no_am', unlock: 'not_applicable' })

    await run({ savedFromLiveWorkspace: true })

    expect(regenerateEditorialGuideline).not.toHaveBeenCalled()
    expect(enqueueLensReview).not.toHaveBeenCalled()
    expect(reportOpsAlert).toHaveBeenCalledTimes(1)
  })

  it('stops QUIETLY when a newer save superseded this one', async () => {
    // The RPC returns `stale` for a version that is no longer current — which is what a second
    // save ten seconds later produces. Alerting would page an operator for editing two sections.
    markMasterDefinitive.mockResolvedValue({ status: 'stale', unlock: 'not_applicable' })

    await run({ savedFromLiveWorkspace: true })

    expect(regenerateEditorialGuideline).not.toHaveBeenCalled()
    expect(reportOpsAlert).not.toHaveBeenCalled()
  })

  it('attributes the promotion to the staff member who saved, not the service identity', async () => {
    await run({ savedFromLiveWorkspace: true })

    expect(vi.mocked(markMasterDefinitive).mock.calls[0][1]).toMatchObject({
      changedByUserId: STAFF,
    })
  })
})

describe('a burst of saves coalesces (KTD4)', () => {
  it('nine rapid saves produce ONE regeneration plus ONE trailing pass', async () => {
    // Save #1's workflow holds the running slot; #2..#9 set `rerun_requested` and do no work.
    // When #1 finishes it claims the flag and makes exactly one more pass.
    let inFlight: (() => void) | null = null
    const firstPass = new Promise<void>((resolve) => {
      inFlight = resolve
    })
    let calls = 0
    regenerateEditorialGuideline.mockImplementation(async () => {
      calls += 1
      if (calls === 1) await firstPass
      return { status: 'ok', guidelineId: 'g', versionId: 'v', versionNumber: calls, payload: {}, carriedFields: [] }
    })

    const first = run({ versionId: V1 })
    await Promise.resolve()

    // Saves #2..#9 arrive while #1 is mid-regeneration.
    const blocked = Array.from({ length: 8 }, () => run({ versionId: V9 }))
    await Promise.all(blocked)

    expect(rows.filter((r) => r.status === 'running')).toHaveLength(1)
    expect(rows[0]?.rerun_requested).toBe(true)

    inFlight!()
    await first

    expect(calls).toBe(2)
    expect(rows).toHaveLength(2)
    expect(rows.every((r) => r.status === 'completed')).toBe(true)
  })

  it('ENG-481 round 2: on a LIVE workspace the trailing pass rebuilds from the PROMOTED version, never a held draft', async () => {
    // The current version can now be a draft waiting for the lens review. Rebuilding the rules
    // from it would hand the writer rules for a voice it does not read.
    vi.mocked(resolveApprovedLensVersion).mockResolvedValue({
      outcome: 'definitive',
      version: { id: V1, version_number: 1 },
    } as never)
    let inFlight: (() => void) | null = null
    const firstPass = new Promise<void>((resolve) => {
      inFlight = resolve
    })
    let calls = 0
    regenerateEditorialGuideline.mockImplementation(async () => {
      calls += 1
      if (calls === 1) await firstPass
      return { status: 'ok', guidelineId: 'g', versionId: 'v', versionNumber: calls, payload: {}, carriedFields: [] }
    })

    const first = run({ versionId: V1, savedFromLiveWorkspace: true })
    await Promise.resolve()
    await run({ versionId: V9, savedFromLiveWorkspace: true })
    inFlight!()
    await first

    // The current version (V9, per the lens-persistence mock) is NOT what the trailing pass used.
    expect(rows.map((r) => r.lens_version_id)).toEqual([V1, V1])
    expect(resolveApprovedLensVersion).toHaveBeenCalled()
  })

  it('the trailing pass regenerates from the CURRENT lens, not its own stale input', async () => {
    // The edits that arrived during the first pass are the entire reason a trailing pass exists.
    let inFlight: (() => void) | null = null
    const firstPass = new Promise<void>((resolve) => {
      inFlight = resolve
    })
    let calls = 0
    regenerateEditorialGuideline.mockImplementation(async () => {
      calls += 1
      if (calls === 1) await firstPass
      return { status: 'ok', guidelineId: 'g', versionId: 'v', versionNumber: calls, payload: {}, carriedFields: [] }
    })

    const first = run({ versionId: V1 })
    await Promise.resolve()
    await run({ versionId: V9 })
    inFlight!()
    await first

    expect(rows.map((r) => r.lens_version_id)).toEqual([V1, V9])
  })

  it('takes the slot when the run it collided with finished in the same instant', async () => {
    // The race the flag alone does not close: if the in-flight run closed between our 23505 and the
    // `rerun_requested` UPDATE, zero rows matched — the flag landed nowhere, nothing was left to act
    // on it, and reporting `coalesced` dropped the regeneration silently. No run row, no reaper
    // work, and a board showing the PREVIOUS run as `completed`.
    //
    // Simulated by a row that is `running` for the insert's uniqueness check and `completed` by the
    // time the flag update runs.
    const stale: RegenRow = {
      id: 'regen-stale',
      client_workspace_id: WS,
      lens_version_id: V1,
      status: 'running',
      failure_reason: null,
      rerun_requested: false,
      finished_at: null,
    }
    rows.push(stale)
    let firstInsertSeen = false
    const clientRef = fakeClient as unknown as { from: (t: string) => Record<string, unknown> }
    const realFrom = clientRef.from
    clientRef.from = (table: string) => {
      const builder = realFrom.call(clientRef, table)
      if (table === 'guideline_regen_runs') {
        const insert = builder.insert as (p: Record<string, unknown>) => unknown
        builder.insert = (payload: Record<string, unknown>) => {
          const result = insert(payload)
          if (!firstInsertSeen) {
            firstInsertSeen = true
            // It finished the moment after we collided with it.
            stale.status = 'completed'
          }
          return result
        }
      }
      return builder
    }

    try {
      await run({ versionId: V9 })
    } finally {
      clientRef.from = realFrom
    }

    // The regeneration happened rather than being dropped on the floor.
    expect(regenerateEditorialGuideline).toHaveBeenCalledTimes(1)
    expect(rows.some((r) => r.id !== 'regen-stale' && r.status === 'completed')).toBe(true)
  })

  it('a coalesced save does no regeneration of its own', async () => {
    rows.push({
      id: 'regen-existing',
      client_workspace_id: WS,
      lens_version_id: V1,
      status: 'running',
      failure_reason: null,
      rerun_requested: false,
      finished_at: null,
    })

    await run({ versionId: V9 })

    expect(regenerateEditorialGuideline).not.toHaveBeenCalled()
    expect(rows[0]?.rerun_requested).toBe(true)
  })
})

describe('failures are recorded, never thrown', () => {
  it('records a plain-language reason when the regeneration fails', async () => {
    regenerateEditorialGuideline.mockResolvedValue({ status: 'ai_error', message: 'upstream 503' })

    await expect(run()).resolves.toBeUndefined()

    expect(rows[0]).toMatchObject({ status: 'failed', failure_reason: 'upstream 503' })
  })

  it('records a failure rather than escaping when the step throws', async () => {
    regenerateEditorialGuideline.mockRejectedValue(new Error('connection reset'))

    await expect(run()).resolves.toBeUndefined()

    expect(rows[0]).toMatchObject({ status: 'failed', failure_reason: 'connection reset' })
  })

  it('ENG-477: starts no review after a failed regeneration either', async () => {
    // This asserted the opposite, and the reasoning was sound as far as it went: the review reads
    // the LENS, not the rulebook, so a failed rebuild was no reason to withhold findings about the
    // voice. What it missed is that a review here was never asked for by anyone — and on the
    // onboarding path the "voice the operator just wrote" was a voice the generator just wrote.
    regenerateEditorialGuideline.mockResolvedValue({ status: 'ai_error', message: 'upstream 503' })

    await run()

    expect(enqueueLensReview).not.toHaveBeenCalled()
  })
})

/**
 * The operator-facing failure text.
 *
 * `failure_reason` is rendered verbatim on the onboarding board and is the ONLY thing an operator
 * gets when a rebuild is refused. It used to report `missing.length` alone, so a rejection caused
 * by wrong-shaped fields — the validator's other, independent failure mode — printed
 * "missing 0 required field(s)": a sentence that names nothing and reads like a bug in the
 * message. A real client sat on it for an hour, retrying eight times.
 */
describe('validation failure text', () => {
  const shapeFailure = {
    status: 'validation_error',
    missing: [],
    extra: [],
    typeMismatches: [
      { key: 'section_20.products', expected: 'fact_list', got: 'array<malformed-fact>' },
      { key: 'section_20.key_people', expected: 'fact_list', got: 'array<malformed-fact>' },
    ],
  }

  it('names the wrong-shaped fields instead of reporting a count of zero', async () => {
    regenerateEditorialGuideline.mockResolvedValue(shapeFailure)

    await run()

    const reason = rows[0].failure_reason ?? ''
    expect(reason).not.toContain('missing 0')
    expect(reason).toContain('2 field(s) in the wrong shape')
    expect(reason).toContain('section_20.products')
    expect(reason).toContain('expected fact_list, got array<malformed-fact>')
  })

  it('does not mention missing fields when none are missing', async () => {
    regenerateEditorialGuideline.mockResolvedValue(shapeFailure)

    await run()

    expect(rows[0].failure_reason ?? '').not.toMatch(/missing/i)
  })

  it('still names missing fields when that is the failure', async () => {
    regenerateEditorialGuideline.mockResolvedValue({
      status: 'validation_error',
      missing: ['section_15.red_lines', 'section_9.correction_policy'],
      extra: [],
      typeMismatches: [],
    })

    await run()

    const reason = rows[0].failure_reason ?? ''
    expect(reason).toContain('missing 2 required field(s)')
    expect(reason).toContain('section_15.red_lines')
    expect(reason).not.toMatch(/wrong shape/i)
  })

  it('reports both counts when the payload fails on both', async () => {
    regenerateEditorialGuideline.mockResolvedValue({
      status: 'validation_error',
      missing: ['section_15.red_lines'],
      extra: [],
      typeMismatches: [
        { key: 'section_20.history', expected: 'fact_list', got: 'array<malformed-fact>' },
      ],
    })

    await run()

    const reason = rows[0].failure_reason ?? ''
    expect(reason).toContain('missing 1 required field(s)')
    expect(reason).toContain('1 field(s) in the wrong shape')
  })

  it('samples a long list so the message survives the 500-character cap', async () => {
    // `closeRegenRunAndClaimRerun` truncates at 500. A message cut mid-key identifies nothing, so
    // the text names a few fields and counts the rest rather than listing all of them.
    regenerateEditorialGuideline.mockResolvedValue({
      status: 'validation_error',
      missing: [],
      extra: [],
      typeMismatches: Array.from({ length: 12 }, (_, i) => ({
        key: `section_20.field_with_a_deliberately_long_name_${i}`,
        expected: 'fact_list',
        got: 'array<malformed-fact>',
      })),
    })

    await run()

    const reason = rows[0].failure_reason ?? ''
    expect(reason.length).toBeLessThanOrEqual(500)
    expect(reason).toContain('12 field(s) in the wrong shape')
    expect(reason).toContain('and 9 more')
  })
})
