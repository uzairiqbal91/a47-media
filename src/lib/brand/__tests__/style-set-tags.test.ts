/**
 * ENG-1546 — several sets, one default, fixed tags plus a custom tag, and suggestions
 * that stay unsaved until the person accepts them.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const selectReferenceSetAsStyle = vi.fn()
const setVideoKitDefault = vi.fn()
vi.mock('@/lib/brand/reference-sets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/brand/reference-sets')>()),
  selectReferenceSetAsStyle: (...args: unknown[]) => selectReferenceSetAsStyle(...args),
}))
vi.mock('@/lib/clip-reel/video-kit-store', () => ({
  setVideoKitDefault: (...args: unknown[]) => setVideoKitDefault(...args),
}))

import {
  listStyleSetGallery,
  setStyleSetDefault,
  setStyleSetTags,
  suggestTagsForStyleSet,
  withChosenCarouselDefault,
} from '@/lib/brand/style-set-gallery'
import { STYLE_SET_TOPIC_TAGS, StyleSetTagError, normalizeStyleSetTags, suggestStyleSetTags } from '@/lib/brand/style-set-tags'
import { ReferenceSetError } from '@/lib/brand/reference-sets'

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
        is_style_default: true, cover_path: 'brand/promo-cover.png', created_at: '2026-10-03', updated_at: '2026-10-03',
      },
    ],
    brand_kits: [{ client_workspace_id: WS, visual_identity: { style_reference_set_id: SPORTS } }],
    brand_kit_reference_sets: [
      { id: SPORTS, client_workspace_id: WS, topic_tags: [], is_style_default: true },
      { id: SERIOUS, client_workspace_id: WS, topic_tags: ['Serious news'], is_style_default: false },
      { id: '99999999-9999-4999-8999-999999999999', client_workspace_id: OTHER, topic_tags: [], is_style_default: true },
    ],
    brand_reel_styles: [
      { id: PROMO, client_workspace_id: WS, topic_tags: ['Promo'], is_style_default: true },
    ],
  })
}

describe('ENG-1546 style set tags', () => {
  beforeEach(() => {
    selectReferenceSetAsStyle.mockReset().mockResolvedValue({})
    setVideoKitDefault.mockReset().mockResolvedValue({ ok: true, styleId: PROMO })
  })

  it('ENG-1718: a cue is a whole word, so a traffic story is not tagged Sports', () => {
    expect(suggestStyleSetTags({
      name: 'Al Satwa Roundabout Conversion Cuts Reported Journey Times by 50%',
      notes: 'Dubai’s Roads and Transport Authority (RTA) has replaced Al Satwa Roundabout with a traffic-signal-controlled intersection.',
    })).toEqual([])
    expect(suggestStyleSetTags({ notes: 'An update on the passport rules' })).toEqual([])
    // Plurals and the real words still count.
    expect(suggestStyleSetTags({ notes: 'Two football matches and the league table' })).toEqual(['Sports'])
    expect(suggestStyleSetTags({ notes: 'Stocks fall as markets wobble' })).toEqual(['Business & markets'])
    expect(suggestStyleSetTags({ notes: 'Sports: the Dubai fitness challenge returns' })).toEqual(['Sports'])
  })

  it('suggests from the fixed list and does not treat that as a saved tag', () => {
    expect(suggestStyleSetTags({ name: 'Sports desk', mood: 'match day' })).toEqual(['Sports'])
    expect(STYLE_SET_TOPIC_TAGS).toContain('Business & markets')
    expect(normalizeStyleSetTags(['sports', 'Match day', 'sports'])).toEqual(['Sports', 'Match day'])
  })

  it('ENG-1708: keeps several sets, with cover, name, tags and one default per kind', async () => {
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
    // The chosen style for image carousels, the reel look for reels: each kind keeps its own.
    expect(gallery.sets.filter((set) => set.isDefault).map((set) => [set.id, set.kind])).toEqual([
      [SPORTS, 'image_carousel'],
      [PROMO, 'reel'],
    ])
    expect(sports?.tags).not.toEqual(sports?.suggestedTags)
  })

  it('ENG-1708: a video look becomes the default of its format only; the carousel default stays', async () => {
    const { client } = world()
    await expect(setStyleSetDefault(client, WS, PROMO)).resolves.toEqual({ id: PROMO, isDefault: true })
    expect(setVideoKitDefault).toHaveBeenCalledWith(client, WS, { styleId: PROMO })
    expect(selectReferenceSetAsStyle).not.toHaveBeenCalled()
  })

  it('ENG-1708: an image carousel set becomes the chosen style (and so the carousel default) only', async () => {
    const { client } = world()
    await expect(setStyleSetDefault(client, WS, SERIOUS)).resolves.toEqual({ id: SERIOUS, isDefault: true, analyseStyle: true })
    expect(selectReferenceSetAsStyle).toHaveBeenCalledWith(client, WS, SERIOUS)
    expect(setVideoKitDefault).not.toHaveBeenCalled()
  })

  it('ENG-1708: says why a default could not move', async () => {
    const { client } = world()
    setVideoKitDefault.mockResolvedValueOnce({ ok: false, status: 409, error: 'Only a confirmed style can be the default.' })
    await expect(setStyleSetDefault(client, WS, PROMO)).rejects.toMatchObject({ status: 409, message: 'Only a confirmed style can be the default.' })
    selectReferenceSetAsStyle.mockRejectedValueOnce(new ReferenceSetError('This set has no slide that can be a style — switch at least one on', 400))
    const refused = await setStyleSetDefault(client, WS, SERIOUS).catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(StyleSetTagError)
    expect(refused).toMatchObject({ status: 400 })
    await expect(setStyleSetDefault(client, WS, '77777777-7777-4777-8777-777777777777')).rejects.toMatchObject({ status: 404 })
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
