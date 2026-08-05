/**
 * buildBrandResearchForWorkspace — turns the stored visual identity (Stage 2b-i) into the
 * `BrandResearch` the editorial-guideline seeder consumes (Stage 2b-ii).
 *
 * The behaviours that matter:
 *   - no visual identity yet -> undefined (research is a better start, never a prerequisite);
 *   - a stored identity -> a BrandResearch carrying it + provenance (sources, count, ingestedAt).
 */
import { describe, it, expect, vi } from 'vitest'
import { buildBrandResearchForWorkspace } from '@/lib/clients/build-brand-research'

function clientWith(opts: {
  visualIdentity: unknown
  runs?: Array<{ source_type: string; source_ref: string; created_at: string }>
  assetCount?: number
}) {
  return {
    from(table: string) {
      const b: Record<string, unknown> = {}
      const chain = () => b
      b.select = chain
      b.eq = chain
      b.in = chain
      b.order = chain
      b.limit = () => Promise.resolve({ data: opts.runs ?? [], error: null })
      b.maybeSingle = () =>
        Promise.resolve({ data: { visual_identity: opts.visualIdentity }, error: null })
      // brand_kit_assets count query resolves via then()
      b.then = (resolve: (v: unknown) => unknown) => {
        if (table === 'brand_kit_assets') {
          return Promise.resolve({ count: opts.assetCount ?? 0, data: [], error: null }).then(resolve)
        }
        return Promise.resolve({ data: opts.runs ?? [], error: null }).then(resolve)
      }
      return b
    },
  } as never
}

describe('buildBrandResearchForWorkspace', () => {
  it('returns undefined when no visual identity has been read yet', async () => {
    const research = await buildBrandResearchForWorkspace(clientWith({ visualIdentity: null }), 'ws-1')
    expect(research).toBeUndefined()
  })

  it('carries the visual identity plus provenance when one exists', async () => {
    const research = await buildBrandResearchForWorkspace(
      clientWith({
        visualIdentity: { palette: ['#112233'], mood: 'warm' },
        runs: [
          { source_type: 'instagram', source_ref: '@berita_ks', created_at: '2026-07-15T00:00:00Z' },
          { source_type: 'youtube', source_ref: 'beritaKS', created_at: '2026-07-14T00:00:00Z' },
        ],
        assetCount: 27,
      }),
      'ws-1',
    )

    expect(research).toBeDefined()
    expect(research!.visualIdentity).toMatchObject({ mood: 'warm' })
    expect(research!.sources).toEqual(['instagram:@berita_ks', 'youtube:beritaKS'])
    expect(research!.assetCount).toBe(27)
    expect(research!.ingestedAt).toBe('2026-07-15T00:00:00Z') // most recent
  })

  it('de-duplicates sources across repeated scrapes of the same account', async () => {
    const research = await buildBrandResearchForWorkspace(
      clientWith({
        visualIdentity: { palette: [] },
        runs: [
          { source_type: 'instagram', source_ref: '@x', created_at: '2026-07-15T00:00:00Z' },
          { source_type: 'instagram', source_ref: '@x', created_at: '2026-07-10T00:00:00Z' },
        ],
        assetCount: 5,
      }),
      'ws-1',
    )
    expect(research!.sources).toEqual(['instagram:@x'])
  })
})
