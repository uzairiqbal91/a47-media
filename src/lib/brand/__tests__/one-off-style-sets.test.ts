/**
 * ENG-1893 — a look copied from an example in chat is a one-off style set (`origin = 'chat_reference'`):
 * hidden wherever the brand lists its sets and pictures, never the brand's style by the back door, kept
 * (shown again) when a person saves the same post, and made from the slides the chat already read.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const { mirrorImage, persistAsset } = vi.hoisted(() => ({ mirrorImage: vi.fn(), persistAsset: vi.fn() }))
vi.mock('@/lib/ingest/mirror-images', async (orig) => ({
  ...(await orig<typeof import('@/lib/ingest/mirror-images')>()),
  mirrorImage,
  persistAsset,
}))

import {
  ONE_OFF_SET_ORIGIN,
  keepOneOffSet,
  loadOneOffOnlyAssetIds,
  loadReferenceSet,
  loadReferenceSets,
  materialiseCarouselSet,
  selectReferenceSetAsStyle,
} from '@/lib/brand/reference-sets'
import { saveExampleLookFromPost } from '@/lib/brand/instagram-post-set'

const WS = '11111111-1111-4111-8111-111111111111'
const OTHER_WS = '99999999-9999-4999-8999-999999999999'
const KIT = '33333333-3333-4333-8333-333333333333'
const SAVED = '22222222-2222-4222-8222-222222222222'
const COPIED = '44444444-4444-4444-8444-444444444444'
const OWN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const COPY_ONLY = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
const COPY_ALSO_SAVED = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3'
const SCRAPED_REUSED = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4'
const POST = 'https://www.instagram.com/p/EXAMPLE1/'

type Row = Record<string, unknown>

/** Enough of PostgREST for these helpers: filters, inserts that mint ids, updates, the embedded none. */
function memory(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = {}
  for (const [name, rows] of Object.entries(seed)) tables[name] = rows.map((row) => ({ ...row }))
  let minted = 0
  const client = {
    from(table: string) {
      const rows = (tables[table] ??= [])
      let op: 'select' | 'insert' | 'update' | 'delete' = 'select'
      let payload: Row | Row[] = {}
      const tests: Array<(row: Row) => boolean> = []
      let limit: number | null = null
      const matched = () => rows.filter((row) => tests.every((test) => test(row)))
      const exec = (): { data: Row[]; error: null } => {
        if (op === 'insert') {
          const list = (Array.isArray(payload) ? payload : [payload]).map((row) => ({
            id: `00000000-0000-4000-8000-${String(++minted).padStart(12, '0')}`,
            created_at: '2026-11-04',
            updated_at: '2026-11-04',
            ...row,
          }))
          rows.push(...list)
          return { data: list, error: null }
        }
        const hit = matched()
        if (op === 'update') for (const row of hit) Object.assign(row, payload)
        if (op === 'delete') for (const row of hit) rows.splice(rows.indexOf(row), 1)
        return { data: limit == null ? hit : hit.slice(0, limit), error: null }
      }
      const builder: Record<string, unknown> = {
        select: () => builder,
        insert: (value: Row | Row[]) => { op = 'insert'; payload = value; return builder },
        update: (value: Row) => { op = 'update'; payload = value; return builder },
        delete: () => { op = 'delete'; return builder },
        eq: (column: string, value: unknown) => { tests.push((row) => row[column] === value); return builder },
        neq: (column: string, value: unknown) => { tests.push((row) => row[column] !== value); return builder },
        in: (column: string, values: unknown[]) => { tests.push((row) => values.includes(row[column])); return builder },
        is: (column: string, value: unknown) => { tests.push((row) => (row[column] ?? null) === value); return builder },
        not: (column: string, _op: string, value: unknown) => { tests.push((row) => (row[column] ?? null) !== value); return builder },
        order: () => builder,
        limit: (n: number) => { limit = n; return builder },
        maybeSingle: async () => ({ data: exec().data[0] ?? null, error: null }),
        single: async () => {
          const { data } = exec()
          return { data: data[0] ?? null, error: data[0] ? null : { message: 'missing' } }
        },
        then: (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) => Promise.resolve(exec()).then(resolve, reject),
      }
      return builder
    },
  }
  return { client: client as unknown as SupabaseClient, tables }
}

const set = (id: string, origin: string, extra: Row = {}): Row => ({
  id, brand_kit_id: KIT, client_workspace_id: WS, name: origin === ONE_OFF_SET_ORIGIN ? '@creator · example from chat' : 'Saved set',
  origin, source_post_url: null, ingest_run_id: null, created_at: '2026-11-01', updated_at: '2026-11-01', ...extra,
})
const item = (setId: string, assetId: string, position: number): Row => ({ set_id: setId, asset_id: assetId, position, role: null, enabled: true, restored_from_grader: false })
const asset = (id: string, extra: Row = {}): Row => ({ id, client_workspace_id: WS, kind: 'image', is_usable: null, ingest_run_id: null, source_url: null, ...extra })

