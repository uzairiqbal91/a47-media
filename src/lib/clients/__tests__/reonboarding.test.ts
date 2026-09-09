/**
 * ENG-562 — the promises a re-onboarding makes, held to by test.
 *
 * Every case here is a promise the confirmation screen makes to an operator in a sentence. The
 * one that needed a test most is the third: `promoteDraftAndRegen` promotes a voice AND rebuilds
 * the rules from it, which is right on the save path and wrong here. Nothing about calling it
 * looks wrong, no type complains, and the only symptom is a client's rules quietly rewritten after
 * staff explicitly left them ticked off — visible weeks later, in the output, if at all.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const mocks = vi.hoisted(() => ({
  generateMasterLensForClient: vi.fn(),
  promoteDraftAndRegen: vi.fn(),
  promoteMasterLens: vi.fn(),
  regenerateEditorialGuideline: vi.fn(),
  getCurrentLensVersion: vi.fn(),
  getMasterLensMarkdown: vi.fn(),
  findWorkspaceMasterLensId: vi.fn(),
  resolveApprovedLensVersion: vi.fn(),
}))

vi.mock('@/lib/clients/master-lens-generator', () => ({
  generateMasterLensForClient: mocks.generateMasterLensForClient,
  DIRECTION_NOTE_MAX_CHARS: 2000,
}))
vi.mock('@/lib/clients/lens-draft-promotion', () => ({
  promoteDraftAndRegen: mocks.promoteDraftAndRegen,
}))
vi.mock('@/lib/clients/master-lens-definitive', () => ({
  promoteMasterLens: mocks.promoteMasterLens,
}))
vi.mock('@/lib/clients/guideline-regeneration', () => ({
  regenerateEditorialGuideline: mocks.regenerateEditorialGuideline,
}))
vi.mock('@/lib/clients/lens-persistence', () => ({
  getCurrentLensVersion: mocks.getCurrentLensVersion,
  getMasterLensMarkdown: mocks.getMasterLensMarkdown,
}))
vi.mock('@/lib/lens/approved-lens', () => ({
  findWorkspaceMasterLensId: mocks.findWorkspaceMasterLensId,
  resolveApprovedLensVersion: mocks.resolveApprovedLensVersion,
}))

import { applyReonboarding, type ReonboardingPart } from '@/lib/clients/reonboarding'

const WORKSPACE = '4251c42c-0085-4e4a-8359-1efbd8b59a38'

/** Every table the function touches, with the writes recorded so a test can assert on absence. */
function makeClient() {
  const writes: { table: string; op: string; payload?: unknown }[] = []
  const brandKitRow = { id: 'kit-1', visual_identity: { palette: ['#111'] } }
  const ingestRuns = [
    { source_type: 'website', source_ref: 'https://thr.example', created_at: '2026-09-01' },
    { source_type: 'instagram', source_ref: 'thr', created_at: '2026-08-30' },
  ]

  const client = {
    from(table: string) {
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: () => builder,
        is: () => builder,
        order: () => builder,
        // `brand_kit_ingest_runs` is read as a LIST — the chain is awaited directly with no
        // `maybeSingle()`, so the builder itself has to be thenable for that table.
        then:
          table === 'brand_kit_ingest_runs'
            ? (resolve: (v: unknown) => void) => resolve({ data: ingestRuns, error: null })
            : undefined,
        maybeSingle: async () => ({
          data:
            table === 'brand_kits'
              ? brandKitRow
              : table === 'editorial_guidelines'
                ? {
                    id: 'g-1',
                    editorial_guideline_versions: [
                      { id: 'gv-1', version_number: 1, is_current: true },
                    ],
                  }
                : null,
          error: null,
        }),
        single: async () => ({ data: { id: 'reonb-1' }, error: null }),
        insert(payload: unknown) {
          writes.push({ table, op: 'insert', payload })
          return builder
        },
        update(payload: unknown) {
          writes.push({ table, op: 'update', payload })
          return builder
        },
      }
      return builder
    },
  } as unknown as SupabaseClient

  return { client, writes }
}

