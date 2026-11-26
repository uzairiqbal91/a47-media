/**
 * U3 (plan 2026-07-22-004) — reference blending. The reserved brand slot was REMOVED on
 * 2026-08-30: an attached reference now leads and fills the slots. See the AE2 suite's docblock.
 *
 * The invariant this file protects: **a reference set NEVER loses the brand look.** With no
 * attachment the ranked brand selection fills every slot (AE1). With an attachment the ad-hoc
 * image leads but at least one top-ranked brand image survives (AE2) — because the style
 * directive alone is empty for a client with no `visual_identity`, an image slot is the only
 * guaranteed brand signal.
 */
import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

// ENG-1893 — which pictures are only in a look copied in chat. Empty unless a test says otherwise.
// ENG-2411 — which reads a style set was built from. None unless a test says otherwise.
const { loadOneOffOnlyAssetIds, loadStyleSetSourceRunIds } = vi.hoisted(() => ({
  loadOneOffOnlyAssetIds: vi.fn(async () => new Set<string>()),
  loadStyleSetSourceRunIds: vi.fn(async () => new Set<string>()),
}))
vi.mock('@/lib/brand/reference-sets', async (orig) => ({
  ...(await orig<typeof import('@/lib/brand/reference-sets')>()),
  loadOneOffOnlyAssetIds,
  loadStyleSetSourceRunIds,
}))
import { loadClientImageBranding } from '../client-image-branding'
import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'
import { TRANSIENT_ATTACHMENT_BUCKET } from '@/lib/workspace/workspace-references'

const WS = 'ws-1'

interface AssetRow {
  id?: string
  storage_path: string
  ingest_run_id: string | null
  source_url?: string | null
  is_usable: boolean | null
  text_density: number | null
}

