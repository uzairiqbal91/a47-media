/**
 * ENG-1546 — several sets, one default, fixed tags plus a custom tag, and suggestions
 * that stay unsaved until the person accepts them.
 */
import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import {
  listStyleSetGallery,
  setStyleSetDefault,
  setStyleSetTags,
  suggestTagsForStyleSet,
  withChosenCarouselDefault,
} from '@/lib/brand/style-set-gallery'
import { STYLE_SET_TOPIC_TAGS, normalizeStyleSetTags, suggestStyleSetTags } from '@/lib/brand/style-set-tags'

const WS = '55555555-5555-4555-8555-555555555555'
const OTHER = '66666666-6666-4666-8666-666666666666'
const SPORTS = '11111111-1111-4111-8111-111111111111'
const SERIOUS = '22222222-2222-4222-8222-222222222222'
const PROMO = '33333333-3333-4333-8333-333333333333'

type Row = Record<string, unknown>

function memory(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = {}
  for (const [name, rows] of Object.entries(seed)) tables[name] = rows.map((row) => ({ ...row }))
  const client = {
    from(table: string) {
      const rows = tables[table] ?? []
      tables[table] = rows
      let op: 'select' | 'update' = 'select'
      let payload: Row = {}
      const filters: Array<[string, unknown]> = []
      const excluded: Array<[string, unknown]> = []
      const matched = () => rows.filter((row) =>
        filters.every(([column, value]) => row[column] === value)
        && excluded.every(([column, value]) => row[column] !== value))
      const exec = () => {
        const hit = matched()
        if (op === 'update') for (const row of hit) Object.assign(row, payload)
        return { data: hit, error: null as null }
      }
      const builder: Record<string, unknown> = {
        select: () => builder,
        update: (value: Row) => { op = 'update'; payload = value; return builder },
        eq: (column: string, value: unknown) => { filters.push([column, value]); return builder },
        neq: (column: string, value: unknown) => { excluded.push([column, value]); return builder },
        order: () => builder,
        maybeSingle: async () => {
          const { data, error } = exec()
          return { data: data[0] ?? null, error }
        },
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(exec()).then(resolve),
      }
      return builder
    },
  }
  return { client: client as unknown as SupabaseClient, tables }
}

function world() {
  return memory({
    brand_style_sets: [
      {
        id: SPORTS, client_workspace_id: WS, brand_kit_id: null, medium: 'carousel', kind: 'image_carousel',
        name: 'Sports desk', origin: 'generated', topic_tags: [], generated_variation_id: null,
        style_profile: { mood: 'match day' }, format: null, status: null,
        is_style_default: true, cover_path: 'brand/sports-cover.png', created_at: '2026-10-01', updated_at: '2026-10-01',
      },
      {
        id: SERIOUS, client_workspace_id: WS, brand_kit_id: null, medium: 'carousel', kind: 'image_carousel',
        name: 'Serious news', origin: 'upload', topic_tags: ['Serious news'], generated_variation_id: null,
        style_profile: null, format: null, status: null,
        is_style_default: false, cover_path: null, created_at: '2026-10-02', updated_at: '2026-10-02',
      },
      {
        id: PROMO, client_workspace_id: WS, brand_kit_id: null, medium: 'video', kind: 'reel',
        name: 'Promo reel', origin: 'generated', topic_tags: ['Promo'], generated_variation_id: null,
        style_profile: null, format: 'reel', status: 'confirmed',
        is_style_default: false, cover_path: 'brand/promo-cover.png', created_at: '2026-10-03', updated_at: '2026-10-03',
      },
    ],
    brand_kit_reference_sets: [
      { id: SPORTS, client_workspace_id: WS, topic_tags: [], is_style_default: true },
      { id: SERIOUS, client_workspace_id: WS, topic_tags: ['Serious news'], is_style_default: false },
      { id: '99999999-9999-4999-8999-999999999999', client_workspace_id: OTHER, topic_tags: [], is_style_default: true },
    ],
    brand_reel_styles: [
      { id: PROMO, client_workspace_id: WS, topic_tags: ['Promo'], is_style_default: false },
    ],
  })
}

