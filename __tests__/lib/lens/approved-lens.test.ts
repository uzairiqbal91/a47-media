/**
 * U3 — one definition of the approved lens (R25, R26, KTD9).
 *
 * The tests that matter are the two `after a re-generate` ones. That is the window where the two
 * readers used to disagree — `orchestrator.prepareRun` refused to load while
 * `brand-identity.loadCurrentLensVersion` served an unapproved draft — and both failures are
 * invisible from either side alone: the orchestrator's arrived as "House Lens not found or
 * archived" (true of neither), and the agent's arrived as a perfectly normal-looking brand
 * document written in a voice nobody approved.
 */
import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { resolveApprovedLensVersion, loadRunLensText } from '@/lib/lens/approved-lens'

interface Row {
  id: string
  version_number: number
  is_definitive: boolean | null
  is_current: boolean | null
  lens_type: string | null
  json_payload: Record<string, unknown> | null
}

function payload(marker: string): Record<string, unknown> {
  return { brand_voice: marker, master_lens_md: `# Doc\n\n${marker}` }
}

/**
 * A client that applies the `.eq()` filters the resolver actually issues, rather than replaying a
 * canned answer. The resolution rule IS a set of filters, so a stub that ignored them would assert
 * the test author's model of the query and not the query.
 */
function makeLensClient(rows: Row[], opts: { failOn?: 'definitive' | 'current' } = {}): SupabaseClient {
  return {
    from(table: string) {
      const filters: Array<[string, unknown]> = []
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {}
      b.select = () => b
      b.eq = (col: string, val: unknown) => {
        filters.push([col, val])
        return b
      }
      const matched = () => {
        if (table !== 'lens_versions') return []
        return rows.filter((r) =>
          filters.every(([col, val]) => {
            if (col === 'lens_id') return true
            return (r as unknown as Record<string, unknown>)[col] === val
          }),
        )
      }
      const isDefinitiveQuery = () => filters.some(([c, v]) => c === 'is_definitive' && v === true)
      b.maybeSingle = () => {
        if (opts.failOn === 'definitive' && isDefinitiveQuery()) {
          return Promise.resolve({ data: null, error: { message: 'boom' } })
        }
        const m = matched()
        return Promise.resolve({ data: m[0] ?? null, error: null })
      }
      b.then = (resolve: (v: unknown) => unknown) => {
        if (opts.failOn === 'current' && !isDefinitiveQuery()) {
          return resolve({ data: null, error: { message: 'boom' } })
        }
        return resolve({ data: matched(), error: null })
      }
      return b
    },
  } as unknown as SupabaseClient
}

describe('R26 — the promoted version wins, current or not', () => {
  it('resolves the definitive version when it is ALSO the current draft', async () => {
    const rows: Row[] = [
      { id: 'v2', version_number: 2, is_definitive: true, is_current: true, lens_type: 'master', json_payload: payload('APPROVED') },
    ]
    const r = await resolveApprovedLensVersion(makeLensClient(rows), 'lens-1')
    expect(r.outcome).toBe('definitive')
    expect(r.version?.id).toBe('v2')
  })

  it('resolves the definitive version AFTER a re-generate, when it is no longer current', async () => {
    // THE WINDOW. v2 was promoted, then a re-generate inserted v3: v3 is current and unapproved,
    // v2 is approved and stale. Both readers must answer v2.
    //   - orchestrator used to join `is_current AND is_definitive` → zero rows → threw.
    //   - brand-identity used to filter `is_current` first → v2 not in the set → served v3.
    const rows: Row[] = [
      { id: 'v2', version_number: 2, is_definitive: true, is_current: false, lens_type: 'master', json_payload: payload('APPROVED') },
      { id: 'v3', version_number: 3, is_definitive: false, is_current: true, lens_type: 'master', json_payload: payload('UNAPPROVED_DRAFT') },
    ]
    const r = await resolveApprovedLensVersion(makeLensClient(rows), 'lens-1')

    expect(r.outcome).toBe('definitive')
    expect(r.version?.id).toBe('v2')
    expect(JSON.stringify(r.version?.json_payload)).toContain('APPROVED')
    expect(JSON.stringify(r.version?.json_payload)).not.toContain('UNAPPROVED_DRAFT')
  })

  it('does not serve a lower version number just because it is newer', async () => {
    // The promoted row is v2 while v7 is the newest current one. "Newest" is not the rule.
    const rows: Row[] = [
      { id: 'v2', version_number: 2, is_definitive: true, is_current: false, lens_type: 'master', json_payload: payload('APPROVED') },
      { id: 'v7', version_number: 7, is_definitive: false, is_current: true, lens_type: 'master', json_payload: payload('NEWER') },
    ]
    const r = await resolveApprovedLensVersion(makeLensClient(rows), 'lens-1')
    expect(r.version?.version_number).toBe(2)
  })
})

