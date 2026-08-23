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
 * Build a thin Supabase client stub that mirrors saveMasterLens's call chain
 * (C-004 variant):
 *
 *   .from('lens_versions')
 *     .select(...).eq(...).eq(...).maybeSingle()                    ← READ current
 *     .update({ is_current: false })
 *        .eq('lens_id', X).eq('is_current', true)
 *        .eq('version_number', expectedVersion)
 *        .select('id, version_number')                              ← CAS clear
 *     (if CAS miss) .select('version_number').eq().eq().maybeSingle()  ← re-read
 *     .insert({...}).select(...).single()                           ← insert new
 *     .update({ is_definitive: false })
 *        .eq().neq().eq()                                           ← paranoia
 *
 * The `casReturnedRows` option drives whether the CAS clear UPDATE matches
 * or not — empty array = stale, one row = ok.
 */
function buildClient(options: {
  currentRow: Record<string, unknown> | null
  readError?: { message: string } | null
  /** CAS clear UPDATE returned rows. Default: one row (matching the
   * expectedVersion, simulating success). Empty array = stale. */
  casReturnedRows?: Array<{ id: string; version_number: number }> | null
  /** Re-read of current row when CAS misses — returns the actual current
   * version_number. */
  rereadVersion?: number | null
  insertedRow?: { id: string; version_number: number; is_definitive: boolean }
  insertError?: { message: string } | null
  /** Error returned by the sibling-demote UPDATE (U1 / KTD5). */
  demoteError?: { message: string } | null
  /**
   * The IN-FORCE (definitive) version row, as `resolveApprovedLensVersion` would return it.
   *
   * ENG-317 KTD6's fallback: when the version being replaced holds no target, the value on the
   * version generation actually reads is used instead, so a null draft cannot launder away a live
   * target through promotion.
   */
  definitiveRow?: Record<string, unknown> | null
}) {
  // ── READ current ──
  const readMaybeSingle = vi
    .fn()
    .mockResolvedValue({
      data: options.currentRow,
      error: options.readError ?? null,
    })
  const readEq2 = vi.fn().mockReturnValue({ maybeSingle: readMaybeSingle })
  const readEq1 = vi.fn().mockReturnValue({ eq: readEq2 })

  // ── Every select AFTER the first: the re-read on a CAS miss, and the ENG-317 carry-forward's
  //    in-force lookup (`resolveApprovedLensVersion`, filtered on `is_definitive`). They are told
  //    apart by their FILTERS rather than by a call counter, because a counter would silently
  //    reorder the two the moment either path gained a query. ──
  const makeFilteredSelect = () => {
    const filters: Record<string, unknown> = {}
    const chain: Record<string, unknown> = {}
    chain.eq = vi.fn((column: string, value: unknown) => {
      filters[column] = value
      return chain
    })
    chain.maybeSingle = vi.fn(async () => {
      if (filters.is_definitive === true) {
        return { data: options.definitiveRow ?? null, error: null }
      }
      return {
        data:
          options.rereadVersion !== undefined && options.rereadVersion !== null
            ? { version_number: options.rereadVersion }
            : null,
        error: null,
      }
    })
    return chain
  }

  let selectCallCount = 0
  const select = vi.fn().mockImplementation(() => {
    selectCallCount++
    if (selectCallCount === 1) {
      // First .select() comes from the READ current chain.
      return { eq: readEq1 }
    }
    // Subsequent .select() calls: the CAS-miss re-read, or the in-force lookup.
    return makeFilteredSelect()
  })

  // ── CAS clear UPDATE: .update().eq().eq().eq().select('id, version_number') ──
  const defaultCasRows = options.casReturnedRows
  const clearSelect = vi.fn().mockResolvedValue({
    data:
      defaultCasRows ??
      // Default: pretend the CAS matched and returned one row.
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

  // ── Sibling-demote UPDATE (.update().eq().eq()) — runs only when the inherited row is
  // Definitive, and now runs BEFORE the insert (U1 / KTD5). The old shape was
  // `.eq().neq().eq()` AFTER the insert; it moved because the partial unique index
  // `lens_versions_one_definitive_per_lens` rejects the two-Definitive window that ordering
  // opened. The chain shape is part of the contract, so the stub mirrors the new one exactly —
  // a stub that accepted both would let the ordering regress silently. ──
  const demoteEq2 = vi.fn().mockResolvedValue({ error: options.demoteError ?? null })
  const demoteEq1 = vi.fn().mockReturnValue({ eq: demoteEq2 })

  // Call ORDER is the thing under test, so record it rather than inferring it from counters.
  const callOrder: string[] = []

  let updateCallCount = 0
  const update = vi.fn().mockImplementation(() => {
    updateCallCount++
    if (updateCallCount === 1) {
      // First update is the CAS clear path.
      callOrder.push('cas-clear')
      return { eq: clearEq1 }
    }
    // Second+ update is the sibling demote.
    callOrder.push('demote')
    return { eq: demoteEq1 }
  })

  const insertSingle = vi.fn().mockResolvedValue({
    data: options.insertedRow ?? null,
    error: options.insertError ?? null,
  })
  const insertSelect = vi.fn().mockReturnValue({ single: insertSingle })
  const insert = vi.fn().mockImplementation(() => {
    callOrder.push('insert')
    return { select: insertSelect }
  })

  const from = vi.fn().mockReturnValue({ select, update, insert })
  return {
    client: { from } as never,
    callOrder,
    spies: {
      from,
      select,
      update,
      insert,
      insertSingle,
      readEq1,
      clearEq1,
      clearEq2,
      clearEq3,
      clearSelect,
      demoteEq1,
      demoteEq2,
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

  it('returns stale when the CAS clear UPDATE matches zero rows (expected_version moved)', async () => {
    // C-004: the JS-side version check is gone. The CAS clear UPDATE has
    // version_number=expectedVersion in its predicate; if the database row
    // has version_number=3 and the caller passed expected_version=2, the
    // UPDATE matches zero rows. The saver then re-reads to surface the
    // actual current version_number.
    const { client, spies } = buildClient({
      currentRow: {
        id: PRIOR_VERSION_ID,
        version_number: 3,
        is_definitive: false,
        json_payload: {},
        lens_type: 'master',
      },
      casReturnedRows: [], // CAS missed — expected_version did not match.
      rereadVersion: 3,
    })

    const result = await saveMasterLens(client, {
      workspaceId: WORKSPACE_ID,
      lensId: LENS_ID,
      expectedVersion: 2,
      masterLensMd: VALID_MASTER_MD,
      changedByUserId: USER_ID,
    })

    expect(result).toEqual({ status: 'stale', currentVersion: 3 })
    // INSERT must NOT have fired — the CAS missed.
    expect(spies.insert).not.toHaveBeenCalled()
    // CAS predicate fires the three eqs in order: lens_id, is_current, version_number.
    expect(spies.clearEq1).toHaveBeenCalledWith('lens_id', LENS_ID)
    expect(spies.clearEq2).toHaveBeenCalledWith('is_current', true)
    expect(spies.clearEq3).toHaveBeenCalledWith('version_number', 2)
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

    // ...on the COLUMN, and NOWHERE ELSE (ENG-173). This save used to copy the
    // column into the payload too, which is where the drift came from: the
    // sibling-demote UPDATE below and `promote_master_to_definitive` both move the
    // column only, so the blob went stale the moment either ran. This is the
    // Definitive case specifically, because a `false` copy would be indistinguishable
    // from an absent key in a truthiness check — only `true` proves the absence.
    const insertArg = spies.insert.mock.calls[0]?.[0] as Record<string, unknown>
    expect(insertArg.json_payload).not.toHaveProperty('is_definitive')
  })

  it('demotes the prior Definitive BEFORE inserting the new one (U1 / KTD5)', async () => {
    // The ordering IS the fix. `lens_versions_one_definitive_per_lens` is a partial unique index
    // on (lens_id) WHERE is_definitive, so the old insert-then-demote order put two Definitive
    // rows on one lens transiently and every save of a Definitive lens would 23505 → 500.
    // `__tests__/integration/lens-definitive-guard.test.ts` proves that against a real database;
    // this asserts the statement order that avoids it.
    const { client, callOrder, spies } = buildClient({
      currentRow: {
        id: PRIOR_VERSION_ID,
        version_number: 5,
        is_definitive: true,
        json_payload: {},
        lens_type: 'master',
      },
      insertedRow: { id: NEW_VERSION_ID, version_number: 6, is_definitive: true },
    })

    const result = await saveMasterLens(client, {
      workspaceId: WORKSPACE_ID,
      lensId: LENS_ID,
      expectedVersion: 5,
      masterLensMd: VALID_MASTER_MD,
      changedByUserId: USER_ID,
    })

    expect(result.status).toBe('ok')
    expect(callOrder).toEqual(['cas-clear', 'demote', 'insert'])
    // The demote targets every Definitive row on the lens — there is no new row to exclude yet,
    // which is why the old `.neq('id', inserted.id)` is gone rather than merely reordered.
    expect(spies.demoteEq1).toHaveBeenCalledWith('lens_id', LENS_ID)
    expect(spies.demoteEq2).toHaveBeenCalledWith('is_definitive', true)
  })

  it('aborts the save when the demote fails, rather than logging and inserting anyway', async () => {
    // The old code console.error'd and carried on. That is the failure this unit cannot tolerate
    // any more: continuing to the insert either hits the unique index (a 500 the operator cannot
    // act on) or, with the index dropped, silently recreates the two-Definitive state.
    const { client, callOrder } = buildClient({
      currentRow: {
        id: PRIOR_VERSION_ID,
        version_number: 5,
        is_definitive: true,
        json_payload: {},
        lens_type: 'master',
      },
      demoteError: { message: 'connection reset' },
      insertedRow: { id: NEW_VERSION_ID, version_number: 6, is_definitive: true },
    })

    await expect(
      saveMasterLens(client, {
        workspaceId: WORKSPACE_ID,
        lensId: LENS_ID,
        expectedVersion: 5,
        masterLensMd: VALID_MASTER_MD,
        changedByUserId: USER_ID,
      })
    ).rejects.toThrow(/demote prior Definitive/i)

    expect(callOrder).toEqual(['cas-clear', 'demote'])
  })

  it('does not demote at all when the current version is a draft', async () => {
    // A draft save inserts is_definitive=false, which cannot collide with the index. Demoting
    // here would strip Definitive off a sibling row for no reason.
    const { client, callOrder } = buildClient({
      currentRow: {
        id: PRIOR_VERSION_ID,
        version_number: 2,
        is_definitive: false,
        json_payload: {},
        lens_type: 'master',
      },
      insertedRow: { id: NEW_VERSION_ID, version_number: 3, is_definitive: false },
    })

    const result = await saveMasterLens(client, {
      workspaceId: WORKSPACE_ID,
      lensId: LENS_ID,
      expectedVersion: 2,
      masterLensMd: VALID_MASTER_MD,
      changedByUserId: USER_ID,
    })

    expect(result.status).toBe('ok')
    expect(callOrder).toEqual(['cas-clear', 'insert'])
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

  it('C-004: concurrent saves race cleanly — the loser sees stale, not a 500', async () => {
    // Race scenario: AM A and AM B both opened the lens at version_number=5.
    // A's save lands first — the CAS UPDATE matches and the new row at
    // version_number=6 is inserted. The DB row for version 5 is now
    // is_current=false.
    //
    // B's save arrives. The READ returns the new current row (v6), but
    // B's CAS clear UPDATE looks for (is_current=true AND version_number=5)
    // — that combination no longer matches any row. The UPDATE matches zero
    // rows; the saver re-reads (v6) and returns stale with currentVersion=6.
    // No 23505. No 500. Same status the JS check used to surface, but now
    // honestly resolved by the database.
    const { client, spies } = buildClient({
      currentRow: {
        id: PRIOR_VERSION_ID,
        version_number: 6, // A already bumped it to 6
        is_definitive: false,
        json_payload: {},
        lens_type: 'master',
      },
      casReturnedRows: [], // CAS misses — no row has (is_current=true, version_number=5)
      rereadVersion: 6,
    })

    const result = await saveMasterLens(client, {
      workspaceId: WORKSPACE_ID,
      lensId: LENS_ID,
      expectedVersion: 5, // B's stale view
      masterLensMd: VALID_MASTER_MD,
      changedByUserId: USER_ID,
    })

    expect(result).toEqual({ status: 'stale', currentVersion: 6 })
    expect(spies.insert).not.toHaveBeenCalled()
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

/**
 * ENG-317 R9 / KTD6 — the article-length target survives a markdown SAVE.
 *
 * The twin of the generator's carry-forward, and written separately on purpose: there are two
 * producers of a master version, and a carry-forward wired into one of them ships half-working
 * while looking done. An operator who edits the markdown and one who regenerates must both keep
 * the length their client's own samples measured.
 */
describe('the target travels to the new version; attestations do not (R9, AE7)', () => {
  function priorRow(overrides: Record<string, unknown> = {}) {
    return {
      id: PRIOR_VERSION_ID,
      version_number: 3,
      is_definitive: true,
      json_payload: {},
      lens_type: 'master',
      ...overrides,
    }
  }

  function save(client: never) {
    return saveMasterLens(client, {
      workspaceId: WORKSPACE_ID,
      lensId: LENS_ID,
      expectedVersion: 3,
      masterLensMd: VALID_MASTER_MD,
      changedByUserId: USER_ID,
    })
  }

  const insertedRow = (spies: { insert: ReturnType<typeof vi.fn> }) =>
    spies.insert.mock.calls[0][0] as Record<string, unknown>

  it('copies the replaced version’s target onto the new row (AE7)', async () => {
    const { client, spies } = buildClient({
      currentRow: priorRow({
        writer_target_article_words: 700,
        // On the row and deliberately not copied — a band is an attestation about prose the new
        // version does not contain.
        writer_article_min_words: 600,
        writer_article_max_words: 800,
      }),
      insertedRow: { id: NEW_VERSION_ID, version_number: 4, is_definitive: true },
    })

    const result = await save(client)

    expect(result.status).toBe('ok')
    expect(insertedRow(spies).writer_target_article_words).toBe(700)
  })

  it('carries no band and no confirmation attribution (AE7, second half)', async () => {
    const { client, spies } = buildClient({
      currentRow: priorRow({
        writer_target_article_words: 700,
        writer_article_min_words: 600,
        writer_article_max_words: 800,
        writer_constraints_confirmed_at: '2026-08-07T00:00:00Z',
        writer_constraints_confirmed_by: USER_ID,
        writer_constraints_confirmed_by_name: 'Andre',
      }),
      insertedRow: { id: NEW_VERSION_ID, version_number: 4, is_definitive: true },
    })

    await save(client)

    const row = insertedRow(spies)
    for (const forbidden of [
      'writer_article_min_words',
      'writer_article_max_words',
      'writer_constraints_confirmed_at',
      'writer_constraints_confirmed_by',
      'writer_constraints_confirmed_by_name',
    ]) {
      // Mutation that kills this: `...current` in the insert payload. It would make every one of
      // these travel, putting a person's name on prose they never read.
      expect(Object.keys(row), forbidden).not.toContain(forbidden)
    }
  })

  it('falls back to the IN-FORCE version when the replaced one holds no target', async () => {
    const { client, spies } = buildClient({
      currentRow: priorRow({ is_definitive: false, writer_target_article_words: null }),
      definitiveRow: { id: 'v-definitive', writer_target_article_words: 700 },
      insertedRow: { id: NEW_VERSION_ID, version_number: 4, is_definitive: false },
    })

    await save(client)

    expect(insertedRow(spies).writer_target_article_words).toBe(700)
  })

  it('invents nothing when neither version states a length', async () => {
    const { client, spies } = buildClient({
      currentRow: priorRow({ is_definitive: false, writer_target_article_words: null }),
      definitiveRow: null,
      insertedRow: { id: NEW_VERSION_ID, version_number: 4, is_definitive: false },
    })

    await save(client)

    expect(insertedRow(spies).writer_target_article_words).toBeNull()
  })

  it('drops an out-of-band stored value rather than carrying it forward', async () => {
    // A hand-run UPDATE bypasses both the API bound and the CHECK on an older database. Copying an
    // implausible value forward would carry the defect into every future version.
    const { client, spies } = buildClient({
      currentRow: priorRow({ is_definitive: false, writer_target_article_words: 40_000 }),
      definitiveRow: null,
      insertedRow: { id: NEW_VERSION_ID, version_number: 4, is_definitive: false },
    })

    await save(client)

    expect(insertedRow(spies).writer_target_article_words).toBeNull()
  })
})
