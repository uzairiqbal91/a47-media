/**
 * U3 (plan 2026-07-22-004) — reference blending with the reserved brand slot (R7/R8, AE1/AE2).
 *
 * The invariant this file protects: **a reference set NEVER loses the brand look.** With no
 * attachment the ranked brand selection fills every slot (AE1). With an attachment the ad-hoc
 * image leads but at least one top-ranked brand image survives (AE2) — because the style
 * directive alone is empty for a client with no `visual_identity`, an image slot is the only
 * guaranteed brand signal.
 */
import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { loadClientImageBranding } from '../client-image-branding'
import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'
import { TRANSIENT_ATTACHMENT_BUCKET } from '@/lib/workspace/workspace-references'

const WS = 'ws-1'

interface AssetRow {
  id?: string
  storage_path: string
  ingest_run_id: string | null
  is_usable: boolean | null
  text_density: number | null
}

/** Signed URLs are path-echoing (`signed:{bucket}:{path}`) so assertions can see the slot order. */
function makeClient(opts: {
  visualIdentity?: unknown
  assets?: AssetRow[]
  /** Ad-hoc paths whose objects are GONE (expired) — signing returns null for these. */
  missingObjects?: string[]
}) {
  const missing = new Set(opts.missingObjects ?? [])
  const assets = opts.assets ?? []
  const signed: Array<{ bucket: string; paths: string[] }> = []

  const b: Record<string, unknown> = {}
  let table = ''
  b.from = (t: string) => {
    table = t
    return b
  }
  b.select = () => b
  b.eq = () => b
  b.is = () => b
  b.in = () => b
  b.order = () => b
  b.limit = async () => ({ data: table === 'brand_kit_assets' ? assets : [], error: null })
  b.maybeSingle = async () =>
    table === 'brand_kits'
      ? { data: { visual_identity: opts.visualIdentity ?? null }, error: null }
      : { data: null, error: null }
  b.single = b.maybeSingle

  return {
    signed,
    client: {
      ...b,
      storage: {
        from: (bucket: string) => ({
          createSignedUrls: async (paths: string[], _ttl: number) => ({
            data: paths.map((p) => ({
              path: p,
              signedUrl: missing.has(`${bucket}/${p}`) ? null : `signed:${bucket}:${p}`,
            })),
            error: null,
          }),
        }),
      },
    } as unknown as SupabaseClient,
  }
}

const uploadedAsset = (path: string, density = 0.1): AssetRow => ({
  storage_path: path,
  ingest_run_id: null, // operator upload — the curated tier
  is_usable: true,
  text_density: density,
})

const VI = {
  palette: ['#B8451E'],
  photography_style: 'documentary',
  mood: 'warm',
}

describe('AE1 — no attachment: brand images + style directive (R7/R8)', () => {
  it('brand selection fills every slot and the directive is applied', async () => {
    const { client } = makeClient({
      visualIdentity: VI,
      assets: [uploadedAsset(`${WS}/kit-1/a.jpg`), uploadedAsset(`${WS}/kit-1/b.jpg`)],
    })
    const branding = await loadClientImageBranding(WS, client)
    expect(branding.paletteDirective).toContain('BRAND LOOK')
    expect(branding.referenceImageUrls).toEqual([
      `signed:${BRAND_KIT_BUCKET}:${WS}/kit-1/a.jpg`,
      `signed:${BRAND_KIT_BUCKET}:${WS}/kit-1/b.jpg`,
    ])
    expect(branding.adHocCount).toBe(0)
    expect(branding.refTier).toBe('uploaded')
  })

  it('operator-selected carousel slides take priority over newer uploads and scraped assets', async () => {
    const selectedA = '11111111-1111-4111-8111-111111111111'
    const selectedB = '22222222-2222-4222-8222-222222222222'
    const { client } = makeClient({
      visualIdentity: {
        ...VI,
        style_reference_asset_ids: [selectedA, selectedB],
      },
      assets: [
        { ...uploadedAsset(`${WS}/kit-1/upload.jpg`), id: '33333333-3333-4333-8333-333333333333' },
        {
          id: selectedB,
          storage_path: `${WS}/kit-1/selected-b.jpg`,
          ingest_run_id: 'run-1',
          is_usable: true,
          text_density: 0.2,
        },
        {
          id: selectedA,
          storage_path: `${WS}/kit-1/selected-a.jpg`,
          ingest_run_id: 'run-1',
          is_usable: true,
          text_density: 0.1,
        },
      ],
    })

    const branding = await loadClientImageBranding(WS, client)

    expect(branding.referenceImageUrls).toEqual([
      `signed:${BRAND_KIT_BUCKET}:${WS}/kit-1/selected-a.jpg`,
      `signed:${BRAND_KIT_BUCKET}:${WS}/kit-1/selected-b.jpg`,
    ])
    expect(branding.refTier).toBe('scraped')
  })
})

