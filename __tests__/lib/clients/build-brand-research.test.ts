/**
 * buildBrandResearchForWorkspace — turns the stored visual identity (Stage 2b-i) into the
 * `BrandResearch` the editorial-guideline seeder consumes (Stage 2b-ii).
 *
 * The behaviours that matter:
 *   - no visual identity yet -> undefined (research is a better start, never a prerequisite);
 *   - a stored identity -> a BrandResearch carrying it + the source list.
 *
 * ENG-241 deleted §19, which held the only readers of the image count and the ingest timestamp.
 * Both were removed along with the `brand_kit_assets` count query that existed to populate them,
 * so this suite also pins that the assets table is no longer queried at all — a dead count query
 * per guideline generation is the kind of cost that survives precisely because nothing fails.
 */
import { describe, it, expect, vi } from 'vitest'
import { buildBrandResearchForWorkspace } from '@/lib/clients/build-brand-research'

function clientWith(opts: {
  visualIdentity: unknown
  runs?: Array<{ source_type: string; source_ref: string; created_at: string }>
  /** Every table `.from()` was called on, so a test can assert one was NOT touched. */
  tablesTouched?: string[]
}) {
  return {
    from(table: string) {
      opts.tablesTouched?.push(table)
      const b: Record<string, unknown> = {}
      const chain = () => b
      b.select = chain
      b.eq = chain
      b.in = chain
      b.order = chain
      b.limit = () => Promise.resolve({ data: opts.runs ?? [], error: null })
      b.maybeSingle = () =>
        Promise.resolve({ data: { visual_identity: opts.visualIdentity }, error: null })
      b.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ data: opts.runs ?? [], error: null }).then(resolve)
      return b
    },
  } as never
}

describe('buildBrandResearchForWorkspace', () => {
  it('returns undefined when no visual identity has been read yet', async () => {
    const research = await buildBrandResearchForWorkspace(clientWith({ visualIdentity: null }), 'ws-1')
    expect(research).toBeUndefined()
  })

  it('carries the visual identity plus the source list when one exists', async () => {
    const research = await buildBrandResearchForWorkspace(
      clientWith({
        visualIdentity: { palette: ['#112233'], mood: 'warm' },
        runs: [
          { source_type: 'instagram', source_ref: '@berita_ks', created_at: '2026-07-15T00:00:00Z' },
          { source_type: 'youtube', source_ref: 'beritaKS', created_at: '2026-07-14T00:00:00Z' },
        ],
      }),
      'ws-1',
    )

    expect(research).toBeDefined()
    expect(research!.visualIdentity).toMatchObject({ mood: 'warm' })
    expect(research!.sources).toEqual(['instagram:@berita_ks', 'youtube:beritaKS'])
    // `sources` is the whole of the provenance now: it is the only part `researchPromptBlock`
    // renders, so it is the only part with a reader.
    expect(Object.keys(research!).sort()).toEqual(['sources', 'visualIdentity'])
  })

  it('does NOT query brand_kit_assets — its only consumers were §19 fields', async () => {
    const tablesTouched: string[] = []
    await buildBrandResearchForWorkspace(
      clientWith({
        visualIdentity: { palette: ['#112233'] },
        runs: [{ source_type: 'instagram', source_ref: '@x', created_at: '2026-07-15T00:00:00Z' }],
        tablesTouched,
      }),
      'ws-1',
    )
    expect(tablesTouched).not.toContain('brand_kit_assets')
  })

  it('de-duplicates sources across repeated scrapes of the same account', async () => {
    const research = await buildBrandResearchForWorkspace(
      clientWith({
        visualIdentity: { palette: [] },
        runs: [
          { source_type: 'instagram', source_ref: '@x', created_at: '2026-07-15T00:00:00Z' },
          { source_type: 'instagram', source_ref: '@x', created_at: '2026-07-10T00:00:00Z' },
        ],
      }),
      'ws-1',
    )
    expect(research!.sources).toEqual(['instagram:@x'])
  })
})