const BASE = {
  workspaceId: WORKSPACE,
  workspaceName: 'THR (test)',
  actorUserId: 'staff-1',
  mode: 'quick' as const,
  directionNote: 'Moving from consumer skincare to clinical dermatology.',
  amUserId: 'am-1',
  clientMetadata: {
    publication_name: 'THR (test)',
    editorial_owner_name: 'Owner',
    interview_date: null,
    am_name: 'AM',
    sample_count: 3,
    primary_beats: ['skincare'],
    next_refresh_due: null,
  },
}

function run(parts: ReonboardingPart[], client: SupabaseClient) {
  return applyReonboarding(client, { ...BASE, parts })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getCurrentLensVersion.mockResolvedValue({
    lensId: 'lens-1',
    versionId: 'lv-1',
    versionNumber: 1,
    jsonPayload: {},
  })
  mocks.generateMasterLensForClient.mockResolvedValue({
    status: 'ok',
    lensId: 'lens-1',
    versionId: 'lv-2',
    versionNumber: 2,
    jsonPayload: {},
    masterLensMd: '# new',
  })
  mocks.promoteMasterLens.mockResolvedValue({
    status: 'ok',
    definitiveVersionId: 'lv-2',
    definitiveAt: 'now',
    amName: 'AM',
  })
  mocks.promoteDraftAndRegen.mockResolvedValue({ status: 'promoted', regenStarted: true })
  mocks.findWorkspaceMasterLensId.mockResolvedValue({ ok: true, lensId: 'lens-1' })
  mocks.resolveApprovedLensVersion.mockResolvedValue({
    outcome: 'definitive',
    version: { id: 'lv-1', lens_type: 'master', json_payload: {} },
  })
  mocks.getMasterLensMarkdown.mockReturnValue('# current lens')
  mocks.regenerateEditorialGuideline.mockResolvedValue({
    status: 'ok',
    guidelineId: 'g-1',
    versionId: 'gv-2',
    versionNumber: 2,
    payload: {},
    carriedFields: [],
  })
})

describe('an unticked part is genuinely untouched', () => {
  it('rebuilding the VOICE alone never rebuilds the rules', async () => {
    const { client } = makeClient()
    const result = await run(['voice'], client)

    // The whole point: `promoteDraftAndRegen` would have rebuilt the guideline as a side effect.
    expect(mocks.promoteDraftAndRegen).not.toHaveBeenCalled()
    expect(mocks.promoteMasterLens).toHaveBeenCalledOnce()
    expect(mocks.regenerateEditorialGuideline).not.toHaveBeenCalled()
    expect(result.outcomes).toEqual([{ part: 'voice', status: 'applied' }])
  })

  it('rebuilding the RULES alone never regenerates the voice', async () => {
    const { client } = makeClient()
    const result = await run(['rules'], client)

    expect(mocks.generateMasterLensForClient).not.toHaveBeenCalled()
    expect(mocks.promoteMasterLens).not.toHaveBeenCalled()
    expect(mocks.regenerateEditorialGuideline).toHaveBeenCalledOnce()
    expect(result.outcomes).toEqual([{ part: 'rules', status: 'applied' }])
  })

  it('never reads or snapshots a part that was not ticked', async () => {
    const { client, writes } = makeClient()
    await run(['voice'], client)

    // No brand-kit row is written, and none is recorded as a "before" either — a before-state for
    // something with no after invites a future rollback to believe it was part of the change.
    expect(writes.some((w) => w.table === 'brand_kits')).toBe(false)
    const record = writes.find((w) => w.table === 'workspace_reonboardings' && w.op === 'insert')
    const before = (record?.payload as { before_state: Record<string, unknown> }).before_state
    expect(Object.keys(before)).toEqual(['voice'])
  })
})

describe('the brand kit snapshot', () => {
  it('captures the WHOLE previous kit before the re-read, because nothing else keeps one', async () => {
    const { client, writes } = makeClient()
    await run(['look'], client)

    const record = writes.find((w) => w.table === 'workspace_reonboardings' && w.op === 'insert')
    const before = (record?.payload as { before_state: { look: unknown } }).before_state
    // The whole row, not an enumerated subset: `visual_identity` has grown four times and a
    // snapshot that lists columns loses whichever one was added last.
    expect(before.look).toEqual({ id: 'kit-1', visual_identity: { palette: ['#111'] } })
  })

  it('reports the look as STARTED, never applied — the re-read is asynchronous', async () => {
    const { client } = makeClient()
    const result = await run(['look'], client)
    expect(result.outcomes[0]).toMatchObject({ part: 'look', status: 'started' })
  })

  it('hands back the sources to re-read, from what was actually read before', async () => {
    const { client } = makeClient()
    const result = await run(['look'], client)
    // The server does NOT start the ingest — the route that owns the lease is kicked by the
    // caller. Returning nothing here would make "started" a claim about work nobody does.
    expect(result.brandKitKick).toEqual({
      brandKitId: 'kit-1',
      website: 'https://thr.example',
      instagram: 'thr',
    })
  })

  it('is null when the look was not ticked, so nothing is kicked by accident', async () => {
    const { client } = makeClient()
    const result = await run(['voice'], client)
    expect(result.brandKitKick).toBeNull()
  })
})