describe('ENG-1546 style set tags', () => {
  it('suggests from the fixed list and does not treat that as a saved tag', () => {
    expect(suggestStyleSetTags({ name: 'Sports desk', mood: 'match day' })).toEqual(['Sports'])
    expect(STYLE_SET_TOPIC_TAGS).toContain('Business & markets')
    expect(normalizeStyleSetTags(['sports', 'Match day', 'sports'])).toEqual(['Sports', 'Match day'])
  })

  it('keeps several sets, with cover, name, tags and one default', async () => {
    const { client } = world()
    const gallery = await listStyleSetGallery(client, WS)
    expect(gallery.sets).toHaveLength(3)
    expect(gallery.fixedTags).toEqual(STYLE_SET_TOPIC_TAGS)
    const sports = gallery.sets.find((set) => set.id === SPORTS)
    expect(sports).toMatchObject({
      name: 'Sports desk',
      cover: { path: 'brand/sports-cover.png' },
      tags: [],
      isDefault: true,
      suggestedTags: ['Sports'],
    })
    expect(gallery.sets.filter((set) => set.isDefault)).toHaveLength(1)
    expect(sports?.tags).not.toEqual(sports?.suggestedTags)
  })

  it('marks exactly one default across carousel sets and video kits', async () => {
    const { client, tables } = world()
    await setStyleSetDefault(client, WS, PROMO)
    const flagged = [...tables.brand_kit_reference_sets, ...tables.brand_reel_styles]
      .filter((row) => row.client_workspace_id === WS && row.is_style_default === true)
    expect(flagged.map((row) => row.id)).toEqual([PROMO])
    const elsewhere = tables.brand_kit_reference_sets.find((row) => row.client_workspace_id === OTHER)
    expect(elsewhere?.is_style_default).toBe(true)
    // ENG-1656: only the old default is cleared; a set that was never default is not rewritten.
    expect(tables.brand_kit_reference_sets.find((row) => row.id === SERIOUS)?.updated_at).toBeUndefined()
  })

  it('ENG-1656: the carousel default is the style the brand chose, for the gallery and the agent', () => {
    const sets = [
      { id: SPORTS, medium: 'carousel' as const, isDefault: true },
      { id: SERIOUS, medium: 'carousel' as const, isDefault: false },
      { id: PROMO, medium: 'video' as const, isDefault: true },
    ]
    expect(withChosenCarouselDefault(sets, SERIOUS).map((set) => [set.id, set.isDefault])).toEqual([
      [SPORTS, false],
      [SERIOUS, true],
      [PROMO, true],
    ])
    expect(withChosenCarouselDefault(sets, null).filter((set) => set.medium === 'carousel' && set.isDefault)).toEqual([])
  })

  it('saves a fixed tag and a custom tag only when they are accepted', async () => {
    const { client, tables } = world()
    const suggested = await suggestTagsForStyleSet(client, WS, SPORTS)
    expect(suggested).toEqual(['Sports'])
    expect(tables.brand_kit_reference_sets.find((row) => row.id === SPORTS)?.topic_tags).toEqual([])

    const saved = await setStyleSetTags(client, WS, SPORTS, ['Sports', 'Match day'])
    expect(saved).toEqual(['Sports', 'Match day'])
    expect(tables.brand_kit_reference_sets.find((row) => row.id === SPORTS)?.topic_tags).toEqual(['Sports', 'Match day'])
  })

  it('does not write a set that belongs to another workspace', async () => {
    const { client, tables } = world()
    await expect(setStyleSetTags(client, WS, '99999999-9999-4999-8999-999999999999', ['Sports'])).rejects.toThrow(/not found/)
    expect(tables.brand_kit_reference_sets.find((row) => row.client_workspace_id === OTHER)?.topic_tags).toEqual([])
  })
})
