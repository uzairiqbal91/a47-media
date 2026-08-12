/**
 * loadBrandIdentity — deterministic lens-version pick (#349b / R1, then U3 / R26).
 *
 * `is_current` is scoped per `(lens_id, lens_type)`, so one lens can carry several `is_current = true`
 * rows. The agent prompt must read the SAME version the render pipeline (`orchestrator.prepareRun`)
 * selects: the promoted version for client/master workspaces, and the newest current version for
 * personal `qa`/`sample` lenses (which can never hold one). Previously `firstOrSelf` picked
 * arbitrarily, so the prompt and the render could diverge.
 *
 * U3 moved the rule into `resolveApprovedLensVersion` and dropped the currency filter from its
 * first query. These tests exercise it THROUGH `loadBrandIdentity`, which is the half the
 * resolver's own unit tests cannot reach: the wiring, and what the agent's brand document ends up
 * carrying. The re-generate case is the one that used to be wrong here.
 */
import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { loadBrandIdentity } from '@/lib/brand/brand-identity'

interface VersionRow {
  lens_id?: string
  id: string
  version_number: number
  is_definitive: boolean | null
  json_payload: Record<string, unknown> | null
  /** U2: the SELECT now carries `lens_type` — the full-document key is `<lens_type>_lens_md`, and
   *  `assembleLens` throws on a row that omits the column rather than degrading to the six-field
   *  reconstruction unnoticed. These fixtures model what the widened query returns. */
  lens_type: string | null
  /** U3: the resolver's first query filters on `is_definitive` with NO currency filter, and its
   *  second filters on `is_current`. The fixtures carry both columns so the stub can apply them. */
  is_current: boolean | null
}

/**
 * Minimal chainable client that APPLIES the `.eq()` filters, rather than replaying one canned
 * answer per table.
 *
 * It used to ignore them and hand back the whole `versions` array for any `lens_versions` query.
 * That was survivable while the reader issued a single query and did its picking in JS; since U3
 * the rule is two queries (`is_definitive = true`, then `is_current = true`) and a filter-blind
 * stub asserts the test author's model of the query instead of the query. `client_workspaces`
 * resolves via `.maybeSingle()`; the current-versions read is awaited as a thenable off the
 * builder; the definitive read ends in `.maybeSingle()`.
 */
function makeClient(
  workspace: Record<string, unknown>,
  versions: VersionRow[],
  canonicalLens?: { id: string; name: string },
  opts: { versionReadError?: boolean; workspaceReadThrows?: boolean } = {},
): SupabaseClient {
  return {
    from(table: string) {
      const filters: Array<[string, unknown]> = []
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {}
      const chain = () => b
      b.select = chain
      b.is = chain
      b.order = chain
      b.eq = (col: string, val: unknown) => {
        filters.push([col, val])
        return b
      }
      const matched = () =>
        table === 'lens_versions'
          ? versions.filter((r) =>
              filters.every(([col, val]) =>
                col === 'lens_id'
                  ? r.lens_id == null || r.lens_id === val
                  : (r as unknown as Record<string, unknown>)[col] === val,
              ),
            )
          : []
      b.maybeSingle = () =>
        opts.workspaceReadThrows && table === 'client_workspaces'
          ? Promise.reject(new Error('workspace database offline'))
          : Promise.resolve(
          table === 'client_workspaces'
            ? { data: workspace, error: null }
            : table === 'lenses'
              ? { data: canonicalLens ?? null, error: null }
              : table === 'lens_versions' && opts.versionReadError
                ? { data: null, error: { message: 'database offline' } }
              : { data: matched()[0] ?? null, error: null },
        )
      b.single = b.maybeSingle
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      b.then = (resolve: (v: unknown) => unknown) =>
        resolve(table === 'lens_versions' ? { data: matched(), error: null } : { data: null, error: null })
      return b
    },
  } as unknown as SupabaseClient
}

const WORKSPACE = {
  name: 'Test Client',
  lenses: { id: 'lens-1', name: 'House Lens' },
  brand_kits: null,
}

