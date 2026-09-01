/**
 * ENG-388 — a master-lens save performs its three writes in ONE transaction.
 *
 * Before this, `saveMasterLens` issued three separate PostgREST calls: a CAS clear of `is_current`,
 * a demote of the prior Definitive version, and the insert of the new one. The demote COMMITTED
 * before the insert ran, so any failure or process death in between left the lens holding no
 * Definitive version at all — `resolveApprovedLensVersion` falls to `awaiting_promotion` and
 * `prepareRun` then REFUSES to generate for that workspace. A compensating restore on the
 * insert-error path narrowed the window; only a transaction removes it.
 *
 * What these tests pin is the property, not the plumbing: **the saver must not write to
 * `lens_versions` directly at all.** The fake client below throws if anything reaches
 * `.from('lens_versions').update()` or `.insert()`, so re-introducing any one of the three writes
 * outside the RPC fails here rather than in production at 3am.
 *
 * The RPC body itself (status branches, lock placement, Definitive inheritance, the 42702 column
 * ambiguity) was verified directly against the database inside a BEGIN/ROLLBACK before it was
 * applied; that is not re-testable from here without a live Postgres.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/clients/master-lens-validator', () => ({
  validateMasterLensStructure: () => ({ valid: true, missing: [] }),
}))
vi.mock('@/lib/clients/master-lens-parser', () => ({
  parseMasterMarkdown: () => ({
    lensData: { tone: 'clinical' },
    cardSummary: 'summary',
    signatureQuotes: {},
    fidelitySample: '',
    additionalContext: null,
    metadataTable: {},
  }),
}))
vi.mock('@/lib/clients/lens-target-carry-forward', () => ({
  targetToCarryForward: async () => 198,
}))

import { saveMasterLens } from '@/lib/clients/master-lens-saver'

const CURRENT_ROW = {
  id: 'ver-7',
  version_number: 7,
  is_definitive: true,
  json_payload: { existing: true },
  lens_type: 'master',
  writer_target_article_words: 198,
}

interface Call { name: string; args: unknown }

function makeClient(rpcResult: unknown, opts: { currentRow?: unknown } = {}) {
  const calls: Call[] = []
  const client = {
    from(table: string) {
      const builder: Record<string, unknown> = {}
      Object.assign(builder, {
        select: () => builder,
        eq: () => builder,
        maybeSingle: async () => ({
          data: 'currentRow' in opts ? opts.currentRow : CURRENT_ROW,
          error: null,
        }),
        // The whole point of ENG-388: these must never be reached for lens_versions.
        update: () => {
          throw new Error(`DIRECT WRITE ESCAPED THE TRANSACTION: ${table}.update()`)
        },
        insert: () => {
          throw new Error(`DIRECT WRITE ESCAPED THE TRANSACTION: ${table}.insert()`)
        },
      })
      return builder
    },
    async rpc(name: string, args: unknown) {
      calls.push({ name, args })
      return rpcResult
    },
  }
  return { client, calls }
}

const PARAMS = {
  workspaceId: 'ws-1',
  lensId: 'lens-1',
  expectedVersion: 7,
  masterLensMd: '# Master',
  changedByUserId: 'user-1',
}

describe('ENG-388 — saveMasterLens writes through one transaction', () => {
  let warn: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    warn = vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('performs no direct lens_versions write — every write goes through the RPC', async () => {
    const { client, calls } = makeClient({
      data: [{ status: 'ok', version_id: 'ver-8', version_number: 8, is_definitive: true, current_version: 8 }],
      error: null,
    })

    // The fake throws on .update()/.insert(); reaching 'ok' proves neither was called.
    const result = await saveMasterLens(client as never, PARAMS)

    expect(result.status).toBe('ok')
    expect(calls).toHaveLength(1)
    expect(calls[0].name).toBe('save_master_lens_version')
  })

  it('hands the RPC the identity and the optimistic-lock version, never a raw predicate', async () => {
    const { client, calls } = makeClient({
      data: [{ status: 'ok', version_id: 'ver-8', version_number: 8, is_definitive: true, current_version: 8 }],
      error: null,
    })

    await saveMasterLens(client as never, PARAMS)

    expect(calls[0].args).toMatchObject({
      p_lens_id: 'lens-1',
      p_expected_version: 7,
      p_changed_by: 'user-1',
      // ENG-317 R9 — the ONE writer column a new version inherits.
      p_carried_target: 198,
    })
  })

  it('returns the new version and its inherited Definitive flag from the RPC row', async () => {
    const { client } = makeClient({
      data: [{ status: 'ok', version_id: 'ver-8', version_number: 8, is_definitive: true, current_version: 8 }],
      error: null,
    })

    const result = await saveMasterLens(client as never, PARAMS)

    expect(result).toMatchObject({ status: 'ok', versionId: 'ver-8', versionNumber: 8, isDefinitive: true })
  })

  it('maps a stale RPC verdict to the version the operator must reload', async () => {
    const { client } = makeClient({
      data: [{ status: 'stale', version_id: null, version_number: null, is_definitive: null, current_version: 9 }],
      error: null,
    })

    const result = await saveMasterLens(client as never, PARAMS)

    // 9, not the 7 the caller read — the route renders this as the 409 conflict envelope.
    expect(result).toEqual({ status: 'stale', currentVersion: 9 })
  })

  it('maps a not_found RPC verdict without inventing a version', async () => {
    const { client } = makeClient({
      data: [{ status: 'not_found', version_id: null, version_number: null, is_definitive: null, current_version: null }],
      error: null,
    })

    const result = await saveMasterLens(client as never, PARAMS)

    expect(result).toEqual({ status: 'not_found' })
  })

  it('throws rather than reporting success when the RPC errors', async () => {
    const { client } = makeClient({ data: null, error: { message: 'deadlock detected' } })

    await expect(saveMasterLens(client as never, PARAMS)).rejects.toThrow(/deadlock detected/)
    expect(warn).not.toHaveBeenCalled()
  })

  it('throws rather than reporting success when the RPC returns no row', async () => {
    const { client } = makeClient({ data: [], error: null })

    await expect(saveMasterLens(client as never, PARAMS)).rejects.toThrow(/no row/i)
  })

  it('still short-circuits on a missing or non-master lens before any RPC call', async () => {
    const missing = makeClient({ data: [], error: null }, { currentRow: null })
    expect(await saveMasterLens(missing.client as never, PARAMS)).toEqual({ status: 'not_found' })
    expect(missing.calls).toHaveLength(0)

    const wrongType = makeClient({ data: [], error: null }, {
      currentRow: { ...CURRENT_ROW, lens_type: 'sample' },
    })
    expect(await saveMasterLens(wrongType.client as never, PARAMS)).toEqual({ status: 'not_found' })
    expect(wrongType.calls).toHaveLength(0)
  })
})