function world() {
  return memory({
    brand_kit_reference_sets: [
      set(SAVED, 'upload'),
      set(COPIED, ONE_OFF_SET_ORIGIN, { source_post_url: POST }),
    ],
    brand_kit_reference_set_items: [
      item(SAVED, OWN, 0),
      item(SAVED, COPY_ALSO_SAVED, 1),
      item(COPIED, COPY_ONLY, 0),
      item(COPIED, COPY_ALSO_SAVED, 1),
      item(COPIED, SCRAPED_REUSED, 2),
    ],
    brand_kit_assets: [
      asset(OWN),
      asset(COPY_ONLY, { source_url: 'https://cdn.example/1.jpg' }),
      asset(COPY_ALSO_SAVED, { source_url: 'https://cdn.example/2.jpg' }),
      // The brand's own scraped picture, deduped into the copied look by its bytes: still the brand's.
      asset(SCRAPED_REUSED, { ingest_run_id: 'run-1', source_url: 'https://cdn.example/3.jpg' }),
    ],
    brand_kits: [{ id: KIT, client_workspace_id: WS, visual_identity: {} }],
    client_workspaces: [{ id: WS, brand_kit_id: KIT }],
  })
}

describe('ENG-1893 — a one-off look is hidden from the brand, not from its piece', () => {
  it('the brand\'s list of sets leaves the copied look out; the look is still read by id', async () => {
    const { client } = world()
    expect((await loadReferenceSets(client, WS)).map((s) => s.id)).toEqual([SAVED])
    expect((await loadReferenceSet(client, WS, COPIED))?.origin).toBe(ONE_OFF_SET_ORIGIN)
  })

  it('only the pictures copied for the look, and in no kept set, are hidden from the brand\'s pictures', async () => {
    const { client } = world()
    expect([...await loadOneOffOnlyAssetIds(client, WS)]).toEqual([COPY_ONLY])
    expect((await loadOneOffOnlyAssetIds(client, OTHER_WS)).size).toBe(0)
  })

  it('a copied look never becomes the brand\'s style by the back door', async () => {
    const { client, tables } = world()
    await expect(selectReferenceSetAsStyle(client, WS, COPIED)).rejects.toMatchObject({ status: 409 })
    expect(tables.brand_kits[0].visual_identity).toEqual({})
  })

  it('keeping it makes it an ordinary set of the brand; an ordinary set is left as it is', async () => {
    const { client, tables } = world()
    const copied = (await loadReferenceSet(client, WS, COPIED))!
    expect((await keepOneOffSet(client, WS, copied)).origin).toBe('instagram_post')
    expect(tables.brand_kit_reference_sets.find((row) => row.id === COPIED)?.origin).toBe('instagram_post')
    expect((await loadReferenceSets(client, WS)).map((s) => s.id).sort()).toEqual([SAVED, COPIED].sort())

    const saved = (await loadReferenceSet(client, WS, SAVED))!
    expect(await keepOneOffSet(client, WS, saved)).toBe(saved)
  })

  it('a person saving the same post (Look screen, carousel edit) keeps the look instead of a hidden duplicate', async () => {
    const { client, tables } = world()
    tables.brand_kit_asset_sources = [{ brand_kit_id: KIT, ingest_run_id: 'run-2', source_post_key: POST, asset_id: OWN, source_post_url: POST, slide_index: 0, slide_count: 1, source_timestamp: null }]
    const made = await materialiseCarouselSet(client, { workspaceId: WS, brandKitId: KIT, ingestRunId: 'run-2', postKey: POST, origin: 'instagram_post' })
    expect(made).toMatchObject({ created: false, set: { id: COPIED, origin: 'instagram_post' } })
    expect(tables.brand_kit_reference_sets.filter((row) => row.source_post_url === POST)).toHaveLength(1)
  })
})

