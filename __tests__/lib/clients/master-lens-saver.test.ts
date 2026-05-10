/**
 * Tests for `src/lib/clients/master-lens-saver.ts` (U7).
 *
 * We assert:
 *   - not_found when there is no current version
 *   - stale when expected_version doesn't match
 *   - validation_error when supplied markdown lacks structural components
 *   - ok on a Definitive version preserves is_definitive on the new row
 *   - ok on a draft version inserts a draft (is_definitive = false)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { saveMasterLens } from '@/lib/clients/master-lens-saver'

const WORKSPACE_ID = '11111111-1111-1111-1111-111111111111'
const LENS_ID = '22222222-2222-2222-2222-222222222222'
const PRIOR_VERSION_ID = '33333333-3333-3333-3333-333333333333'
const NEW_VERSION_ID = '44444444-4444-4444-4444-444444444444'
const USER_ID = '55555555-5555-5555-5555-555555555555'

const VALID_MASTER_MD = `# Acme — Brand Voice & Editorial Profile

> **Card Summary**
> - **Tone:** Sharp, plain
> - **Topics:** Business · Tech
> - **Audience:** Operators
> - **Editorial perspective:** Follow the money
> - **Primary success metric:** Forward to a colleague
> - **Summary:** Operator-grade business intelligence.

---

## Brand Voice & Personality

> "Plain English."
> — Sarah, onboarding interview

Acme writes confidently.

---

## Target Audience

> "Operators."
> — Sarah, onboarding interview

Mid-market operators.

---

## Topics Covered

> "Money, power."
> — Sarah, onboarding interview

Business, tech.

---

## Tone & Style

> "Sharp."
> — Sarah, onboarding interview

Short paragraphs.

---

## Editorial Perspective

> "Follow money."
> — Sarah, onboarding interview

Operator-led.

---

## Content Goals

> "Forward."
> — Sarah, onboarding interview

Educate, signal taste.

---

## Voice Fidelity Sample

> Consider a scenario.

---

## Metadata

| Field | Value |
|---|---|
| Generated at | 2026-05-11T00:00:00Z |
`

/**
 * Build a thin Supabase client stub that mirrors saveMasterLens's call chain:
 *
 *   .from('lens_versions')
 *     .select(...).eq(...).eq(...).is(...).maybeSingle()   ← READ current
 *     .update({ is_current: false }).eq(...).eq(...)        ← clear prior
 *     .insert({...}).select(...).single()                   ← insert new
 *     .update({ is_definitive: false }).eq(...).neq(...).eq(...)  ← paranoia
 */
