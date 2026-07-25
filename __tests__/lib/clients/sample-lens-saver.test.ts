/**
 * Tests for `src/lib/clients/sample-lens-saver.ts` (U3).
 *
 * We assert:
 *   - not_found when there is no current sample version
 *   - not_found when the lens_type is wrong (defensive 404)
 *   - stale when the CAS clear UPDATE matches zero rows
 *   - ok on a draft sample version inserts a new row with is_definitive=false
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { saveSampleLens } from '@/lib/clients/sample-lens-saver'

const WORKSPACE_ID = '11111111-1111-1111-1111-111111111111'
const LENS_ID = '22222222-2222-2222-2222-222222222222'
const PRIOR_VERSION_ID = '33333333-3333-3333-3333-333333333333'
const NEW_VERSION_ID = '44444444-4444-4444-4444-444444444444'
const USER_ID = '55555555-5555-5555-5555-555555555555'

const SAMPLE_MD = `# Brand Voice & Personality

Sharp prose.

# Target Audience

Operators.

# Topics Covered

Business.

# Tone & Style

Punchy.

# Editorial Perspective

Follow money.

# Content Goals

Help readers act.
`

interface BuildOptions {
  currentRow: Record<string, unknown> | null
  readError?: { message: string } | null
  casReturnedRows?: Array<{ id: string; version_number: number }> | null
  rereadVersion?: number | null
  insertedRow?: { id: string; version_number: number }
  insertError?: { message: string } | null
}

function buildClient(options: BuildOptions) {
  // ── READ current ──
  const readMaybeSingle = vi.fn().mockResolvedValue({
    data: options.currentRow,
    error: options.readError ?? null,
  })
  const readEq2 = vi.fn().mockReturnValue({ maybeSingle: readMaybeSingle })
  const readEq1 = vi.fn().mockReturnValue({ eq: readEq2 })

  // ── Re-read after CAS miss ──
  const rereadMaybe = vi.fn().mockResolvedValue({
    data:
      options.rereadVersion !== undefined && options.rereadVersion !== null
        ? { version_number: options.rereadVersion }
        : null,
    error: null,
  })
  const rereadEq2 = vi.fn().mockReturnValue({ maybeSingle: rereadMaybe })
  const rereadEq1 = vi.fn().mockReturnValue({ eq: rereadEq2 })

  let selectCallCount = 0
  const select = vi.fn().mockImplementation(() => {
    selectCallCount++
    if (selectCallCount === 1) return { eq: readEq1 }
    return { eq: rereadEq1 }
  })

  // ── CAS clear UPDATE: .update().eq().eq().eq().select() ──
  const clearSelect = vi.fn().mockResolvedValue({
    data:
      options.casReturnedRows ??
      [
        {
          id: PRIOR_VERSION_ID,
          version_number:
            ((options.currentRow as { version_number?: number } | null)
              ?.version_number ?? 1),
        },
      ],
    error: null,
  })
  const clearEq3 = vi.fn().mockReturnValue({ select: clearSelect })
  const clearEq2 = vi.fn().mockReturnValue({ eq: clearEq3 })
  const clearEq1 = vi.fn().mockReturnValue({ eq: clearEq2 })
  const update = vi.fn().mockReturnValue({ eq: clearEq1 })

  const insertSingle = vi.fn().mockResolvedValue({
    data: options.insertedRow ?? null,
    error: options.insertError ?? null,
  })
  const insertSelect = vi.fn().mockReturnValue({ single: insertSingle })
  const insert = vi.fn().mockReturnValue({ select: insertSelect })

  const from = vi.fn().mockReturnValue({ select, update, insert })
  return {
    client: { from } as never,
    spies: { from, select, update, insert, insertSingle, clearSelect },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('saveSampleLens', () => {
  it('returns not_found when no current version exists', async () => {
    const { client } = buildClient({ currentRow: null })

    const result = await saveSampleLens(client, {
      workspaceId: WORKSPACE_ID,
      lensId: LENS_ID,
      expectedVersion: 1,
      sampleLensMd: SAMPLE_MD,
      changedByUserId: USER_ID,
    })

    expect(result).toEqual({ status: 'not_found' })
  })

  it('returns not_found when current version is not lens_type=sample', async () => {
    const { client } = buildClient({
      currentRow: {
        id: PRIOR_VERSION_ID,
        version_number: 1,
        json_payload: {},
        lens_type: 'master', // wrong type — defensive 404
      },
    })

    const result = await saveSampleLens(client, {
      workspaceId: WORKSPACE_ID,
      lensId: LENS_ID,
      expectedVersion: 1,
      sampleLensMd: SAMPLE_MD,
      changedByUserId: USER_ID,
    })

    expect(result).toEqual({ status: 'not_found' })
  })

  it('returns stale when the CAS clear UPDATE matches zero rows', async () => {
    const { client } = buildClient({
      currentRow: {
        id: PRIOR_VERSION_ID,
        version_number: 3,
        json_payload: { sample_lens_md: SAMPLE_MD },
        lens_type: 'sample',
      },
      casReturnedRows: [], // CAS missed
      rereadVersion: 3,
    })

    const result = await saveSampleLens(client, {
      workspaceId: WORKSPACE_ID,
      lensId: LENS_ID,
      expectedVersion: 2, // stale — db has 3
      sampleLensMd: SAMPLE_MD,
      changedByUserId: USER_ID,
    })

    expect(result).toEqual({ status: 'stale', currentVersion: 3 })
  })

  it('inserts a new version and returns ok on a draft sample', async () => {
    const { client, spies } = buildClient({
      currentRow: {
        id: PRIOR_VERSION_ID,
        version_number: 1,
        json_payload: {
          sample_lens_md: SAMPLE_MD,
          sample_count: 4,
          total_words_analyzed: 800,
        },
        lens_type: 'sample',
      },
      insertedRow: { id: NEW_VERSION_ID, version_number: 2 },
    })

    const newMd = SAMPLE_MD.replace('Punchy.', 'NEW BODY')
    const result = await saveSampleLens(client, {
      workspaceId: WORKSPACE_ID,
      lensId: LENS_ID,
      expectedVersion: 1,
      sampleLensMd: newMd,
      changedByUserId: USER_ID,
    })

    expect(result).toEqual({
      status: 'ok',
      versionId: NEW_VERSION_ID,
      versionNumber: 2,
      sampleLensMd: newMd,
    })

    // INSERT call should have preserved prior payload metadata AND swapped
    // the markdown.
    const insertCall = spies.insert.mock.calls[0]?.[0] as
      | Record<string, unknown>
      | undefined
    expect(insertCall).toBeDefined()
    expect(insertCall?.lens_type).toBe('sample')
    expect(insertCall?.version_number).toBe(2)
    expect(insertCall?.is_definitive).toBe(false)
    expect(insertCall?.is_current).toBe(true)
    const payload = insertCall?.json_payload as Record<string, unknown>
    expect(payload.sample_lens_md).toBe(newMd)
    expect(payload.sample_count).toBe(4)
    expect(payload.total_words_analyzed).toBe(800)
    expect(typeof payload.extracted_at).toBe('string')
  })

  /**
   * ENG-173. This saver spreads `priorPayload` WHOLESALE, so without an explicit
   * strip it faithfully carries a legacy `is_definitive` copy forward on every save
   * — quietly resurrecting, one row at a time, the key the data migration deleted.
   * Sample lenses have no Definitive concept at all, so a `true` here is pure
   * garbage that a future reader could still act on.
   *
   * The prior payload below plants exactly that legacy copy. Without this test the
   * `delete priorPayload.is_definitive` line can be removed and the whole suite
   * stays green — a guard nothing holds in place is not a guard.
   */
  it('strips a legacy is_definitive copy out of the prior payload rather than carrying it forward', async () => {
    const { client, spies } = buildClient({
      currentRow: {
        id: PRIOR_VERSION_ID,
        version_number: 1,
        json_payload: {
          sample_lens_md: SAMPLE_MD,
          sample_count: 4,
          // A row the one-shot migration missed, or one written before it ran.
          is_definitive: true,
        },
        lens_type: 'sample',
      },
      insertedRow: { id: NEW_VERSION_ID, version_number: 2 },
    })

    const result = await saveSampleLens(client, {
      workspaceId: WORKSPACE_ID,
      lensId: LENS_ID,
      expectedVersion: 1,
      sampleLensMd: SAMPLE_MD.replace('Punchy.', 'NEW BODY'),
      changedByUserId: USER_ID,
    })
    expect(result.status).toBe('ok')

    const insertCall = spies.insert.mock.calls[0]?.[0] as Record<string, unknown>
    const payload = insertCall.json_payload as Record<string, unknown>
    expect(payload).not.toHaveProperty('is_definitive')
    // The rest of the prior payload still rides along — this strips one key, it is
    // not a payload reset.
    expect(payload.sample_count).toBe(4)
    // And the COLUMN on the new row is the usual sample default, untouched.
    expect(insertCall.is_definitive).toBe(false)
  })

  it('throws when the read fails (so the route surfaces a 500)', async () => {
    const { client } = buildClient({
      currentRow: null,
      readError: { message: 'boom' },
    })

    await expect(
      saveSampleLens(client, {
        workspaceId: WORKSPACE_ID,
        lensId: LENS_ID,
        expectedVersion: 1,
        sampleLensMd: SAMPLE_MD,
        changedByUserId: USER_ID,
      })
    ).rejects.toThrow(/Failed to read current sample version/)
  })

  it('throws when the insert fails', async () => {
    const { client } = buildClient({
      currentRow: {
        id: PRIOR_VERSION_ID,
        version_number: 1,
        json_payload: { sample_lens_md: SAMPLE_MD },
        lens_type: 'sample',
      },
      insertedRow: undefined,
      insertError: { message: 'insert boom' },
    })

    await expect(
      saveSampleLens(client, {
        workspaceId: WORKSPACE_ID,
        lensId: LENS_ID,
        expectedVersion: 1,
        sampleLensMd: SAMPLE_MD,
        changedByUserId: USER_ID,
      })
    ).rejects.toThrow(/Failed to insert new sample version/)
  })
})
