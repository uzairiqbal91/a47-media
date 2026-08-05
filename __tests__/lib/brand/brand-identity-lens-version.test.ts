/**
 * loadBrandIdentity — deterministic lens-version pick (#349b / R1).
 *
 * `is_current` is scoped per `(lens_id, lens_type)`, so one lens can carry several `is_current = true`
 * rows. The agent prompt must read the SAME version the render pipeline (`orchestrator.prepareRun`)
 * selects: the `is_definitive`+`is_current` row for client/master workspaces, and the newest current
 * version for personal `qa`/`sample` lenses (which have no definitive). Previously `firstOrSelf`
 * picked arbitrarily, so the prompt and the render could diverge.
 */
import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { loadBrandIdentity } from '@/lib/brand/brand-identity'

interface VersionRow {
  id: string
  version_number: number
  is_definitive: boolean | null
  json_payload: Record<string, unknown> | null
  /** U2: the SELECT now carries `lens_type` — the full-document key is `<lens_type>_lens_md`, and
   *  `assembleLens` throws on a row that omits the column rather than degrading to the six-field
   *  reconstruction unnoticed. These fixtures model what the widened query returns. */
  lens_type: string | null
}

/**
 * Minimal chainable client. `client_workspaces` resolves via `.maybeSingle()`; `lens_versions` is
 * awaited as a thenable directly off the builder (mirrors `loadCurrentLensVersion`, which awaits the
 * builder without a `.single()`); everything else resolves empty.
 */
function makeClient(workspace: Record<string, unknown>, versions: VersionRow[]): SupabaseClient {
  return {
    from(table: string) {
      const result =
        table === 'lens_versions' ? { data: versions, error: null } : { data: null, error: null }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {}
      const chain = () => b
      b.select = chain
      b.eq = chain
      b.is = chain
      b.order = chain
      b.maybeSingle = () =>
        Promise.resolve(
          table === 'client_workspaces' ? { data: workspace, error: null } : { data: null, error: null },
        )
      b.single = b.maybeSingle
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      b.then = (resolve: (v: unknown) => unknown) => resolve(result)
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
  it('client/master: resolves the is_definitive+is_current version (parity with the render)', async () => {
    // Three current rows for the one lens (qa/sample/master). Only the master row is definitive.
    const versions: VersionRow[] = [
      { id: 'v-qa', version_number: 5, is_definitive: false, lens_type: 'qa', json_payload: payload('QA_VOICE') },
      { id: 'v-sample', version_number: 4, is_definitive: false, lens_type: 'sample', json_payload: payload('SAMPLE_VOICE') },
      { id: 'v-master', version_number: 2, is_definitive: true, lens_type: 'master', json_payload: payload('DEFINITIVE_VOICE') },
    ]
    const id = await loadBrandIdentity('ws-1', makeClient(WORKSPACE, versions))
    // The definitive row wins even though it is NOT the max version_number.
    expect((id.lensPayload as { brand_voice?: string })?.brand_voice).toBe('DEFINITIVE_VOICE')
    expect(id.lensMarkdown).toContain('DEFINITIVE_VOICE')
  })

  it('personal qa lens with two current rows (qa + sample): resolves the max version_number, never arbitrary', async () => {
    const versions: VersionRow[] = [
      { id: 'v-sample', version_number: 3, is_definitive: false, lens_type: 'sample', json_payload: payload('SAMPLE_VOICE') },
      { id: 'v-qa', version_number: 7, is_definitive: false, lens_type: 'qa', json_payload: payload('NEWEST_QA_VOICE') },
    ]
    const id = await loadBrandIdentity('ws-1', makeClient(WORKSPACE, versions))
    expect((id.lensPayload as { brand_voice?: string })?.brand_voice).toBe('NEWEST_QA_VOICE')
  })

  it('personal qa lens, no definitive: resolves the newest current version, not empty', async () => {
    const versions: VersionRow[] = [
      { id: 'v1', version_number: 1, is_definitive: false, lens_type: 'qa', json_payload: payload('V1') },
      { id: 'v2', version_number: 2, is_definitive: false, lens_type: 'qa', json_payload: payload('V2') },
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
})