function payload(marker: string): Record<string, unknown> {
  return { brand_voice: marker }
}

describe('loadBrandIdentity — lens-version pick', () => {
  it('uses the canonical workspace Master row when the prompt requests strict lens resolution', async () => {
    const versions: VersionRow[] = [
      { lens_id: 'pointer-lens', id: 'v-pointer', version_number: 8, is_definitive: true, is_current: true, lens_type: 'master', json_payload: payload('POINTER_VOICE') },
      { lens_id: 'canonical-master', id: 'v-master', version_number: 2, is_definitive: true, is_current: true, lens_type: 'master', json_payload: payload('CANONICAL_VOICE') },
    ]
    const id = await loadBrandIdentity(
      'ws-1',
      makeClient(
        { ...WORKSPACE, lenses: { id: 'pointer-lens', name: 'Stale pointer' } },
        versions,
        { id: 'canonical-master', name: 'Canonical Master' },
      ),
      { canonicalMasterLens: true },
    )

    expect(id.lensName).toBe('Canonical Master')
    expect((id.lensPayload as { brand_voice?: string })?.brand_voice).toBe('CANONICAL_VOICE')
  })

  it('surfaces a canonical Master version read failure to strict prompt callers', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const id = await loadBrandIdentity(
      'ws-1',
      makeClient(
        { ...WORKSPACE, lenses: { id: 'pointer-lens', name: 'Stale pointer' } },
        [],
        { id: 'canonical-master', name: 'Canonical Master' },
        { versionReadError: true },
      ),
      { canonicalMasterLens: true },
    )
    errorSpy.mockRestore()

    expect(id.masterLensResult).toEqual({ outcome: 'error' })
  })

  it('preserves an unexpected strict identity-load exception as failed context reads', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const id = await loadBrandIdentity(
      'ws-1',
      makeClient(WORKSPACE, [], undefined, { workspaceReadThrows: true }),
      { canonicalMasterLens: true },
    )
    errorSpy.mockRestore()

    expect(id.masterLensResult).toEqual({ outcome: 'error' })
    expect(id.editorialGuidelineResult).toEqual({ outcome: 'error', guideline: null })
  })

  it('client/master: resolves the is_definitive+is_current version (parity with the render)', async () => {
    // Three current rows for the one lens (qa/sample/master). Only the master row is definitive.
    const versions: VersionRow[] = [
      { id: 'v-qa', version_number: 5, is_definitive: false, is_current: true, lens_type: 'qa', json_payload: payload('QA_VOICE') },
      { id: 'v-sample', version_number: 4, is_definitive: false, is_current: true, lens_type: 'sample', json_payload: payload('SAMPLE_VOICE') },
      { id: 'v-master', version_number: 2, is_definitive: true, is_current: true, lens_type: 'master', json_payload: payload('DEFINITIVE_VOICE') },
    ]
    const id = await loadBrandIdentity('ws-1', makeClient(WORKSPACE, versions))
    // The definitive row wins even though it is NOT the max version_number.
    expect((id.lensPayload as { brand_voice?: string })?.brand_voice).toBe('DEFINITIVE_VOICE')
    expect(id.lensMarkdown).toContain('DEFINITIVE_VOICE')
  })

  it('personal qa lens with two current rows (qa + sample): resolves the max version_number, never arbitrary', async () => {
    const versions: VersionRow[] = [
      { id: 'v-sample', version_number: 3, is_definitive: false, is_current: true, lens_type: 'sample', json_payload: payload('SAMPLE_VOICE') },
      { id: 'v-qa', version_number: 7, is_definitive: false, is_current: true, lens_type: 'qa', json_payload: payload('NEWEST_QA_VOICE') },
    ]
    const id = await loadBrandIdentity('ws-1', makeClient(WORKSPACE, versions))
    expect((id.lensPayload as { brand_voice?: string })?.brand_voice).toBe('NEWEST_QA_VOICE')
  })

  it('personal qa lens, no definitive: resolves the newest current version, not empty', async () => {
    const versions: VersionRow[] = [
      { id: 'v1', version_number: 1, is_definitive: false, is_current: true, lens_type: 'qa', json_payload: payload('V1') },
      { id: 'v2', version_number: 2, is_definitive: false, is_current: true, lens_type: 'qa', json_payload: payload('V2') },
    ]
    const id = await loadBrandIdentity('ws-1', makeClient(WORKSPACE, versions))
    expect((id.lensPayload as { brand_voice?: string })?.brand_voice).toBe('V2')
    expect(id.lensMarkdown).not.toBeNull()
  })

  it('no current versions: lens payload is null (no throw, empty-safe)', async () => {
    const id = await loadBrandIdentity('ws-1', makeClient(WORKSPACE, []))
    expect(id.lensPayload).toBeNull()
    expect(id.lensName).toBe('House Lens')
  })

  it('after a re-generate: serves the PROMOTED version, not the newer unapproved draft (R26)', async () => {
    // The window U3 closes, seen from the agent's side. v2 was promoted; a re-generate then made
    // v3 current, which pushed v2 out of the old `is_current = true` result set — so the brand
    // document silently became a draft nobody approved, in a client's name, with nothing anywhere
    // to say so. Meanwhile `orchestrator.prepareRun`, reading the same rows through a stricter
    // filter, refused to run at all. Both now answer v2.
    const versions: VersionRow[] = [
      { id: 'v2', version_number: 2, is_definitive: true, is_current: false, lens_type: 'master', json_payload: payload('APPROVED') },
      { id: 'v3', version_number: 3, is_definitive: false, is_current: true, lens_type: 'master', json_payload: payload('UNAPPROVED_DRAFT') },
    ]
    const id = await loadBrandIdentity('ws-1', makeClient(WORKSPACE, versions))

    expect((id.lensPayload as { brand_voice?: string })?.brand_voice).toBe('APPROVED')
    expect(id.lensMarkdown).toContain('APPROVED')
    expect(id.lensMarkdown).not.toContain('UNAPPROVED_DRAFT')
  })

  it('a master lens awaiting promotion carries no brand voice, rather than a draft one', async () => {
    // The other half of the same rule. This lens CAN be promoted and has not been, so its draft is
    // a draft. Serving it would be the over-serving bug with extra steps.
    const versions: VersionRow[] = [
      { id: 'v1', version_number: 1, is_definitive: false, is_current: true, lens_type: 'master', json_payload: payload('DRAFT') },
    ]
    const id = await loadBrandIdentity('ws-1', makeClient(WORKSPACE, versions))

    expect(id.lensPayload).toBeNull()
    expect(id.lensMarkdown).toBeNull()
  })

  it('U13: lensVoiceBrief is populated from the SAME resolved version as the rest of the identity', async () => {
    // The storyboard's `<BRAND_VOICE>` and the writer's lens prose must not come from two
    // different versions of one lens. Same fixture as the re-generate case above: the brief
    // must carry the PROMOTED version's voice, never the unapproved draft's.
    const versions: VersionRow[] = [
      { id: 'v2', version_number: 2, is_definitive: true, is_current: false, lens_type: 'master', json_payload: payload('APPROVED') },
      { id: 'v3', version_number: 3, is_definitive: false, is_current: true, lens_type: 'master', json_payload: payload('UNAPPROVED_DRAFT') },
    ]
    const id = await loadBrandIdentity('ws-1', makeClient(WORKSPACE, versions))

    expect(id.lensVoiceBrief).not.toBeNull()
    expect(id.lensVoiceBrief).toContain('APPROVED')
    expect(id.lensVoiceBrief).not.toContain('UNAPPROVED_DRAFT')
  })

  it('U13: no resolvable version and no legacy guidelines → lensVoiceBrief is null, never ""', async () => {
    const id = await loadBrandIdentity('ws-1', makeClient(WORKSPACE, []))
    expect(id.lensVoiceBrief).toBeNull()
  })
})