/** Signed URLs are path-echoing (`signed:{bucket}:{path}`) so assertions can see the slot order. */
function makeClient(opts: {
  visualIdentity?: unknown
  colorOverrides?: unknown
  assets?: AssetRow[]
  /** The reads the scraped assets came from — what makes a picture belong to a SOURCE (ENG-772). */
  runs?: Array<{ id: string; source_type: string; source_ref: string; created_at: string }>
  /** Ad-hoc paths whose objects are GONE (expired) — signing returns null for these. */
  missingObjects?: string[]
}) {
  const missing = new Set(opts.missingObjects ?? [])
  const assets = opts.assets ?? []
  const runs = opts.runs ?? []
  const signed: Array<{ bucket: string; paths: string[] }> = []

  const b: Record<string, unknown> = {}
  let table = ''
  let inFilter: { col: string; values: unknown[] } | null = null
  b.from = (t: string) => {
    table = t
    inFilter = null
    return b
  }
  b.select = () => b
  b.eq = () => b
  b.is = () => b
  // `.in('id', [...])` is honoured: the loader fetches the operator's selected pictures by id,
  // separately from the pool, and the scraped branch fetches the runs of the pool's pictures.
  b.in = (col: string, values: unknown[]) => {
    inFilter = { col, values }
    return b
  }
  b.order = () => b
  const rowsNow = () => {
    const match = (row: Record<string, unknown>) => !inFilter || inFilter.values.includes(row[inFilter.col])
    if (table === 'brand_kit_assets') return assets.filter((a) => match(a as unknown as Record<string, unknown>))
    if (table === 'brand_kit_ingest_runs') return runs.filter((r) => match(r as unknown as Record<string, unknown>))
    return []
  }
  b.limit = async (n: number) => ({ data: rowsNow().slice(0, n), error: null })
  // A builder awaited without a terminal (`.select().in()`), as the real one is.
  b.then = (resolve: (v: { data: unknown[]; error: null }) => void) => resolve({ data: rowsNow(), error: null })
  b.maybeSingle = async () =>
    table === 'brand_kits'
      ? {
          data: {
            visual_identity: opts.visualIdentity ?? null,
            color_overrides: opts.colorOverrides ?? null,
          },
          error: null,
        }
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

// ENG-772 — the fallback used to take the four cleanest of the newest THIRTY pictures overall,
// and an Instagram read brings sixty: the handles read earlier were never in the room, and a
// hand-picked slide older than the newest thirty silently dropped out.
describe('ENG-772 — the scraped fallback spans every source; a selection is honoured by id', () => {
  const scraped = (run: string, n: number, density: number): AssetRow => ({
    id: `${run}-${n}`,
    storage_path: `${WS}/${run}/${n}.jpg`,
    ingest_run_id: run,
    is_usable: true,
    text_density: density,
  })
  const read = (id: string, handle: string, hour: number, sourceType = 'instagram') => ({
    id,
    source_type: sourceType,
    source_ref: `https://www.instagram.com/${handle}/`,
    created_at: new Date(Date.UTC(2026, 8, 21, hour)).toISOString(),
  })

  it('takes one picture from each source in turn — cleanest source first, cleanest of each first', async () => {
    const { client } = makeClient({
      visualIdentity: VI,
      runs: [read('r-new', 'holler.academy', 8), read('r-mid', 'date.uae', 7), read('r-old', 'khamsa', 6)],
      // Newest first, as the pool query orders them. The newest read's pictures are the busiest,
      // so a global cleanest-four would have taken every slot from the two older reads — and the
      // newest read would have had none.
      assets: [
        scraped('r-new', 0, 0.12),
        scraped('r-new', 1, 0.14),
        scraped('r-mid', 0, 0.05),
        scraped('r-mid', 1, 0.02),
        scraped('r-old', 0, 0.01),
        scraped('r-old', 1, 0.03),
      ],
    })

    const branding = await loadClientImageBranding(WS, client)

    expect(branding.referenceImageUrls).toEqual([
      `signed:${BRAND_KIT_BUCKET}:${WS}/r-old/0.jpg`, // the source with the cleanest picture
      `signed:${BRAND_KIT_BUCKET}:${WS}/r-mid/1.jpg`,
      `signed:${BRAND_KIT_BUCKET}:${WS}/r-new/0.jpg`, // the busiest source still gets its turn
      `signed:${BRAND_KIT_BUCKET}:${WS}/r-old/1.jpg`, // second round starts over
    ])
    expect(branding.refTier).toBe('scraped')
  })

  it('at equal density a YouTube source takes its turn after the others; the newer read breaks the rest', async () => {
    const { client } = makeClient({
      visualIdentity: VI,
      runs: [read('r-yt', 'acme', 8, 'youtube'), read('r-ig-old', 'khamsa', 6), read('r-ig-new', 'date.uae', 7)],
      assets: [scraped('r-yt', 0, 0.1), scraped('r-ig-old', 0, 0.1), scraped('r-ig-new', 0, 0.1)],
    })

    const branding = await loadClientImageBranding(WS, client)

    expect(branding.referenceImageUrls).toEqual([
      `signed:${BRAND_KIT_BUCKET}:${WS}/r-ig-new/0.jpg`,
      `signed:${BRAND_KIT_BUCKET}:${WS}/r-ig-old/0.jpg`,
      `signed:${BRAND_KIT_BUCKET}:${WS}/r-yt/0.jpg`,
    ])
  })

  it('an operator-selected picture older than the fallback pool is still the one used', async () => {
    const selected = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const { client } = makeClient({
      visualIdentity: { ...VI, style_reference_asset_ids: [selected] },
      runs: [read('r-new', 'holler.academy', 8), read('r-old', 'khamsa', 6)],
      assets: [
        // A thousand newer pictures fill the pool; the selected one sits behind all of them.
        ...Array.from({ length: 1000 }, (_, n) => scraped('r-new', n, 0.1)),
        { ...scraped('r-old', 0, 0.2), id: selected },
      ],
    })

    const branding = await loadClientImageBranding(WS, client)

    expect(branding.referenceImageUrls).toEqual([`signed:${BRAND_KIT_BUCKET}:${WS}/r-old/0.jpg`])
    expect(branding.refTier).toBe('scraped')
  })

  it('a selected picture switched off for AI is not resurrected by the id read', async () => {
    const selected = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    const { client } = makeClient({
      visualIdentity: { ...VI, style_reference_asset_ids: [selected] },
      runs: [read('r-new', 'holler.academy', 8)],
      assets: [scraped('r-new', 0, 0.1), { ...scraped('r-new', 1, 0.5), id: selected, is_usable: false }],
    })

    const branding = await loadClientImageBranding(WS, client)

    expect(branding.referenceImageUrls).toEqual([`signed:${BRAND_KIT_BUCKET}:${WS}/r-new/0.jpg`])
  })
})

describe('attachment present: REFERENCE-LED — the attachment takes every slot', () => {
  /**
   * This suite asserts the REVERSAL of the original reserved-brand-slot rule (Andre, 2026-08-30).
   *
   * The reserve was deliberate: it kept >=1 brand image in the slots so "make it like THIS" could
   * never erase the brand look, which matters most for a client whose `visual_identity` is empty,
   * because the palette directive is '' for them. The trade was accepted knowingly — an operator
   * who attaches a reference has chosen that look on purpose, and being silently overruled by a
   * slot they cannot see is the worse failure. These tests exist so the reversal is a decision on
   * the record rather than a regression someone "fixes" back.
   *
   * What an attachment must NEVER take is the LOGO, which does not travel through this module at
   * all — see the logo test at the end.
   */
  const assets = [
    uploadedAsset(`${WS}/kit-1/a.jpg`),
    uploadedAsset(`${WS}/kit-1/b.jpg`),
    uploadedAsset(`${WS}/kit-1/c.jpg`),
    uploadedAsset(`${WS}/kit-1/d.jpg`),
  ]

  it('ONE attachment stands alone — brand images do not fill the remainder', async () => {
    // The 2026-08-30 regression, as a test. The first cut let brand photos take the leftover slots,
    // so a single attachment ran 1-against-3 and the house look won on numbers: the operator saw a
    // carousel in the client's palette and concluded the reference had been ignored.
    const { client } = makeClient({ visualIdentity: VI, assets })
    const branding = await loadClientImageBranding(WS, client, {
      adHocReferences: [{ bucket: TRANSIENT_ATTACHMENT_BUCKET, path: `${WS}/att-1.png` }],
    })
    expect(branding.referenceImageUrls).toEqual([
      `signed:${TRANSIENT_ATTACHMENT_BUCKET}:${WS}/att-1.png`,
    ])
    expect(branding.referenceImageUrls.some((u) => u.includes(BRAND_KIT_BUCKET))).toBe(false)
    expect(branding.adHocCount).toBe(1)
    expect(branding.refTier).toBe('none')
  })

  it('attachments FILL the cap — no brand slot is held back any more', async () => {
    const { client } = makeClient({ visualIdentity: VI, assets })
    const branding = await loadClientImageBranding(WS, client, {
      adHocReferences: [1, 2, 3, 4, 5].map((n) => ({
        bucket: TRANSIENT_ATTACHMENT_BUCKET,
        path: `${WS}/att-${n}.png`,
      })),
    })
    expect(branding.referenceImageUrls).toHaveLength(4)
    expect(branding.adHocCount).toBe(4) // was cap − 1 while the reserve stood
    expect(branding.referenceImageUrls.some((u) => u.includes(BRAND_KIT_BUCKET))).toBe(false)
    // Honest provenance: nothing from the kit conditioned this render.
    expect(branding.refTier).toBe('none')
  })

  it('the brand palette directive yields to the reference, and says the logo still applies', async () => {
    const { client } = makeClient({ visualIdentity: VI, assets })
    const branding = await loadClientImageBranding(WS, client, {
      adHocReferences: [{ bucket: TRANSIENT_ATTACHMENT_BUCKET, path: `${WS}/att-1.png` }],
    })
    expect(branding.paletteDirective).not.toContain('BRAND LOOK')
    expect(branding.paletteDirective).toContain('REFERENCE-LED LOOK')
    // Not merely blanked — an empty directive would leave the model unguided.
    expect(branding.paletteDirective).toMatch(/logo/i)
  })

  it('with NO attachment the brand look is untouched — every automated run takes this path', async () => {
    const { client } = makeClient({ visualIdentity: VI, assets })
    const branding = await loadClientImageBranding(WS, client)
    expect(branding.paletteDirective).toContain('BRAND LOOK')
    expect(branding.referenceImageUrls.every((u) => u.includes(BRAND_KIT_BUCKET))).toBe(true)
    expect(branding.adHocCount).toBe(0)
  })

  it('an empty visual_identity plus an attachment now yields NO brand signal — the accepted trade', async () => {
    const { client } = makeClient({ visualIdentity: null, assets })
    const branding = await loadClientImageBranding(WS, client, {
      adHocReferences: [1, 2, 3, 4].map((n) => ({
        bucket: TRANSIENT_ATTACHMENT_BUCKET,
        path: `${WS}/att-${n}.png`,
      })),
    })
    // Stated rather than hidden: this client's piece will not resemble them, by the operator's
    // own instruction. The reserve existed for exactly this case.
    expect(branding.referenceImageUrls.some((u) => u.includes(BRAND_KIT_BUCKET))).toBe(false)
    expect(branding.paletteDirective).toContain('REFERENCE-LED LOOK')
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
    // Nothing was actually overridden, so the brand look must come back with it.
    expect(branding.paletteDirective).toContain('BRAND LOOK')
  })

  it('no brand assets at all → ad-hoc fills up to the cap', async () => {
    const { client } = makeClient({ visualIdentity: null, assets: [] })
    const branding = await loadClientImageBranding(WS, client, {
      adHocReferences: [1, 2, 3, 4, 5].map((n) => ({
        bucket: TRANSIENT_ATTACHMENT_BUCKET,
        path: `${WS}/att-${n}.png`,
      })),
    })
    expect(branding.adHocCount).toBe(4)
    expect(branding.refTier).toBe('none')
  })

  it('text-heavy brand assets stay excluded — and with an attachment, so do the clean ones', async () => {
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
    ])
    // Without an attachment the clean asset is still selected — the exclusion rule is untouched.
    const noAttachment = await loadClientImageBranding(WS, client)
    expect(noAttachment.referenceImageUrls).toEqual([
      `signed:${BRAND_KIT_BUCKET}:${WS}/kit-1/clean.jpg`,
    ])
  })

  it('THE LOGO IS NOT THIS MODULE\'S TO OVERRIDE — it never appears in these slots', async () => {
    // "Everything except the logo" holds because the logo travels a different road entirely:
    // `theme.brandMarkUrl` → the carousel reference manifest's own `logo` role. If a future change
    // ever routes the mark through here, this fails and the exception stops being true silently.
    const { client } = makeClient({ visualIdentity: VI, assets })
    const branding = await loadClientImageBranding(WS, client, {
      adHocReferences: [{ bucket: TRANSIENT_ATTACHMENT_BUCKET, path: `${WS}/att-1.png` }],
    })
    expect(branding.referenceImageUrls.some((u) => /logo|brandmark|brand-mark/i.test(u))).toBe(false)
    expect(branding.paletteDirective).toMatch(/logo is applied separately/i)
  })
})