function buildClient(options: {
  currentRow: Record<string, unknown> | null
  readError?: { message: string } | null
  insertedRow?: { id: string; version_number: number; is_definitive: boolean }
  insertError?: { message: string } | null
}) {
  const readMaybeSingle = vi
    .fn()
    .mockResolvedValue({
      data: options.currentRow,
      error: options.readError ?? null,
    })
  const readIs = vi.fn().mockReturnValue({ maybeSingle: readMaybeSingle })
  const readEq2 = vi.fn().mockReturnValue({ is: readIs })
  const readEq1 = vi.fn().mockReturnValue({ eq: readEq2 })
  const select = vi.fn().mockReturnValue({ eq: readEq1 })

  const clearEq2 = vi.fn().mockResolvedValue({ error: null })
  const clearEq1 = vi.fn().mockReturnValue({ eq: clearEq2 })
  // The .update().eq().eq() chain is used both for "clear prior is_current"
  // and the paranoia "clear other is_definitive". The paranoia chain has
  // an extra .neq().eq(); we wire a flexible double-update stub.
  const paranoiaEq = vi.fn().mockResolvedValue({ error: null })
  const paranoiaNeq = vi.fn().mockReturnValue({ eq: paranoiaEq })
  const paranoiaEq1 = vi.fn().mockReturnValue({ neq: paranoiaNeq })

  let updateCallCount = 0
  const update = vi.fn().mockImplementation(() => {
    updateCallCount++
    if (updateCallCount === 1) {
      // First update is the "clear prior is_current" path.
      return { eq: clearEq1 }
    }
    // Second+ update is the paranoia path.
    return { eq: paranoiaEq1 }
  })

  const insertSingle = vi.fn().mockResolvedValue({
    data: options.insertedRow ?? null,
    error: options.insertError ?? null,
  })
  const insertSelect = vi.fn().mockReturnValue({ single: insertSingle })
  const insert = vi.fn().mockReturnValue({ select: insertSelect })

  const from = vi.fn().mockReturnValue({ select, update, insert })
  return {
    client: { from } as never,
    spies: {
      from,
      select,
      update,
      insert,
      insertSingle,
      readEq1,
    },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('saveMasterLens', () => {
  it('returns not_found when no current version exists', async () => {
    const { client } = buildClient({ currentRow: null })

    const result = await saveMasterLens(client, {
      workspaceId: WORKSPACE_ID,
      lensId: LENS_ID,
      expectedVersion: 1,
      masterLensMd: VALID_MASTER_MD,
      changedByUserId: USER_ID,
    })

    expect(result).toEqual({ status: 'not_found' })
  })

  it('returns not_found when current version is not lens_type=master', async () => {
    const { client } = buildClient({
      currentRow: {
        id: PRIOR_VERSION_ID,
        version_number: 1,
        is_definitive: false,
        json_payload: {},
        lens_type: 'sample', // wrong type — defensive 404
      },
    })

    const result = await saveMasterLens(client, {
      workspaceId: WORKSPACE_ID,
      lensId: LENS_ID,
      expectedVersion: 1,
      masterLensMd: VALID_MASTER_MD,
      changedByUserId: USER_ID,
    })

    expect(result).toEqual({ status: 'not_found' })
  })

  it('returns stale with the current version number on mismatch', async () => {
    const { client } = buildClient({
      currentRow: {
        id: PRIOR_VERSION_ID,
        version_number: 3,
        is_definitive: false,
        json_payload: {},
        lens_type: 'master',
      },
    })

    const result = await saveMasterLens(client, {
      workspaceId: WORKSPACE_ID,
      lensId: LENS_ID,
      expectedVersion: 2,
      masterLensMd: VALID_MASTER_MD,
      changedByUserId: USER_ID,
    })

    expect(result).toEqual({ status: 'stale', currentVersion: 3 })
  })

  it('returns validation_error when supplied markdown is malformed', async () => {
    const { client } = buildClient({
      currentRow: {
        id: PRIOR_VERSION_ID,
        version_number: 1,
        is_definitive: false,
        json_payload: {},
        lens_type: 'master',
      },
    })

    const result = await saveMasterLens(client, {
      workspaceId: WORKSPACE_ID,
      lensId: LENS_ID,
      expectedVersion: 1,
      masterLensMd: '# Just a title — not a master lens',
      changedByUserId: USER_ID,
    })

    expect(result.status).toBe('validation_error')
  })

  it('on a Definitive version: inserts new version with is_definitive=true', async () => {
    const { client, spies } = buildClient({
      currentRow: {
        id: PRIOR_VERSION_ID,
        version_number: 5,
        is_definitive: true,
        json_payload: { client_metadata: { publication_name: 'Acme' } },
        lens_type: 'master',
      },
      insertedRow: {
        id: NEW_VERSION_ID,
        version_number: 6,
        is_definitive: true,
      },
    })

    const result = await saveMasterLens(client, {
      workspaceId: WORKSPACE_ID,
      lensId: LENS_ID,
      expectedVersion: 5,
      masterLensMd: VALID_MASTER_MD,
      changedByUserId: USER_ID,
    })

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.isDefinitive).toBe(true)
      expect(result.versionNumber).toBe(6)
    }

    // The INSERT call should carry is_definitive: true.
    expect(spies.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        lens_id: LENS_ID,
        version_number: 6,
        is_definitive: true,
        lens_type: 'master',
        created_by: USER_ID,
      })
    )
  })

  it('on a draft version: inserts new version with is_definitive=false', async () => {
    const { client, spies } = buildClient({
      currentRow: {
        id: PRIOR_VERSION_ID,
        version_number: 2,
        is_definitive: false,
        json_payload: {},
        lens_type: 'master',
      },
      insertedRow: {
        id: NEW_VERSION_ID,
        version_number: 3,
        is_definitive: false,
      },
    })

    const result = await saveMasterLens(client, {
      workspaceId: WORKSPACE_ID,
      lensId: LENS_ID,
      expectedVersion: 2,
      masterLensMd: VALID_MASTER_MD,
      changedByUserId: USER_ID,
    })

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.isDefinitive).toBe(false)
      expect(result.versionNumber).toBe(3)
    }

    expect(spies.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        lens_id: LENS_ID,
        version_number: 3,
        is_definitive: false,
      })
    )
  })

  it('preserves prior client_metadata when the new parse misses it', async () => {
    const priorMeta = {
      publication_name: 'Acme',
      interview_am_name: 'Andre',
      conflicts_resolved_samples_won: 4,
    }
    const { client, spies } = buildClient({
      currentRow: {
        id: PRIOR_VERSION_ID,
        version_number: 1,
        is_definitive: false,
        json_payload: { client_metadata: priorMeta },
        lens_type: 'master',
      },
      insertedRow: {
        id: NEW_VERSION_ID,
        version_number: 2,
        is_definitive: false,
      },
    })

    await saveMasterLens(client, {
      workspaceId: WORKSPACE_ID,
      lensId: LENS_ID,
      expectedVersion: 1,
      masterLensMd: VALID_MASTER_MD,
      changedByUserId: USER_ID,
    })

    expect(spies.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        json_payload: expect.objectContaining({
          client_metadata: priorMeta,
        }),
      })
    )
  })
})