describe('voice and rules together', () => {
  it('uses the one path that promotes AND rebuilds, rather than doing each twice', async () => {
    const { client } = makeClient()
    const result = await run(['voice', 'rules'], client)

    expect(mocks.promoteDraftAndRegen).toHaveBeenCalledOnce()
    expect(mocks.promoteMasterLens).not.toHaveBeenCalled()
    // The rules were rebuilt by the promotion, so the rules-only branch must not fire as well.
    expect(mocks.regenerateEditorialGuideline).not.toHaveBeenCalled()
    expect(result.status).toBe('applied')
    expect(result.outcomes.map((o) => o.part)).toEqual(['voice', 'rules'])
  })
})

describe('the direction note', () => {
  it('reaches the generator on a quick change', async () => {
    const { client } = makeClient()
    await run(['voice'], client)
    expect(mocks.generateMasterLensForClient).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ directionNote: BASE.directionNote }),
    )
  })

  it('is NOT sent when the operator re-ran the interview instead', async () => {
    const { client } = makeClient()
    await applyReonboarding(client, { ...BASE, parts: ['voice'], mode: 'interview' })
    expect(mocks.generateMasterLensForClient).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ directionNote: null }),
    )
  })
})

describe('a part that fails', () => {
  it('is reported as partial with the reason, not swallowed into a success', async () => {
    mocks.generateMasterLensForClient.mockResolvedValue({
      status: 'ai_error',
      message: 'upstream 503',
    })
    const { client } = makeClient()
    const result = await run(['voice', 'look'], client)

    expect(result.status).toBe('partial')
    expect(result.outcomes).toContainEqual({
      part: 'voice',
      status: 'failed',
      detail: 'upstream 503',
    })
    // The look still started, so this is genuinely partial rather than a clean failure.
    expect(result.outcomes.some((o) => o.part === 'look' && o.status === 'started')).toBe(true)
  })

  it('reads `already_definitive` as success, because a retried apply returns it', async () => {
    mocks.promoteMasterLens.mockResolvedValue({
      status: 'already_definitive',
      definitiveVersionId: 'lv-2',
      amName: 'AM',
    })
    const { client } = makeClient()
    const result = await run(['voice'], client)
    expect(result.outcomes).toEqual([{ part: 'voice', status: 'applied' }])
  })

  it('distinguishes a failed READ of the voice guide from there being none', async () => {
    mocks.findWorkspaceMasterLensId.mockResolvedValue({ ok: false })
    const { client } = makeClient()
    const result = await run(['rules'], client)
    expect(result.outcomes[0]).toMatchObject({
      status: 'failed',
      detail: expect.stringContaining('could not be read'),
    })
  })

  it('records the failure on the row rather than only in the response', async () => {
    mocks.generateMasterLensForClient.mockResolvedValue({
      status: 'ai_error',
      message: 'upstream 503',
    })
    const { client, writes } = makeClient()
    await run(['voice'], client)

    const update = writes.find((w) => w.table === 'workspace_reonboardings' && w.op === 'update')
    expect(update?.payload).toMatchObject({ status: 'failed' })
    expect((update?.payload as { failure_detail: unknown }).failure_detail).toBeTruthy()
  })
})

describe('the record is written before the work', () => {
  it('inserts the before-state first, so a crash halfway still leaves the way back', async () => {
    const { client, writes } = makeClient()
    await run(['voice'], client)

    const insertIndex = writes.findIndex(
      (w) => w.table === 'workspace_reonboardings' && w.op === 'insert',
    )
    expect(insertIndex).toBe(0)
  })
})
