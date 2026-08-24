/**
 * loadApprovedEditorialGuideline — generation-view preference (U16 · ENG-258 · R46/KTD19).
 *
 * The loader is module-private, so these tests exercise it THROUGH `loadBrandIdentity` — the same
 * seam the agent's brand document reads. Three cases, each pinned:
 *
 *   1. A post-U16 approval (non-null, non-blank `rendered_generation_markdown`) serves the VIEW —
 *      flipping the preference back to `rendered_markdown` kills the first test.
 *   2. A pre-existing approval (NULL view) falls back to `rendered_markdown` — the compatibility
 *      path for rows approved before the column existed.
 *   3. A post-U16 approval whose view is BLANK serves nothing — never the full render. Falling
 *      back there would put the ~117-field document (§6 style entries included) straight back
 *      into the prompt on exactly the workspaces that assert no business rules.
 *
 * Plus the select-drift guard: the widened select is ONE unbroken literal naming both columns
 * (supabase-js parses select strings at the TYPE level, and this repo has shipped a hand-rolled
 * SELECT dropping a field before, hidden by a cast).
 */
import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { loadBrandIdentity } from '@/lib/brand/brand-identity'

const WORKSPACE = {
  name: 'Test Client',
  // No lens linked — keeps the lens-resolution path out of these tests entirely.
  lenses: null,
  brand_kits: null,
}

interface GuidelineVersionRow {
  id?: string
  rendered_markdown: string | null
  rendered_generation_markdown: string | null
}

function makeClient(
  versionRow: GuidelineVersionRow | null,
  captured?: { versionSelect?: string },
): SupabaseClient {
  return {
    from(table: string) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {}
      b.select = (sel: string) => {
        if (captured && table === 'editorial_guideline_versions') captured.versionSelect = sel
        return b
      }
      b.eq = () => b
      b.is = () => b
      b.order = () => b
      b.maybeSingle = () =>
        Promise.resolve({
          data:
            table === 'client_workspaces'
              ? WORKSPACE
              : table === 'editorial_guidelines'
                ? { id: 'eg-1' }
                : table === 'editorial_guideline_versions'
                  ? versionRow && { id: versionRow.id ?? 'egv-1', ...versionRow }
                  : null,
          error: null,
        })
      b.single = b.maybeSingle
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      b.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
      return b
    },
  } as unknown as SupabaseClient
}

const FULL = '## §6 Voice operational constraints\n\n- **Max sentence length (words):** 30\n'
const VIEW = '## §15 Operational rules & red lines\n\n- **Red lines:** Never identify minors\n'

describe('loadBrandIdentity — editorial guideline generation view (U16)', () => {
  it('a post-U16 approval serves the generation view, not the full render (mutation: flip the preference and this dies)', async () => {
    const id = await loadBrandIdentity(
      'ws-1',
      makeClient({ rendered_markdown: FULL, rendered_generation_markdown: VIEW }),
    )
    expect(id.editorialGuideline).toBe(VIEW.trim())
    expect(id.editorialGuideline).not.toContain('Max sentence length')
    // ENG-404 U11 — the snapshot also carries `payload`, so the confirmed company facts resolve from
    // the SAME version this markdown came from. Matched rather than deep-equalled so this test keeps
    // asserting the ONE thing it is about (which render is preferred) and does not red every time
    // the snapshot gains a field.
    expect(id.editorialGuidelineResult.outcome).toBe('resolved')
    expect(id.editorialGuidelineResult.guideline).toMatchObject({
      versionId: 'egv-1',
      markdown: VIEW.trim(),
    })
  })

  it('a pre-existing approval (NULL view) falls back to rendered_markdown', async () => {
    const id = await loadBrandIdentity(
      'ws-1',
      makeClient({ rendered_markdown: FULL, rendered_generation_markdown: null }),
    )
    expect(id.editorialGuideline).toBe(FULL.trim())
  })

  it('a post-U16 approval with a BLANK view serves nothing — never the full render (fail-closed against §6 leakage)', async () => {
    const id = await loadBrandIdentity(
      'ws-1',
      // '\n' is exactly what renderGuidelineMarkdown emits for a payload asserting no rules.
      makeClient({ rendered_markdown: FULL, rendered_generation_markdown: '\n' }),
    )
    expect(id.editorialGuideline).toBeNull()
  })

  it('no approved version row → null (unchanged pre-U16 behavior)', async () => {
    const id = await loadBrandIdentity('ws-1', makeClient(null))
    expect(id.editorialGuideline).toBeNull()
  })

  it('the version select is ONE literal carrying BOTH columns (select-drift guard)', async () => {
    const captured: { versionSelect?: string } = {}
    await loadBrandIdentity(
      'ws-1',
      makeClient({ rendered_markdown: FULL, rendered_generation_markdown: VIEW }, captured),
    )
    // ENG-404 U9 added `is_approved`: the reader no longer FILTERS on approval (liveness), but it
    // still needs to know, because the resolved row's `state` and the never-approved signal both
    // depend on it. Still ONE literal — supabase-js parses select strings at the type level, so a
    // split select is how a column silently stops being read.
    // ENG-404 U11 added `json_payload`: the CONFIRMED COMPANY FACTS resolve from it, and resolving
    // them from a second read would let the facts and the markdown come from different versions of
    // the same guideline. Still ONE literal — a split select is how a column silently stops
    // being read.
    expect(captured.versionSelect).toBe(
      'id, rendered_markdown, rendered_generation_markdown, is_approved, json_payload',
    )
  })

  it('U16 review finding 2: a version-read FAILURE returns null AND raises the brand-voice ops alert — never a silent "no guideline"', async () => {
    // The misdeploy the migration header warns about lands exactly here: a select naming a
    // column prod does not have yet 400s. Previously the error object was swallowed and an
    // approved workspace served a guideline-less brand document with no trace anywhere.
    const alertInserts: Array<Record<string, unknown>> = []
    const client = {
      from(table: string) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const b: any = {}
        b.select = () => b
        b.eq = () => b
        b.is = () => b
        b.order = () => b
        b.insert = (row: Record<string, unknown>) => {
          if (table === 'ops_alerts') alertInserts.push(row)
          return Promise.resolve({ error: null })
        }
        b.maybeSingle = () =>
          Promise.resolve(
            table === 'client_workspaces'
              ? { data: WORKSPACE, error: null }
              : table === 'editorial_guidelines'
                ? { data: { id: 'eg-1' }, error: null }
                : table === 'editorial_guideline_versions'
                  ? { data: null, error: { message: 'column editorial_guideline_versions.rendered_generation_markdown does not exist' } }
                  : { data: null, error: null }, // ops_alerts dedupe read: no existing row
          )
        b.single = b.maybeSingle
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        b.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
        return b
      },
    } as unknown as SupabaseClient

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const id = await loadBrandIdentity('ws-1', client)
    errorSpy.mockRestore()

    // The identity itself stays never-throwing and guideline-less...
    expect(id.editorialGuideline).toBeNull()
    expect(id.editorialGuidelineResult).toEqual({ outcome: 'error', guideline: null })
    // ...but the outage left a loud trace: one deduplicated ops_alerts row, on a dedupe key
    // distinct from the workspace-level one so it cannot suppress a later whole-identity alert.
    expect(alertInserts).toHaveLength(1)
    expect(alertInserts[0]).toMatchObject({
      kind: 'brand_voice_failure',
      dedupe_key: 'ws-1:editorial-guideline',
    })
    expect(String(alertInserts[0].message)).toMatch(/guideline/i)
  })
})