describe('AE2 — attachment present: ad-hoc priority + ≥1 brand image retained (R7/R8/R10)', () => {
  const assets = [
    uploadedAsset(`${WS}/kit-1/a.jpg`),
    uploadedAsset(`${WS}/kit-1/b.jpg`),
    uploadedAsset(`${WS}/kit-1/c.jpg`),
    uploadedAsset(`${WS}/kit-1/d.jpg`),
  ]

  it('ad-hoc leads, brand fills the remainder, directive still applied', async () => {
    const { client } = makeClient({ visualIdentity: VI, assets })
    const branding = await loadClientImageBranding(WS, client, {
      adHocReferences: [{ bucket: TRANSIENT_ATTACHMENT_BUCKET, path: `${WS}/att-1.png` }],
    })
    expect(branding.referenceImageUrls).toEqual([
      `signed:${TRANSIENT_ATTACHMENT_BUCKET}:${WS}/att-1.png`, // priority slot
      `signed:${BRAND_KIT_BUCKET}:${WS}/kit-1/a.jpg`,
      `signed:${BRAND_KIT_BUCKET}:${WS}/kit-1/b.jpg`,
      `signed:${BRAND_KIT_BUCKET}:${WS}/kit-1/c.jpg`,
    ])
    expect(branding.adHocCount).toBe(1)
    expect(branding.paletteDirective).toContain('BRAND LOOK')
  })

  it('ad-hoc count exceeding cap−1 is TRUNCATED so a brand slot is preserved', async () => {
    const { client } = makeClient({ visualIdentity: VI, assets })
    const branding = await loadClientImageBranding(WS, client, {
      adHocReferences: [1, 2, 3, 4, 5].map((n) => ({
        bucket: TRANSIENT_ATTACHMENT_BUCKET,
        path: `${WS}/att-${n}.png`,
      })),
    })
    expect(branding.referenceImageUrls).toHaveLength(4)
    expect(branding.adHocCount).toBe(3) // cap − 1
    // The LAST slot is a brand image — the reserve held.
    expect(branding.referenceImageUrls[3]).toBe(`signed:${BRAND_KIT_BUCKET}:${WS}/kit-1/a.jpg`)
    expect(branding.referenceImageUrls.some((u) => u.includes(BRAND_KIT_BUCKET))).toBe(true)
  })

  it('an EMPTY visual_identity + an attachment still yields ≥1 brand image (no zero-brand-signal render)', async () => {
    const { client } = makeClient({ visualIdentity: null, assets })
    const branding = await loadClientImageBranding(WS, client, {
      adHocReferences: [{ bucket: TRANSIENT_ATTACHMENT_BUCKET, path: `${WS}/att-1.png` }],
    })
    expect(branding.paletteDirective).toBe('') // no visual identity → empty directive (the P1 that motivated the reserve)
    expect(branding.adHocCount).toBe(1)
    expect(branding.referenceImageUrls.some((u) => u.includes(BRAND_KIT_BUCKET))).toBe(true)
  })

  it('an EXPIRED attachment (object gone at render time) degrades to brand-only — never fails', async () => {
    const { client } = makeClient({
      visualIdentity: VI,
      assets,
      missingObjects: [`${TRANSIENT_ATTACHMENT_BUCKET}/${WS}/att-gone.png`],
    })
    const branding = await loadClientImageBranding(WS, client, {
      adHocReferences: [{ bucket: TRANSIENT_ATTACHMENT_BUCKET, path: `${WS}/att-gone.png` }],
    })
    expect(branding.adHocCount).toBe(0)
    expect(branding.referenceImageUrls).toHaveLength(4)
    expect(branding.referenceImageUrls.every((u) => u.includes(BRAND_KIT_BUCKET))).toBe(true)
  })

  it('no brand assets at all → ad-hoc fills up to the cap (nothing to reserve)', async () => {
    const { client } = makeClient({ visualIdentity: null, assets: [] })
    const branding = await loadClientImageBranding(WS, client, {
      adHocReferences: [1, 2, 3, 4, 5].map((n) => ({
        bucket: TRANSIENT_ATTACHMENT_BUCKET,
        path: `${WS}/att-${n}.png`,
      })),
    })
    expect(branding.adHocCount).toBe(4) // full cap, no brand image exists to reserve
    expect(branding.refTier).toBe('none')
  })

  it('text-heavy brand assets (is_usable=false) stay excluded under blending', async () => {
    const { client } = makeClient({
      visualIdentity: VI,
      assets: [
        { storage_path: `${WS}/kit-1/busy.jpg`, ingest_run_id: null, is_usable: false, text_density: 0.9 },
        uploadedAsset(`${WS}/kit-1/clean.jpg`),
      ],
    })
    const branding = await loadClientImageBranding(WS, client, {
      adHocReferences: [{ bucket: TRANSIENT_ATTACHMENT_BUCKET, path: `${WS}/att-1.png` }],
    })
    expect(branding.referenceImageUrls).toEqual([
      `signed:${TRANSIENT_ATTACHMENT_BUCKET}:${WS}/att-1.png`,
      `signed:${BRAND_KIT_BUCKET}:${WS}/kit-1/clean.jpg`,
    ])
  })
})

describe('never-throws contract', () => {
  it('no workspace id → the empty branding', async () => {
    const { client } = makeClient({})
    const branding = await loadClientImageBranding(null, client, {
      adHocReferences: [{ bucket: TRANSIENT_ATTACHMENT_BUCKET, path: `${WS}/att-1.png` }],
    })
    expect(branding).toEqual({ paletteDirective: '', referenceImageUrls: [], refTier: 'none', adHocCount: 0 })
  })
})
