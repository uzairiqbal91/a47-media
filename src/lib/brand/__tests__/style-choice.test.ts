/**
 * ENG-1547 — match a story to a style set, keep the reason, switch without dropping the
 * previous version, re-check a client-sent choice, and stop free switches at the cap.
 */
import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import type { BrandIdentity } from '@/lib/brand/brand-identity'
import {
  STYLE_SWITCH_FREE_CAP,
  chooseStyleSet,
  chooseStyleSetForStory,
  identityForPieceStyle,
  loadStyleChoiceScreen,
  morningStyleSetId,
  recheckStyleChoice,
  resolveStyleChoiceForRun,
  styleSetNameKey,
  switchPieceStyle,
  type StyleSetForMatch,
} from '@/lib/brand/style-choice'
import { styleSetsPromptSection } from '@/lib/brand/style-set-gallery'
import type { BrandStyleSetSummary } from '@/lib/brand/style-generations'

const WS = '55555555-5555-4555-8555-555555555555'
const SPORTS = '11111111-1111-4111-8111-111111111111'
const SERIOUS = '22222222-2222-4222-8222-222222222222'
const RED = '33333333-3333-4333-8333-333333333333'
const PIECE = '77777777-7777-4777-8777-777777777777'
const RUN = '88888888-8888-4888-8888-888888888888'
const ASSET = '44444444-4444-4444-8444-444444444444'
const FOREIGN = '99999999-9999-4999-8999-999999999999'
const OFF = '66666666-6666-4666-8666-666666666666'

const sports: StyleSetForMatch = {
  id: SPORTS, name: 'Sports desk', medium: 'carousel', tags: ['Sports'], isDefault: false, createdAt: '2026-10-02', status: null,
}
const serious: StyleSetForMatch = {
  id: SERIOUS, name: 'Night Edition', medium: 'carousel', tags: ['Serious news'], isDefault: true, createdAt: '2026-10-01', status: null,
}
const red: StyleSetForMatch = {
  id: RED, name: 'Red Signal', medium: 'carousel', tags: ['Sports', 'Breaking'], isDefault: false, createdAt: '2026-10-03', status: null,
}

type Row = Record<string, unknown>

function memory(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = {}
  for (const [name, rows] of Object.entries(seed)) tables[name] = rows.map((row) => ({ ...row }))
  const client = {
    from(table: string) {
      const rows = tables[table] ?? []
      tables[table] = rows
      let op: 'select' | 'update' | 'insert' = 'select'
      let payload: Row = {}
      const filters: Array<[string, unknown]> = []
      const within: Array<[string, unknown[]]> = []
      const matched = () => rows.filter((row) =>
        filters.every(([column, value]) => row[column] === value)
        && within.every(([column, values]) => values.includes(row[column])))
      const exec = () => {
        const hit = matched()
        if (op === 'update') for (const row of hit) Object.assign(row, payload)
        return { data: hit, error: null as null }
      }
      const builder: Record<string, unknown> = {
        select: () => builder,
        insert: (value: Row) => { op = 'insert'; payload = value; return builder },
        update: (value: Row) => { op = 'update'; payload = value; return builder },
        eq: (column: string, value: unknown) => { filters.push([column, value]); return builder },
        in: (column: string, values: unknown[]) => { within.push([column, values]); return builder },
        order: () => builder,
        limit: () => builder,
        maybeSingle: async () => {
          const { data, error } = exec()
          return { data: data[0] ?? null, error }
        },
        single: async () => {
          if (op === 'insert') {
            const row = {
              id: `variant-${rows.length + 1}`,
              is_selected: false,
              render_metadata: {},
              image_urls: [],
              ...payload,
            }
            rows.push(row)
            return { data: row, error: null }
          }
          const { data } = exec()
          return { data: data[0] ?? null, error: data[0] ? null : { message: 'missing' } }
        },
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(exec()).then(resolve),
      }
      return builder
    },
    async rpc(name: string, args: { p_variant_id?: string }) {
      if (name === 'select_content_render_variant') {
        for (const row of tables.content_render_variants ?? []) row.is_selected = row.id === args.p_variant_id
      }
      return { error: null }
    },
  }
  return { client: client as unknown as SupabaseClient, tables }
}

