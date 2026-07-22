/**
 * loadClientImageBranding — turns a client's scraped identity into image-gen branding.
 *
 * Guards the two things that make generated imagery match a client's look: a palette/style prompt
 * directive from `brand_kits.visual_identity`, and signed reference-image URLs from their own
 * mirrored `brand_kit_assets`. Empty (never throws) when there's no scraped brand.
 */
import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { loadClientImageBranding } from '@/lib/content/client-image-branding'

interface AssetRow {
  storage_path: string
  ingest_run_id?: string | null
  is_usable?: boolean | null
  text_density?: number | null
}

function client(opts: {
  vi?: unknown
  assetPaths?: string[]
  /** Full rows (with #345 score columns + ingest_run_id) — takes precedence over assetPaths. */
  assetRows?: AssetRow[]
  /** source_type per ingest run id — feeds the scraped YouTube-last tiebreak. */
  runSources?: Record<string, string>
  signed?: Array<{ signedUrl: string | null }>
  throwOn?: string
}): SupabaseClient {
  const signSpy = vi.fn((paths: string[]) =>
    Promise.resolve({
      data: opts.signed ?? paths.map((p) => ({ signedUrl: `https://sb.example/signed/${p}?token=x` })),
      error: null,
    }),
  )
  const c = {
    from(table: string) {
      if (opts.throwOn === table) throw new Error('boom')
      const b: Record<string, unknown> = {}
      const chain = () => b
      b.select = chain
      b.eq = chain
      b.order = chain
      // brand_kit_ingest_runs lookup (scraped branch): resolve source_type per run id.
      b.in = () =>
        Promise.resolve({
          data: Object.entries(opts.runSources ?? {}).map(([id, source_type]) => ({ id, source_type })),
          error: null,
        })
      b.maybeSingle = () => Promise.resolve({ data: { visual_identity: opts.vi ?? null }, error: null })
      b.limit = () =>
        Promise.resolve({
          data: opts.assetRows ?? (opts.assetPaths ?? []).map((p) => ({ storage_path: p })),
          error: null,
        })
      return b
    },
    storage: { from: () => ({ createSignedUrls: signSpy }) },
  } as unknown as SupabaseClient & { _signSpy: typeof signSpy }
  ;(c as unknown as { _signSpy: typeof signSpy })._signSpy = signSpy
  return c
}

describe('loadClientImageBranding', () => {
  it('builds a palette directive + signed reference URLs from the scraped brand', async () => {
    const res = await loadClientImageBranding(
      'ws-1',
      client({
        vi: {
          palette: ['#000000', '#ff0000', 'not-a-hex'],
          photography_style: 'high-contrast, dynamic lighting',
          mood: 'serious and urgent',
        },
        assetPaths: ['ws-1/kit-1/a.jpg', 'ws-1/kit-1/b.jpg'],
      }),
    )

    expect(res.paletteDirective).toContain('#000000')
    expect(res.paletteDirective).toContain('#ff0000')
    expect(res.paletteDirective).not.toContain('not-a-hex') // non-hex filtered
    expect(res.paletteDirective).toContain('high-contrast')
    expect(res.referenceImageUrls).toHaveLength(2)
    expect(res.referenceImageUrls[0]).toMatch(/^https:\/\/sb\.example\/signed\//)
    expect(res.refTier).toBe('uploaded') // mock rows have no ingest_run_id -> treated as operator uploads
  })

  it('returns empties for a workspace with no id (self-serve / legacy)', async () => {
    const res = await loadClientImageBranding(null, client({}))
    expect(res).toEqual({ paletteDirective: '', referenceImageUrls: [], refTier: 'none', adHocCount: 0 })
  })

  it('returns empties when there is no visual identity and no assets', async () => {
    const res = await loadClientImageBranding('ws-1', client({ vi: null, assetPaths: [] }))
    expect(res.paletteDirective).toBe('')
    expect(res.referenceImageUrls).toEqual([])
  })

  it('never throws — a read failure degrades to empty branding', async () => {
    const res = await loadClientImageBranding('ws-1', client({ throwOn: 'brand_kits' }))
    expect(res).toEqual({ paletteDirective: '', referenceImageUrls: [], refTier: 'none', adHocCount: 0 })
  })

  // ─── #345: text-density scoring at the read gate ───

  it('EXCLUDES text-heavy refs (is_usable=false) and ranks the rest cleanest-first (uploads)', async () => {
    const res = await loadClientImageBranding(
      'ws-1',
      client({
        assetRows: [
          { storage_path: 'ws-1/kit/mid.jpg', ingest_run_id: null, is_usable: true, text_density: 0.1 },
          { storage_path: 'ws-1/kit/heavy.jpg', ingest_run_id: null, is_usable: false, text_density: 0.9 },
          { storage_path: 'ws-1/kit/clean.jpg', ingest_run_id: null, is_usable: true, text_density: 0.02 },
        ],
      }),
    )
    // heavy.jpg (is_usable=false) is dropped; clean (0.02) ranks before mid (0.1).
    expect(res.referenceImageUrls).toHaveLength(2)
    expect(res.referenceImageUrls[0]).toContain('clean.jpg')
    expect(res.referenceImageUrls[1]).toContain('mid.jpg')
    expect(res.referenceImageUrls.join(',')).not.toContain('heavy.jpg')
  })

  it('KEEPS unscored refs (is_usable NULL fails open) — legacy workspaces behave as before', async () => {
    const res = await loadClientImageBranding(
      'ws-1',
      client({
        assetRows: [
          { storage_path: 'ws-1/kit/legacy.jpg', ingest_run_id: null, is_usable: null, text_density: null },
        ],
      }),
    )
    expect(res.referenceImageUrls).toHaveLength(1)
    expect(res.referenceImageUrls[0]).toContain('legacy.jpg')
  })

  it('scraped refs: a low-text YouTube thumbnail now out-ranks a busy Instagram post (score subsumes the heuristic)', async () => {
    const res = await loadClientImageBranding(
      'ws-1',
      client({
        assetRows: [
          { storage_path: 'ws-1/kit/ig-busy.jpg', ingest_run_id: 'run-ig', is_usable: true, text_density: 0.14 },
          { storage_path: 'ws-1/kit/yt-clean.jpg', ingest_run_id: 'run-yt', is_usable: true, text_density: 0.01 },
        ],
        runSources: { 'run-ig': 'instagram', 'run-yt': 'youtube' },
      }),
    )
    expect(res.refTier).toBe('scraped')
    expect(res.referenceImageUrls[0]).toContain('yt-clean.jpg') // ranked on its real (low) text score
  })
})