describe('ENG-1893 — saveExampleLookFromPost: the example the chat read becomes a one-off look', () => {
  const media = {
    authorHandle: 'creator',
    caption: 'Three panels',
    slides: [
      { index: 0, kind: 'image' as const, url: 'https://cdn.example/a.jpg' },
      { index: 1, kind: 'video' as const, posterUrl: 'https://cdn.example/b-cover.jpg' },
      { index: 2, kind: 'video' as const },
      { index: 3, kind: 'image' as const, url: 'https://cdn.example/c.jpg' },
    ],
  }

  beforeEach(() => {
    mirrorImage.mockReset()
    persistAsset.mockReset()
  })

  it('mirrors the slides already read (a video slide by its cover) and saves a hidden set, never the style', async () => {
    const { client, tables } = memory({
      client_workspaces: [{ id: WS, brand_kit_id: KIT }],
      brand_kit_assets: [asset(OWN)],
    })
    mirrorImage.mockImplementation(async (_client: unknown, input: { sourceUrl: string }) => ({ storagePath: `${WS}/${KIT}/${input.sourceUrl.slice(-5)}`, sha1: input.sourceUrl, sourceUrl: input.sourceUrl }))
    let n = 0
    persistAsset.mockImplementation(async (_client: unknown, input: { sourceUrl: string; ingestRunId: string | null }) => {
      const id = `bbbbbbbb-bbbb-4bbb-8bbb-00000000000${++n}`
      tables.brand_kit_assets.push(asset(id, { source_url: input.sourceUrl }))
      return { id, reused: false }
    })

    const saved = await saveExampleLookFromPost(client, { workspaceId: WS, postUrl: 'https://instagram.com/p/EXAMPLE1?igsh=x', media })
    expect(saved).toMatchObject({ ok: true, created: true, set: { origin: ONE_OFF_SET_ORIGIN, sourcePostUrl: POST, name: '@creator · example from chat' } })
    expect(mirrorImage.mock.calls.map((call) => (call[1] as { sourceUrl: string }).sourceUrl)).toEqual([
      'https://cdn.example/a.jpg', 'https://cdn.example/b-cover.jpg', 'https://cdn.example/c.jpg',
    ])
    // No ingest run: the copy never shows among the brand's own reads.
    expect(persistAsset.mock.calls.every((call) => (call[1] as { ingestRunId: unknown }).ingestRunId === null)).toBe(true)
    expect(saved.ok && saved.set.items.map((entry) => entry.position)).toEqual([0, 1, 2])
    expect(tables.brand_kits ?? []).toEqual([])
    expect((await loadReferenceSets(client, WS))).toEqual([])
  })

  it('the same post again (this chat or a saved set of the brand) reuses the set: nothing is mirrored', async () => {
    const { client } = world()
    const again = await saveExampleLookFromPost(client, { workspaceId: WS, postUrl: 'https://www.instagram.com/p/EXAMPLE1/', media })
    expect(again).toMatchObject({ ok: true, created: false, set: { id: COPIED } })
    expect(mirrorImage).not.toHaveBeenCalled()

    const kept = world()
    kept.tables.brand_kit_reference_sets.find((row) => row.id === COPIED)!.origin = 'instagram_post'
    const reused = await saveExampleLookFromPost(kept.client, { workspaceId: WS, postUrl: POST, media })
    expect(reused).toMatchObject({ ok: true, created: false, set: { id: COPIED, origin: 'instagram_post' } })
  })

  it('a link that is not an Instagram post, or slides that will not download, save nothing', async () => {
    const { client, tables } = world()
    expect(await saveExampleLookFromPost(client, { workspaceId: WS, postUrl: 'https://x.com/a/status/1', media })).toEqual({ ok: false, reason: 'not_instagram_post' })
    mirrorImage.mockResolvedValue(null)
    expect(await saveExampleLookFromPost(client, { workspaceId: WS, postUrl: 'https://www.instagram.com/p/OTHER/', media })).toEqual({ ok: false, reason: 'mirror_failed' })
    expect(tables.brand_kit_reference_sets).toHaveLength(2)
  })
})

describe('ENG-1893 — migration 20261104_01 (shape; the fresh-replay job applies it for real)', () => {
  const sql = readFileSync(resolve(process.cwd(), 'supabase/migrations/20261104_01_one_off_carousel_style_sets.sql'), 'utf8')
  const previous = readFileSync(resolve(process.cwd(), 'supabase/migrations/20261025_01_style_set_cover_nulls_last.sql'), 'utf8')

  it('widens the origin check by one value, in one transaction, and touches nothing billing', () => {
    expect(sql).toMatch(/^BEGIN;/m)
    expect(sql).toMatch(/^COMMIT;/m)
    expect(sql).toContain("CHECK (origin IN ('upload', 'instagram_post', 'instagram_carousel', 'generated', 'chat_reference'))")
    expect(sql).not.toMatch(/credits|usage_|stripe/i)
  })

  it('leaves the one-off carousel sets out of brand_style_sets and keeps the reel rule as it was', () => {
    expect(sql).toContain('CREATE OR REPLACE VIEW public.brand_style_sets')
    expect(sql).toContain('WITH (security_invoker = true)')
    expect(sql).toMatch(/FROM public\.brand_kit_reference_sets s[\s\S]*?WHERE s\.origin IS DISTINCT FROM 'chat_reference'\s*UNION ALL/)
    expect(sql).toContain("AND (r.origin IS DISTINCT FROM 'chat_reference' OR r.status = 'confirmed')")
    // The same columns in the same order as the view it replaces (CREATE OR REPLACE VIEW requires it).
    const columns = (text: string) => {
      const view = text.slice(text.indexOf('CREATE OR REPLACE VIEW public.brand_style_sets'))
      return view.slice(view.indexOf('SELECT'), view.indexOf('FROM public.brand_kit_reference_sets s'))
    }
    expect(columns(sql)).toBe(columns(previous))
  })
})