function pieceWorld() {
  return memory({
    brand_style_sets: [
      view(sports),
      view(serious),
      view(red),
    ],
    brand_kit_reference_sets: [
      { id: SPORTS, client_workspace_id: WS, name: 'Sports desk', origin: 'generated', source_post_url: null, ingest_run_id: null, created_at: '2026-10-02', updated_at: '2026-10-02' },
    ],
    brand_kit_reference_set_items: [
      { set_id: SPORTS, asset_id: ASSET, position: 0, role: 'cover', enabled: true, restored_from_grader: false },
      { set_id: SPORTS, asset_id: OFF, position: 1, role: null, enabled: true, restored_from_grader: false },
    ],
    brand_kit_assets: [
      { id: ASSET, client_workspace_id: WS, kind: 'image', is_usable: true },
      { id: OFF, client_workspace_id: WS, kind: 'image', is_usable: false },
    ],
    content_outputs: [{ id: PIECE, run_id: RUN, client_workspace_id: WS }],
    runs: [{ id: RUN, client_workspace_id: WS, metadata: { style_choice: { setId: SERIOUS, name: 'Stolen', reason: 'Matched Serious news.', source: 'match', storyTags: ['Serious news'], matchedTags: ['Serious news'] } } }],
    content_render_variants: [{
      id: 'variant-original',
      content_output_id: PIECE,
      run_id: RUN,
      client_workspace_id: WS,
      method: 'ai_reference',
      status: 'needs_review',
      attempt_number: 1,
      is_selected: true,
      render_metadata: {},
    }],
  })
}

function view(set: StyleSetForMatch): Row {
  return {
    id: set.id,
    client_workspace_id: WS,
    brand_kit_id: null,
    medium: set.medium,
    kind: 'image_carousel',
    name: set.name,
    origin: 'generated',
    topic_tags: set.tags,
    generated_variation_id: null,
    style_profile: null,
    format: null,
    status: set.status,
    is_style_default: set.isDefault,
    cover_path: null,
    created_at: set.createdAt,
    updated_at: set.createdAt,
  }
}

const sets = [sports, serious, red]

