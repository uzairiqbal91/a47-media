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
 * Build a thin Supabase client stub that mirrors saveMasterLens's call chain (ENG-388 shape):
 *
 *   .from('lens_versions')
 *     .select(...).eq(...).eq(...).maybeSingle()      ← READ current (shape, inheritance, payload)
 *     .select(...).eq('is_definitive', true)…         ← ENG-317 in-force target lookup
 *   .rpc('save_master_lens_version', {…})             ← ALL THREE WRITES, one transaction
 *
 * `insertedRow` describes the success case (it names what the RPC returns, and is synthesised into
 * an `ok` row); `staleVersion` the conflict case; `rpcRow` / `rpcError` the rest.
 */
function buildClient(options: {
  currentRow: Record<string, unknown> | null
  readError?: { message: string } | null
  /**
   * The row `save_master_lens_version` returns on success — described the way the old stub
   * described its INSERT, so the tests read the same. Synthesised into an `ok` RPC row.
   */
  insertedRow?: { id: string; version_number: number; is_definitive: boolean }
  /** The RPC answered `stale`, reporting this as the version the operator must reload. */
  staleVersion?: number | null
  /** A raw RETURNS TABLE row, for verdicts the two shortcuts above cannot express. */
  rpcRow?: Record<string, unknown> | null
  /** The RPC call itself failed (deadlock, connection reset, …). */
  rpcError?: { message: string } | null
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

  // ── Every select AFTER the first is the ENG-317 carry-forward's in-force lookup
  //    (`resolveApprovedLensVersion`, filtered on `is_definitive`). The CAS-miss re-read that used
  //    to share this path is gone: the RPC reports the current version in its own `stale` row, so
  //    there is nothing left to re-read. Still matched on the FILTER rather than a call counter — a
  //    counter would silently reorder the moment either path gained a query. ──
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
      return { data: null, error: null }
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
    return makeFilteredSelect()
  })

  // ── The three writes, now ONE rpc (ENG-388) ──
  //
  // This stub used to model a CAS-clear UPDATE, a sibling-demote UPDATE and an INSERT as three
  // separate PostgREST chains, and asserted their ORDER. That order is no longer the saver's to get
  // right: `save_master_lens_version` holds all three in one transaction, so the sequencing is a
  // property of the function body, verified against a real database (see the migration's own
  // BEGIN/ROLLBACK verification and `__tests__/integration/lens-definitive-guard.test.ts`).
  //
  // What remains testable HERE is the seam: what the saver reads, what it hands the RPC, and how it
  // maps each verdict back. So `update` and `insert` are deliberately absent from the stub — if the
  // saver ever reaches for a direct write again, it fails with a missing-method TypeError rather
  // than quietly passing.
  const rpcRow = (() => {
    if (options.rpcRow !== undefined) return options.rpcRow
    if (options.staleVersion !== undefined && options.staleVersion !== null) {
      return {
        status: 'stale',
        version_id: null,
        version_number: null,
        is_definitive: null,
        current_version: options.staleVersion,
      }
    }
    const inserted = options.insertedRow
    if (!inserted) return null
    return {
      status: 'ok',
      version_id: inserted.id,
      version_number: inserted.version_number,
      is_definitive: inserted.is_definitive,
      current_version: inserted.version_number,
    }
  })()

  const rpc = vi.fn().mockResolvedValue({
    data: options.rpcError ? null : rpcRow ? [rpcRow] : [],
    error: options.rpcError ?? null,
  })

  const from = vi.fn().mockReturnValue({ select })
  return {
    client: { from, rpc } as never,
    spies: { from, select, rpc, readEq1 },
  }
}