describe('KTD9 — the fallback is for lenses that can NEVER hold a promoted version', () => {
  it('serves the newest current version for a personal qa/sample lens', async () => {
    // `promote_master_to_definitive` refuses any non-master version, so this lens can never hold a
    // definitive one. A definitive-only rule would blank a personal workspace's voice entirely.
    const rows: Row[] = [
      { id: 'v-sample', version_number: 3, is_definitive: false, is_current: true, lens_type: 'sample', json_payload: payload('SAMPLE') },
      { id: 'v-qa', version_number: 7, is_definitive: false, is_current: true, lens_type: 'qa', json_payload: payload('NEWEST_QA') },
    ]
    const r = await resolveApprovedLensVersion(makeLensClient(rows), 'lens-1')

    expect(r.outcome).toBe('newest_current')
    expect(r.version?.id).toBe('v-qa')
  })

  it('picks the max version_number, not whichever row came back first', async () => {
    const rows: Row[] = [
      { id: 'v9', version_number: 9, is_definitive: false, is_current: true, lens_type: 'qa', json_payload: payload('NINE') },
      { id: 'v1', version_number: 1, is_definitive: false, is_current: true, lens_type: 'sample', json_payload: payload('ONE') },
    ]
    const forward = await resolveApprovedLensVersion(makeLensClient(rows), 'lens-1')
    const reversed = await resolveApprovedLensVersion(makeLensClient([...rows].reverse()), 'lens-1')
    expect(forward.version?.id).toBe('v9')
    expect(reversed.version?.id).toBe('v9')
  })

  it('names an unpromoted MASTER lens rather than serving its draft as approved', async () => {
    // The distinction the fallback turns on. This lens CAN be promoted and has not been, so its
    // newest draft is not the approved lens — it is a draft. Falling back here is exactly the
    // over-serving bug, one layer down.
    const rows: Row[] = [
      { id: 'v1', version_number: 1, is_definitive: false, is_current: true, lens_type: 'master', json_payload: payload('DRAFT') },
    ]
    const r = await resolveApprovedLensVersion(makeLensClient(rows), 'lens-1')

    expect(r.outcome).toBe('awaiting_promotion')
    expect(r.version).toBeNull()
  })

  it('resolves `none` for a lens with no versions', async () => {
    const r = await resolveApprovedLensVersion(makeLensClient([]), 'lens-1')
    expect(r).toEqual({ outcome: 'none', version: null })
  })

  it('resolves `error` on a read error rather than throwing, and never `none`', async () => {
    // `loadBrandIdentity` is documented never-throwing and one of the two callers, so a read
    // failure must still resolve rather than throw.
    //
    // But it must NOT resolve to `none`. `none` means "this lens genuinely has no versions", and
    // `prepareRun` renders that to the operator as "House Lens not found or archived" — which
    // sends them looking for a deleted lens that is sitting right there, and hides the fact that
    // retrying is the correct response. A transient database error and a missing lens are
    // different facts; this asserts they stay different.
    const rows: Row[] = [
      { id: 'v1', version_number: 1, is_definitive: true, is_current: true, lens_type: 'master', json_payload: payload('X') },
    ]
    await expect(
      resolveApprovedLensVersion(makeLensClient(rows, { failOn: 'definitive' }), 'lens-1'),
    ).resolves.toEqual({ outcome: 'error', version: null })
    await expect(
      resolveApprovedLensVersion(makeLensClient([], { failOn: 'current' }), 'lens-1'),
    ).resolves.toEqual({ outcome: 'error', version: null })
  })

  it('keeps `none` for a genuinely version-less lens, so the two stay distinguishable', async () => {
    // The other half of the pair above: without this, changing every branch to `error` would
    // satisfy the test above while collapsing the distinction in the opposite direction.
    await expect(
      resolveApprovedLensVersion(makeLensClient([]), 'lens-1'),
    ).resolves.toEqual({ outcome: 'none', version: null })
  })
})

describe('R25 — the chat path gets the same brand voice as the automation path', () => {
  function makeRunClient(version: unknown, opts: { error?: boolean } = {}): SupabaseClient {
    return {
      from() {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const b: any = {}
        b.select = () => b
        b.eq = () => b
        b.maybeSingle = () =>
          Promise.resolve(
            opts.error
              ? { data: null, error: { message: 'boom' } }
              : { data: { lens_versions: version }, error: null },
          )
        return b
      },
    } as unknown as SupabaseClient
  }

  it('returns the run’s assembled lens document', async () => {
    const text = await loadRunLensText(
      makeRunClient({ id: 'v1', lens_type: 'master', json_payload: payload('VOICE') }),
      'run-1',
    )
    expect(text).toContain('# Doc')
    expect(text).toContain('VOICE')
  })

  it('unwraps the embedded row whether PostgREST returns an object or a one-element array', async () => {
    const asArray = await loadRunLensText(
      makeRunClient([{ id: 'v1', lens_type: 'master', json_payload: payload('VOICE') }]),
      'run-1',
    )
    expect(asArray).toContain('VOICE')
  })

  it('returns empty rather than throwing when the run or version is missing', async () => {
    // An angle-selection step is a durable effect; failing it over a lens read would strand a paid
    // run over branding. Empty is what this call site passed before U3, so the floor is unchanged.
    await expect(loadRunLensText(makeRunClient(null), 'run-1')).resolves.toBe('')
    await expect(loadRunLensText(makeRunClient(undefined), 'run-1')).resolves.toBe('')
    await expect(loadRunLensText(makeRunClient(null, { error: true }), 'run-1')).resolves.toBe('')
  })

  it('returns empty rather than throwing when the version row lacks lens_type', async () => {
    // `assembleLens` throws on a row without the column — deliberately, so a missed SELECT is
    // loud. Here that throw must not take the run down with it, so it is caught and logged.
    await expect(
      loadRunLensText(makeRunClient({ id: 'v1', json_payload: payload('VOICE') }), 'run-1'),
    ).resolves.toBe('')
  })

  it('is not vacuous — a real version yields non-empty text, so the empty cases mean something', async () => {
    const real = await loadRunLensText(
      makeRunClient({ id: 'v1', lens_type: 'qa', json_payload: { brand_voice: 'Plain.' } }),
      'run-1',
    )
    expect(real.length).toBeGreaterThan(0)
  })
})