describe('ENG-1547 pick a style set', () => {
  it('matches the story tag, and a tie waits for the model', () => {
    const matched = chooseStyleSet({ sets, storyTags: ['Serious news'] })
    expect(matched.choice).toMatchObject({ setId: SERIOUS, source: 'match', reason: 'Matched Serious news.' })

    const tied = chooseStyleSet({ sets, storyTags: ['Sports'] })
    expect(tied.choice).toBeNull()
    expect(tied.tied?.map((set) => set.id).sort()).toEqual([RED, SPORTS].sort())
  })

  it('breaks a tie with the model, and uses the default when nothing matches', async () => {
    const breakTie = vi.fn(async () => RED)
    const choice = await chooseStyleSetForStory({ sets, storyTags: ['Sports'] }, breakTie, { title: 'Late winner' })
    expect(breakTie).toHaveBeenCalledOnce()
    expect(choice).toMatchObject({ setId: RED, source: 'tie' })
    expect(choice?.reason).toMatch(/small model picked Red Signal/)

    const fallback = chooseStyleSet({ sets, storyTags: ['Lifestyle'] })
    expect(fallback.choice).toMatchObject({
      setId: SERIOUS,
      source: 'default',
    })
    expect(fallback.choice?.reason).toMatch(/default \(Night Edition\)/)
  })

  it('honours a named set, including "use the Red Signal style"', () => {
    expect(styleSetNameKey('use the Red Signal style')).toBe('red signal')
    const named = chooseStyleSet({ sets, storyTags: ['Lifestyle'], requestedName: 'use the Red Signal style' })
    expect(named.choice).toMatchObject({ setId: RED, source: 'named', reason: 'The operator asked for Red Signal.' })
  })

  it('classifies own copy before matching, and does not classify a story that already has tags', async () => {
    const { client } = memory({
      brand_style_sets: [view(sports), view(serious)],
      brand_kits: [{ client_workspace_id: WS, visual_identity: { style_reference_set_id: SERIOUS } }],
    })
    const classify = vi.fn(async () => ['sports'])
    const own = await resolveStyleChoiceForRun(client, {
      workspaceId: WS,
      modality: 'carousel',
      article: { title: 'My matchday', summary: 'We won.', topicTags: [], sourceType: 'operator_copy' },
      classify,
      breakTie: async () => null,
    })
    expect(classify).toHaveBeenCalledOnce()
    expect(own).toMatchObject({ setId: SPORTS, reason: 'Matched Sports.' })

    const tagged = await resolveStyleChoiceForRun(client, {
      workspaceId: WS,
      modality: 'carousel',
      article: { title: 'Markets', summary: '', topicTags: ['business'], sourceType: 'editorial' },
      classify,
      breakTie: async () => null,
    })
    expect(classify).toHaveBeenCalledOnce()
    expect(tagged?.setId).toBe(SERIOUS)
    expect(tagged?.reason).toMatch(/default/)
  })

  it('ENG-1653: with no match, the brand\'s chosen style is used, not an older set flagged default', async () => {
    const { client } = memory({
      // The backfill flagged the oldest set (Night Edition); the brand chose Sports desk.
      brand_style_sets: [view(sports), view(serious)],
      brand_kits: [{ client_workspace_id: WS, visual_identity: { style_reference_set_id: SPORTS } }],
    })
    const choice = await resolveStyleChoiceForRun(client, {
      workspaceId: WS,
      modality: 'carousel',
      article: { title: 'Markets', summary: '', topicTags: ['business'], sourceType: 'editorial' },
      breakTie: async () => null,
    })
    expect(choice).toMatchObject({ setId: SPORTS, source: 'default' })
    expect(choice?.reason).toMatch(/default \(Sports desk\)/)
  })

  it('ENG-1653: a brand whose style is not a set keeps its own style when nothing matches', async () => {
    const { client } = memory({
      brand_style_sets: [view(sports), view(serious)],
      brand_kits: [{ client_workspace_id: WS, visual_identity: { style_reference_kind: 'manual' } }],
    })
    const choice = await resolveStyleChoiceForRun(client, {
      workspaceId: WS,
      modality: 'carousel',
      article: { title: 'Markets', summary: '', topicTags: ['business'], sourceType: 'editorial' },
      breakTie: async () => null,
    })
    expect(choice).toBeNull()
  })

  it('ENG-1653: a morning reel with no tag match keeps the brand\'s reel kit default', async () => {
    const { client } = memory({
      brand_style_sets: [
        view({ ...sports, medium: 'video', tags: ['Sports'], name: 'Match reel' }),
        view({ ...serious, medium: 'video' }),
      ],
    })
    // Tagged Business & markets: no set matches, so neither the oldest kit nor a flagged one wins.
    await expect(morningStyleSetId(client, WS, 'Stock markets fall as the economy slows')).resolves.toBeNull()
  })

  it('stores the reason, and a client-sent choice is re-checked against this brand', () => {
    const stored = chooseStyleSet({ sets, storyTags: ['Serious news'] }).choice
    expect(stored?.reason).toBe('Matched Serious news.')

    const forged = recheckStyleChoice(
      { setId: FOREIGN, name: 'Stolen', reason: 'trust me', source: 'named' },
      sets,
    )
    expect(forged).toBeNull()

    const renamed = recheckStyleChoice(
      { setId: SPORTS, name: 'Stolen', reason: 'Matched Sports.', source: 'match', storyTags: ['Sports'] },
      sets,
    )
    expect(renamed).toMatchObject({ setId: SPORTS, name: 'Sports desk', reason: 'Matched Sports.' })
  })

  it('does not apply a style set that is not this brand\'s', async () => {
    const { client } = pieceWorld()
    const identity = { visualIdentity: { palette: ['#111111'], typography: '', composition: '', mood: '', subjects: [], photography_style: '' } } as unknown as BrandIdentity
    const kept = await identityForPieceStyle(client, WS, { style_choice: { setId: FOREIGN, name: 'Stolen', reason: 'x', source: 'named' } }, identity)
    expect(kept.visualIdentity?.style_reference_set_id).toBeUndefined()

    const applied = await identityForPieceStyle(client, WS, { style_choice: { setId: SPORTS, name: 'Stolen', reason: 'Matched Sports.', source: 'match' } }, identity)
    expect(applied.visualIdentity?.style_reference_set_name).toBe('Sports desk')
    expect(applied.visualIdentity?.style_reference_set_id).toBe(SPORTS)
    expect(applied).not.toBe(identity)
    // ENG-1653: a picture switched off for AI stays out of the override.
    expect(applied.visualIdentity?.style_reference_asset_ids).toEqual([ASSET])

    // ENG-1653: the brand's own set is already on the kit; the kit's selection is kept as is.
    const own = { visualIdentity: { ...identity.visualIdentity, style_reference_set_id: SPORTS, style_reference_asset_ids: [ASSET] } } as unknown as BrandIdentity
    const ownChoice = { style_choice: { setId: SPORTS, name: 'Sports desk', reason: 'No style set is tagged for this story.', source: 'default' } }
    await expect(identityForPieceStyle(client, WS, ownChoice, own)).resolves.toBe(own)
  })

  it('ENG-1653: Auto and the switch menu use the brand\'s chosen style as the default', async () => {
    const { client } = pieceWorld()
    const before = await loadStyleChoiceScreen(client, WS, PIECE)
    expect(before.sets.filter((set) => 'isDefault' in set && set.isDefault)).toEqual([])

    const chose = pieceWorld()
    chose.tables.brand_kits = [{ client_workspace_id: WS, visual_identity: { style_reference_set_id: SPORTS } }]
    const screen = await loadStyleChoiceScreen(chose.client, WS, PIECE)
    expect(screen.sets.filter((set) => 'isDefault' in set && set.isDefault).map((set) => set.id)).toEqual([SPORTS])
  })

  it('switches to a new version and keeps the old one', async () => {
    const { client, tables } = pieceWorld()
    const screen = await loadStyleChoiceScreen(client, WS, PIECE)
    expect(screen.sets[0]).toMatchObject({ id: 'auto', name: 'Auto (recommended)' })
    expect(screen.choice?.name).toBe('Night Edition')

    const switched = await switchPieceStyle(client, { workspaceId: WS, contentOutputId: PIECE, setId: SPORTS })
    expect(switched.previousVariantId).toBe('variant-original')
    expect(switched.keptPrevious).toBe(true)
    expect(switched.choice.reason).toBe('Switched from Night Edition to Sports desk.')
    const ids = tables.content_render_variants.map((row) => row.id)
    expect(ids).toContain('variant-original')
    expect(ids).toContain(switched.variantId)
    expect(tables.content_render_variants.find((row) => row.id === 'variant-original')).toBeTruthy()
    expect(tables.content_render_variants.find((row) => row.id === 'variant-original')?.is_selected).toBe(true)
    expect(tables.content_render_variants.find((row) => row.id === switched.variantId)?.is_selected).toBe(false)
    expect(tables.content_render_variants.find((row) => row.id === switched.variantId)?.status).toBe('queued')
    expect((tables.runs[0].metadata as { style_choice: { reason: string } }).style_choice.reason).toBe(switched.choice.reason)
  })

  it('stops free style switches at the cap and does not open another version', async () => {
    const { client, tables } = pieceWorld()
    for (let n = 0; n < STYLE_SWITCH_FREE_CAP; n += 1) {
      await switchPieceStyle(client, { workspaceId: WS, contentOutputId: PIECE, setId: n % 2 === 0 ? SPORTS : RED })
    }
    const before = tables.content_render_variants.length
    await expect(switchPieceStyle(client, { workspaceId: WS, contentOutputId: PIECE, setId: SPORTS })).rejects.toThrow(/switched style/)
    expect(tables.content_render_variants).toHaveLength(before)
  })

  it('picks a carousel set for a carousel, and leaves a video set for the reel', async () => {
    const { client } = memory({
      brand_style_sets: [
        view({ ...sports, medium: 'video', tags: ['Sports'], name: 'Match reel' }),
        view(serious),
        view(sports),
      ],
    })
    const choice = await resolveStyleChoiceForRun(client, {
      workspaceId: WS,
      modality: 'carousel',
      article: { title: 'Late winner', summary: 'A football match', topicTags: ['sports'], sourceType: 'editorial' },
      breakTie: async () => null,
    })
    expect(choice).toMatchObject({ setId: SPORTS, medium: 'carousel', reason: 'Matched Sports.' })
  })

  it('matches a morning reel story to a video set by tag', async () => {
    const { client } = memory({
      brand_style_sets: [
        view({ ...sports, medium: 'video', tags: ['Sports'], name: 'Match reel' }),
        view({ ...serious, medium: 'video' }),
      ],
    })
    await expect(morningStyleSetId(client, WS, 'A football match report')).resolves.toBe(SPORTS)
  })

  it('tells the agent the set names and tags', () => {
    const block = styleSetsPromptSection([
      { ...summary(red), isDefault: false },
      { ...summary(serious), isDefault: true },
    ])
    expect(block).toContain('use the Red Signal style')
    expect(block).toContain('Red Signal')
    expect(block).toContain('Sports, Breaking')
    expect(block).toContain('Night Edition (default)')
  })
})

function summary(set: StyleSetForMatch): BrandStyleSetSummary {
  return {
    id: set.id,
    workspaceId: WS,
    brandKitId: null,
    medium: set.medium,
    kind: 'image_carousel',
    name: set.name,
    origin: 'generated',
    topicTags: set.tags,
    generatedVariationId: null,
    styleProfile: null,
    format: null,
    status: set.status,
    isDefault: set.isDefault,
    coverPath: null,
    createdAt: set.createdAt,
    updatedAt: set.createdAt,
  }
}