/** The arguments the saver handed `save_master_lens_version`. */
function rpcArgs(spies: { rpc: ReturnType<typeof vi.fn> }): Record<string, unknown> {
  expect(spies.rpc).toHaveBeenCalledWith('save_master_lens_version', expect.anything())
  return spies.rpc.mock.calls[0][1] as Record<string, unknown>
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

  it('returns stale when the RPC reports the version moved (expected_version no longer current)', async () => {
    // C-004: the JS-side version check is gone, and since ENG-388 the optimistic lock lives inside
    // `save_master_lens_version` too. The saver hands it the version the caller read; the function
    // compares under a lock on the parent `lenses` row and answers `stale` with the version to
    // reload. Nothing is written.
    const { client, spies } = buildClient({
      currentRow: {
        id: PRIOR_VERSION_ID,
        version_number: 3,
        is_definitive: false,
        json_payload: {},
        lens_type: 'master',
      },
      staleVersion: 3,
    })

    const result = await saveMasterLens(client, {
      workspaceId: WORKSPACE_ID,
      lensId: LENS_ID,
      expectedVersion: 2,
      masterLensMd: VALID_MASTER_MD,
      changedByUserId: USER_ID,
    })

    expect(result).toEqual({ status: 'stale', currentVersion: 3 })
    // The version the caller believed current is what the lock is taken against — passing the
    // freshly-read 3 instead would make the CAS unfalsifiable and every save win.
    expect(rpcArgs(spies)).toMatchObject({ p_lens_id: LENS_ID, p_expected_version: 2 })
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

    // Definitive INHERITANCE is the RPC's: it reads the flag off the row it is superseding rather
    // than being told, so no caller can hand it `is_definitive: true` and promote a draft. The
    // saver's side of the contract is the identity and the actor.
    expect(rpcArgs(spies)).toMatchObject({
      p_lens_id: LENS_ID,
      p_expected_version: 5,
      p_changed_by: USER_ID,
    })
    expect(Object.keys(rpcArgs(spies))).not.toContain('p_is_definitive')

    // The flag lives on the COLUMN and NOWHERE ELSE (ENG-173). This save used to copy it into the
    // payload too, which is where the drift came from: the demote and `promote_master_to_definitive`
    // both move the column only, so the blob went stale the moment either ran. Asserted on the
    // Definitive case specifically, because a `false` copy would be indistinguishable from an absent
    // key in a truthiness check — only `true` proves the absence.
    expect(rpcArgs(spies).p_json_payload).not.toHaveProperty('is_definitive')
  })

  it('performs no direct write of its own — the three writes belong to the transaction (ENG-388)', async () => {
    // The clear, the demote and the insert used to be three separate PostgREST calls here, and the
    // demote COMMITTED before the insert: a failure in between left the lens with no Definitive
    // version and `prepareRun` refusing to generate for that workspace. The ordering that avoids the
    // `lens_versions_one_definitive_per_lens` collision, and the atomicity that makes the
    // intermediate state unobservable, are now both inside `save_master_lens_version` — verified
    // against a real database, not stubbed here.
    //
    // This asserts the property that keeps it that way: the stub exposes NO `update` and NO
    // `insert`, so any direct write reintroduced into the saver throws instead of passing quietly.
    const { client, spies } = buildClient({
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
    expect(spies.rpc).toHaveBeenCalledTimes(1)
    expect(spies.rpc).toHaveBeenCalledWith('save_master_lens_version', expect.anything())
  })

  it('throws rather than reporting success when the transaction fails', async () => {
    // The pre-ENG-388 code console.error'd a failed demote and carried on to the insert. Nothing
    // may swallow a failure here: a save that half-happened and reports `ok` is how a lens ends up
    // with no Definitive version and nobody looking.
    const { client } = buildClient({
      currentRow: {
        id: PRIOR_VERSION_ID,
        version_number: 5,
        is_definitive: true,
        json_payload: {},
        lens_type: 'master',
      },
      rpcError: { message: 'connection reset' },
    })

    await expect(
      saveMasterLens(client, {
        workspaceId: WORKSPACE_ID,
        lensId: LENS_ID,
        expectedVersion: 5,
        masterLensMd: VALID_MASTER_MD,
        changedByUserId: USER_ID,
      })
    ).rejects.toThrow(/connection reset/i)
  })

  it('throws rather than reporting success when the transaction returns no row', async () => {
    const { client } = buildClient({
      currentRow: {
        id: PRIOR_VERSION_ID,
        version_number: 5,
        is_definitive: true,
        json_payload: {},
        lens_type: 'master',
      },
      rpcRow: null,
    })

    await expect(
      saveMasterLens(client, {
        workspaceId: WORKSPACE_ID,
        lensId: LENS_ID,
        expectedVersion: 5,
        masterLensMd: VALID_MASTER_MD,
        changedByUserId: USER_ID,
      })
    ).rejects.toThrow(/no row/i)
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

    // A draft stays a draft, and the RPC does not demote anything — a draft save cannot collide
    // with the partial unique index, and demoting here would strip Definitive off a sibling row for
    // no reason. That branch (`IF v_current.is_definitive`) lives in the function body.
    expect(rpcArgs(spies)).toMatchObject({ p_lens_id: LENS_ID, p_expected_version: 2 })
  })

  it('C-004: concurrent saves race cleanly — the loser sees stale, not a 500', async () => {
    // Race scenario: AM A and AM B both opened the lens at version_number=5.
    // A's save lands first — the CAS UPDATE matches and the new row at
    // version_number=6 is inserted. The DB row for version 5 is now
    // is_current=false.
    //
    // B's save arrives carrying expected_version=5. Since ENG-388 the comparison happens inside the
    // transaction, under a lock on the parent `lenses` row, and answers `stale` with 6 — the version
    // B must reload. No 23505. No 500.
    //
    // The lock is on `lenses` rather than on the current-version row for exactly this case: locking
    // the version row would let B's predicate stop matching once A flipped `is_current`, and B would
    // get `not_found` — a 404 where the operator needs a 409 telling them to reload.
    const { client, spies } = buildClient({
      currentRow: {
        id: PRIOR_VERSION_ID,
        version_number: 6, // A already bumped it to 6
        is_definitive: false,
        json_payload: {},
        lens_type: 'master',
      },
      staleVersion: 6,
    })

    const result = await saveMasterLens(client, {
      workspaceId: WORKSPACE_ID,
      lensId: LENS_ID,
      expectedVersion: 5, // B's stale view
      masterLensMd: VALID_MASTER_MD,
      changedByUserId: USER_ID,
    })

    expect(result).toEqual({ status: 'stale', currentVersion: 6 })
    expect(rpcArgs(spies).p_expected_version).toBe(5)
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

    expect(rpcArgs(spies).p_json_payload).toMatchObject({ client_metadata: priorMeta })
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

  // ENG-388 moved the write into `save_master_lens_version`, so the target now travels as the
  // `p_carried_target` ARGUMENT rather than a column on a JS-built insert. The resolution itself is
  // still TypeScript (`targetToCarryForward` falls back through `resolveApprovedLensVersion`), which
  // is why this whole describe block is still a unit test and not a database one.
  const carriedTarget = (spies: { rpc: ReturnType<typeof vi.fn> }) =>
    rpcArgs(spies).p_carried_target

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
    expect(carriedTarget(spies)).toBe(700)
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

    // Since ENG-388 the row is built inside `save_master_lens_version` from a fixed column list, so
    // the band and the confirmation columns cannot travel by construction. What is still worth
    // pinning is the SEAM: the saver may hand the transaction exactly one writer value — the target
    // — and nothing that carries an attestation. A person's name must never land on prose they
    // never read, whichever side builds the row.
    const args = rpcArgs(spies)
    const payload = args.p_json_payload as Record<string, unknown>
    for (const forbidden of [
      'writer_article_min_words',
      'writer_article_max_words',
      'writer_constraints_confirmed_at',
      'writer_constraints_confirmed_by',
      'writer_constraints_confirmed_by_name',
    ]) {
      expect(Object.keys(args), `${forbidden} reached the RPC arguments`)
        .not.toContain(`p_${forbidden}`)
      expect(Object.keys(payload), `${forbidden} rode along inside the payload`)
        .not.toContain(forbidden)
    }
    // The target is the ONE writer value that travels, and it travels alone.
    expect(Object.keys(args).filter((k) => k.startsWith('p_carried'))).toEqual(['p_carried_target'])
  })

  it('falls back to the IN-FORCE version when the replaced one holds no target', async () => {
    const { client, spies } = buildClient({
      currentRow: priorRow({ is_definitive: false, writer_target_article_words: null }),
      definitiveRow: { id: 'v-definitive', writer_target_article_words: 700 },
      insertedRow: { id: NEW_VERSION_ID, version_number: 4, is_definitive: false },
    })

    await save(client)

    expect(carriedTarget(spies)).toBe(700)
  })

  it('invents nothing when neither version states a length', async () => {
    const { client, spies } = buildClient({
      currentRow: priorRow({ is_definitive: false, writer_target_article_words: null }),
      definitiveRow: null,
      insertedRow: { id: NEW_VERSION_ID, version_number: 4, is_definitive: false },
    })

    await save(client)

    expect(carriedTarget(spies)).toBeNull()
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

    expect(carriedTarget(spies)).toBeNull()
  })
})
