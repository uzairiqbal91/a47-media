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

function client(opts: {
  vi?: unknown
  assetPaths?: string[]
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
      b.maybeSingle = () => Promise.resolve({ data: { visual_identity: opts.vi ?? null }, error: null })
      b.limit = () =>
        Promise.resolve({
          data: (opts.assetPaths ?? []).map((p) => ({ storage_path: p })),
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
    expect(res).toEqual({ paletteDirective: '', referenceImageUrls: [], refTier: 'none' })
  })

  it('returns empties when there is no visual identity and no assets', async () => {
    const res = await loadClientImageBranding('ws-1', client({ vi: null, assetPaths: [] }))
    expect(res.paletteDirective).toBe('')
    expect(res.referenceImageUrls).toEqual([])
  })

  it('never throws — a read failure degrades to empty branding', async () => {
    const res = await loadClientImageBranding('ws-1', client({ throwOn: 'brand_kits' }))
    expect(res).toEqual({ paletteDirective: '', referenceImageUrls: [], refTier: 'none' })
  })
})