describe('ENG-473 — operator colour overrides reach the image prompt', () => {
  const assets = [uploadedAsset(`${WS}/kit-1/a.jpg`)]

  it('named override roles appear in the directive; detected hexes that were not overridden do not replace them', async () => {
    const { client } = makeClient({
      visualIdentity: { ...VI, palette: ['#b8451e', '#111111', '#f4f0e8'] },
      colorOverrides: { primary: '#00AA77', background: '#050505' },
      assets,
    })
    const branding = await loadClientImageBranding(WS, client)
    expect(branding.paletteDirective).toContain('BRAND LOOK')
    expect(branding.paletteDirective).toContain('primary #00aa77')
    expect(branding.paletteDirective).toContain('background #050505')
    // Accent falls back to the primary override (same as carousel text layers), not a leftover detected hex.
    expect(branding.paletteDirective).not.toMatch(/accent #/)
    expect(branding.paletteDirective).not.toContain('Use this brand colour palette:')
    expect(branding.paletteDirective).toContain('Photography style: documentary')
  })

  it('no override keeps the detected palette list', async () => {
    const { client } = makeClient({
      visualIdentity: { ...VI, palette: ['#b8451e', '#111111'] },
      assets,
    })
    const branding = await loadClientImageBranding(WS, client)
    expect(branding.paletteDirective).toContain('Use this brand colour palette: #b8451e, #111111')
    expect(branding.paletteDirective).not.toContain('brand colour roles')
  })

  it('an attachment still suppresses overrides — reference-led wins', async () => {
    const { client } = makeClient({
      visualIdentity: VI,
      colorOverrides: { primary: '#00aa77', accent: '#ff00aa', background: '#050505' },
      assets,
    })
    const branding = await loadClientImageBranding(WS, client, {
      adHocReferences: [{ bucket: TRANSIENT_ATTACHMENT_BUCKET, path: `${WS}/att-1.png` }],
    })
    expect(branding.paletteDirective).toContain('REFERENCE-LED LOOK')
    expect(branding.paletteDirective).not.toContain('#00aa77')
    expect(branding.paletteDirective).not.toContain('brand colour roles')
  })

  it('missing roles fill from detected hexes that are actually in the palette', async () => {
    const { client } = makeClient({
      visualIdentity: { ...VI, palette: ['#ffffff', '#00aa77', '#050505'] },
      colorOverrides: { text: '#eeeeee' },
      assets,
    })
    const branding = await loadClientImageBranding(WS, client)
    expect(branding.paletteDirective).toContain('primary #00aa77')
    expect(branding.paletteDirective).toContain('background #050505')
    expect(branding.paletteDirective).toContain('text #eeeeee')
    expect(branding.paletteDirective).not.toContain('#f0612a')
  })

  it('an explicit accent role is named separately from primary', async () => {
    const { client } = makeClient({
      visualIdentity: VI,
      colorOverrides: { primary: '#112233', accent: '#ff00aa' },
      assets,
    })
    const branding = await loadClientImageBranding(WS, client)
    expect(branding.paletteDirective).toContain('primary #112233')
    expect(branding.paletteDirective).toContain('accent #ff00aa')
  })

  it('overrides alone still produce a brand look when visual_identity is empty', async () => {
    const { client } = makeClient({
      visualIdentity: null,
      colorOverrides: { primary: '#112233' },
      assets,
    })
    const branding = await loadClientImageBranding(WS, client)
    expect(branding.paletteDirective).toContain('BRAND LOOK')
    expect(branding.paletteDirective).toContain('primary #112233')
  })

  it('a malformed override row is ignored — detected palette still ships', async () => {
    const { client } = makeClient({
      visualIdentity: VI,
      colorOverrides: { danger: '#ff0000' },
      assets,
    })
    const branding = await loadClientImageBranding(WS, client)
    expect(branding.paletteDirective).toContain('Use this brand colour palette: #B8451E')
    expect(branding.paletteDirective).not.toContain('brand colour roles')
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

describe('ENG-1893 — slides copied for a one-off look never become the brand\'s references', () => {
  const COPY = '44444444-4444-4444-8444-444444444444'
  const OWN = '55555555-5555-4555-8555-555555555555'
  const copied = { ...uploadedAsset(`${WS}/kit-1/copy.jpg`, 0), id: COPY, source_url: 'https://scontent.cdninstagram.com/v/a.jpg' }
  const own = { ...uploadedAsset(`${WS}/kit-1/own.jpg`), id: OWN }

  it('a copied slide (no run, so it looks like an upload) is left out of the fallback pool', async () => {
    loadOneOffOnlyAssetIds.mockResolvedValueOnce(new Set([COPY]))
    const { client } = makeClient({ visualIdentity: VI, assets: [copied, own] })
    const branding = await loadClientImageBranding(WS, client)
    expect(branding.referenceImageUrls).toEqual([`signed:${BRAND_KIT_BUCKET}:${WS}/kit-1/own.jpg`])
  })

  it('when the copied looks cannot be read, every picture with no run but a source URL is left out; uploads stay', async () => {
    loadOneOffOnlyAssetIds.mockRejectedValueOnce(new Error('offline'))
    const { client } = makeClient({ visualIdentity: VI, assets: [copied, own] })
    const branding = await loadClientImageBranding(WS, client)
    expect(branding.referenceImageUrls).toEqual([`signed:${BRAND_KIT_BUCKET}:${WS}/kit-1/own.jpg`])
  })
})

describe('ENG-2411 — a style round\'s painted slides and a style set\'s example reads are never the brand\'s references', () => {
  const painted = (letter: string, n: number) => uploadedAsset(`${WS}/kit-1/style-sets/72ba9cba-8631-489c-8eb3-afd8846e4ff7/${letter}/v1/${n}.png`, 0)
  const scraped = (run: string, n: number): AssetRow => ({ storage_path: `${WS}/${run}/${n}.jpg`, ingest_run_id: run, is_usable: true, text_density: 0.1 })
  const runs = [
    { id: 'own-site', source_type: 'website', source_ref: 'kettle.example', created_at: '2026-11-19T08:00:00Z' },
    { id: 'coffee-shop', source_type: 'instagram', source_ref: 'origincoffee.bar', created_at: '2026-11-26T08:00:00Z' },
  ]

  it('painted slides do not count as uploads: the real product photo is the reference', async () => {
    const { client } = makeClient({ visualIdentity: VI, assets: [painted('A', 0), painted('B', 1), painted('C', 2), uploadedAsset(`${WS}/kit-1/can.jpg`, 0.2)] })
    const branding = await loadClientImageBranding(WS, client)
    expect(branding.referenceImageUrls).toEqual([`signed:${BRAND_KIT_BUCKET}:${WS}/kit-1/can.jpg`])
    expect(branding.refTier).toBe('uploaded')
  })

  it('with only painted slides and website reads, the brand\'s own read is used and the example read is not', async () => {
    loadStyleSetSourceRunIds.mockResolvedValueOnce(new Set(['coffee-shop']))
    const { client } = makeClient({ visualIdentity: VI, runs, assets: [painted('A', 0), scraped('coffee-shop', 0), scraped('coffee-shop', 1), scraped('own-site', 0)] })
    const branding = await loadClientImageBranding(WS, client)
    expect(branding.referenceImageUrls).toEqual([`signed:${BRAND_KIT_BUCKET}:${WS}/own-site/0.jpg`])
    expect(branding.refTier).toBe('scraped')
  })

  it('when the example reads cannot be found, nothing scraped is used', async () => {
    loadStyleSetSourceRunIds.mockRejectedValueOnce(new Error('offline'))
    const { client } = makeClient({ visualIdentity: VI, runs, assets: [scraped('coffee-shop', 0), scraped('own-site', 0)] })
    const branding = await loadClientImageBranding(WS, client)
    expect(branding.referenceImageUrls).toEqual([])
  })
})
