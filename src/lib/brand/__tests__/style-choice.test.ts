/**
 * ENG-1547 — match a story to a style set, keep the reason, switch without dropping the
 * previous version, re-check a client-sent choice, and stop free switches at the cap.
 */
import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const turn = vi.hoisted(() => ({ message: '' as string }))
vi.mock('@/lib/agent/make-reel-tool', () => ({ readTurnMessage: vi.fn(async () => ({ message: turn.message, createdAt: null, readFailed: false })) }))

import type { BrandIdentity } from '@/lib/brand/brand-identity'
import {
  CHAT_REFERENCE_REASON,
  KEPT_CHAT_REFERENCE_REASON,
  keepPieceLook,
  STYLE_SWITCH_FREE_CAP,
  STYLE_SWITCH_RENDERS,
  checkExampleStyleSet,
  chooseStyleSet,
  chooseStyleSetForStory,
  identityForPieceStyle,
  loadStyleChoiceScreen,
  mergeRunMetadata,
  missedRequestedStyleSet,
  morningStyleSetId,
  styleSetNoticeFields,
  recheckStyleChoice,
  resolveStyleChoiceForRun,
  isChatReferenceChoice,
  styleChoiceForExampleSet,
  styleChoiceForNewRun,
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
const NEWS = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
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
    async rpc(name: string, args: Record<string, unknown>) {
      if (name === 'select_content_render_variant') {
        for (const row of tables.content_render_variants ?? []) row.is_selected = row.id === args.p_variant_id
        return { error: null }
      }
      if (name === 'merge_run_metadata') {
        const run = (tables.runs ?? []).find((row) => row.id === args.p_run_id)
        if (!run) return { error: { message: 'run not found' } }
        const patch = args.p_patch && typeof args.p_patch === 'object' && !Array.isArray(args.p_patch)
          ? args.p_patch as Record<string, unknown>
          : {}
        run.metadata = { ...((run.metadata as Record<string, unknown> | undefined) ?? {}), ...patch }
        return { data: null, error: null }
      }
      if (name === 'insert_style_switch_variant') {
        const rows = tables.content_render_variants ?? []
        tables.content_render_variants = rows
        const switches = rows.filter((row) => {
          const meta = row.render_metadata && typeof row.render_metadata === 'object' && !Array.isArray(row.render_metadata)
            ? row.render_metadata as Record<string, unknown>
            : {}
          return meta.styleSwitch === true
        })
        const previousId = args.p_previous_variant_id
        const stillThere = previousId == null || rows.some((row) => row.id === previousId)
        if (!stillThere) return { error: { message: 'the previous version was removed' } }
        if (switches.some((row) => row.status === 'queued' || row.status === 'rendering')) {
          return { error: { message: 'style switch in progress' } }
        }
        const used = switches.filter((row) => row.status !== 'failed').length
        if (used >= Number(args.p_cap)) return { error: { message: 'style switch cap reached' } }
        const created = {
          id: `variant-${rows.length + 1}`,
          content_output_id: args.p_content_output_id,
          run_id: args.p_run_id,
          client_workspace_id: args.p_workspace_id,
          method: args.p_method,
          status: 'queued',
          attempt_number: rows.length + 1,
          is_selected: false,
          render_metadata: {
            styleSwitch: true,
            styleChoice: args.p_style_choice,
            previousVariantId: previousId ?? null,
            previousStyleChoice: ((tables.runs ?? []).find((row) => row.id === args.p_run_id)?.metadata as { style_choice?: unknown } | undefined)?.style_choice ?? null,
          },
        }
        rows.push(created)
        return { data: [{ variant_id: created.id, previous_still_there: true }], error: null }
      }
      return { error: { message: `unexpected rpc ${name}` } }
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
      { id: RED, client_workspace_id: WS, name: 'Red Signal', origin: 'generated', source_post_url: null, ingest_run_id: null, created_at: '2026-10-03', updated_at: '2026-10-03' },
    ],
    brand_kit_reference_set_items: [
      { set_id: SPORTS, asset_id: ASSET, position: 0, role: 'cover', enabled: true, restored_from_grader: false },
      { set_id: SPORTS, asset_id: OFF, position: 1, role: null, enabled: true, restored_from_grader: false },
      { set_id: RED, asset_id: ASSET, position: 0, role: 'cover', enabled: true, restored_from_grader: false },
    ],
    brand_kit_assets: [
      { id: ASSET, client_workspace_id: WS, kind: 'image', is_usable: true },
      { id: OFF, client_workspace_id: WS, kind: 'image', is_usable: false },
    ],
    content_outputs: [{ id: PIECE, run_id: RUN, client_workspace_id: WS, carousel_copy: { slides: [] }, content: {} }],
    runs: [{ id: RUN, client_workspace_id: WS, news_id: NEWS, metadata: { style_choice: { setId: SERIOUS, name: 'Stolen', reason: 'Matched Serious news.', source: 'match', storyTags: ['Serious news'], matchedTags: ['Serious news'] } } }],
    news: [{ news_id: NEWS, title: 'Late winner', summary: 'A football match' }],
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
    kind: set.kind ?? (set.medium === 'video' ? 'reel' : 'image_carousel'),
    name: set.name,
    origin: 'generated',
    topic_tags: set.tags,
    generated_variation_id: null,
    style_profile: null,
    format: set.medium === 'video' ? (set.format ?? (set.kind === 'video_carousel' ? 'carousel' : 'reel')) : null,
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

  it('a misspelt style_set falls back to the default and the notice names the miss', () => {
    const missed = chooseStyleSet({ sets, storyTags: ['Lifestyle'], requestedName: 'Nite Edition' })
    expect(missed.choice).toMatchObject({ setId: SERIOUS, source: 'default' })
    expect(missed.choice?.reason).toMatch(/No style set named "Nite Edition"/)
    expect(missedRequestedStyleSet('Nite Edition', missed.choice)).toBe(missed.choice?.reason)
    expect(missedRequestedStyleSet('Night Edition', missed.choice)).toBeNull()
  })

  it('the switch renderer flag is on once a queued version can be painted', () => {
    expect(STYLE_SWITCH_RENDERS).toBe(true)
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

  it('ENG-1727 — a chosen set brings its own analysed profile, never the kit\'s', async () => {
    const { client, tables } = pieceWorld()
    const kitProfile = { referenceAssetIds: ['kit-asset'], mood: 'kit' }
    const identity = { visualIdentity: { palette: [], typography: '', composition: '', mood: '', subjects: [], photography_style: '', carousel_style_profile: kitProfile } } as unknown as BrandIdentity
    const choice = { style_choice: { setId: SPORTS, name: 'Sports desk', reason: 'Matched Sports.', source: 'match' } }

    // Not analysed yet: no profile at all, so the reader analyses the set (and keeps it on the set).
    const fresh = await identityForPieceStyle(client, WS, choice, identity)
    expect((fresh.visualIdentity as Record<string, unknown>).carousel_style_profile).toBeUndefined()

    const setProfile = { referenceAssetIds: [ASSET], mood: 'sports' }
    tables.brand_kit_reference_sets.find((row) => row.id === SPORTS)!.style_profile = setProfile
    const kept = await identityForPieceStyle(client, WS, choice, identity)
    expect((kept.visualIdentity as Record<string, unknown>).carousel_style_profile).toEqual(setProfile)
    expect(identity.visualIdentity).toMatchObject({ carousel_style_profile: kitProfile })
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

  it('ENG-1890 — a piece made from an example picture says the example set the look', async () => {
    const plain = pieceWorld()
    const before = await loadStyleChoiceScreen(plain.client, WS, PIECE)
    expect(before.choice?.reason).toBe('Matched Serious news.')

    const { client, tables } = pieceWorld()
    const run = tables.runs[0] as { metadata: Record<string, unknown> }
    run.metadata = { ...run.metadata, ad_hoc_references: [`agent-chat-attachments/${WS}/example.jpg`] }
    const screen = await loadStyleChoiceScreen(client, WS, PIECE)
    expect(screen.choice?.reason).toContain('follows the example picture from chat, for this piece only')
    expect(screen.choice?.reason).toContain(screen.choice?.name ?? '')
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
    expect(tables.content_render_variants.find((row) => row.id === switched.variantId)?.render_metadata).toMatchObject({
      styleSwitch: true,
      previousVariantId: 'variant-original',
    })
    expect(tables.content_render_variants.find((row) => row.id === switched.variantId)?.render_metadata).toMatchObject({
      styleChoice: { setId: SPORTS, reason: switched.choice.reason },
    })
    // ENG-1656 — nothing is painted yet, so the piece still names the set it is in.
    expect((tables.runs[0].metadata as { style_choice: { setId: string } }).style_choice.setId).toBe(SERIOUS)
  })

  it('refuses a second switch while the first is still being painted', async () => {
    const { client, tables } = pieceWorld()
    await switchPieceStyle(client, { workspaceId: WS, contentOutputId: PIECE, setId: SPORTS })
    const before = tables.content_render_variants.length
    await expect(switchPieceStyle(client, { workspaceId: WS, contentOutputId: PIECE, setId: RED }))
      .rejects.toMatchObject({ status: 409, message: expect.stringMatching(/still being painted/) })
    expect(tables.content_render_variants).toHaveLength(before)
  })

  it('ENG-1561: refuses a switch to the set already on screen, picked by name or by Auto', async () => {
    const { client, tables } = pieceWorld()
    await expect(switchPieceStyle(client, { workspaceId: WS, contentOutputId: PIECE, setId: SERIOUS }))
      .rejects.toMatchObject({ status: 400, message: expect.stringMatching(/already uses Night Edition/) })
    expect(tables.content_render_variants).toHaveLength(1)
  })

  it('ENG-1561: refuses a switch while the first paint is still running', async () => {
    const { client, tables } = pieceWorld()
    tables.content_render_variants[0].status = 'rendering'
    await expect(switchPieceStyle(client, { workspaceId: WS, contentOutputId: PIECE, setId: SPORTS }))
      .rejects.toMatchObject({ status: 409, message: expect.stringMatching(/still being painted/) })
    expect(tables.content_render_variants).toHaveLength(1)
  })

  it('ENG-1561: a switch whose paint died (no write for 15 minutes) is failed and blocks nothing', async () => {
    const { client, tables } = pieceWorld()
    const first = await switchPieceStyle(client, { workspaceId: WS, contentOutputId: PIECE, setId: SPORTS })
    const dead = tables.content_render_variants.find((row) => row.id === first.variantId)!
    dead.status = 'rendering'
    dead.updated_at = new Date(Date.now() - 16 * 60_000).toISOString()
    await expect(switchPieceStyle(client, { workspaceId: WS, contentOutputId: PIECE, setId: RED })).resolves.toBeTruthy()
    expect(dead.status).toBe('failed')
  })

  it('a failed switch does not spend a free switch', async () => {
    const { client, tables } = pieceWorld()
    for (let n = 0; n < STYLE_SWITCH_FREE_CAP; n += 1) {
      const switched = await switchPieceStyle(client, { workspaceId: WS, contentOutputId: PIECE, setId: SPORTS })
      const row = tables.content_render_variants.find((item) => item.id === switched.variantId)!
      row.status = 'failed'
    }
    await expect(switchPieceStyle(client, { workspaceId: WS, contentOutputId: PIECE, setId: RED })).resolves.toBeTruthy()
    // Only the switch now painting counts; the three failed ones do not.
    await expect(loadStyleChoiceScreen(client, WS, PIECE)).resolves.toMatchObject({ switchesUsed: 1 })
  })

  it('only an image carousel on the painted path can switch', async () => {
    const reel = pieceWorld()
    reel.tables.content_outputs[0].content = { kind: 'clip_reel' }
    await expect(switchPieceStyle(reel.client, { workspaceId: WS, contentOutputId: PIECE, setId: SPORTS }))
      .rejects.toMatchObject({ status: 400 })

    const text = pieceWorld()
    text.tables.content_outputs[0].carousel_copy = null
    await expect(switchPieceStyle(text.client, { workspaceId: WS, contentOutputId: PIECE, setId: SPORTS }))
      .rejects.toMatchObject({ status: 400 })

    const graphic = pieceWorld()
    graphic.tables.runs[0].format_specs = { spec_name: 'Graphic' }
    await expect(switchPieceStyle(graphic.client, { workspaceId: WS, contentOutputId: PIECE, setId: SPORTS }))
      .rejects.toMatchObject({ status: 400 })

    const layered = pieceWorld()
    layered.tables.content_render_variants[0].method = 'html_css'
    await expect(switchPieceStyle(layered.client, { workspaceId: WS, contentOutputId: PIECE, setId: SPORTS }))
      .rejects.toMatchObject({ status: 400, message: expect.stringMatching(/photo layout/) })
    expect(layered.tables.content_render_variants).toHaveLength(1)
  })

  it('stops free style switches at the cap and does not open another version', async () => {
    const { client, tables } = pieceWorld()
    for (let n = 0; n < STYLE_SWITCH_FREE_CAP; n += 1) {
      const switched = await switchPieceStyle(client, { workspaceId: WS, contentOutputId: PIECE, setId: n % 2 === 0 ? SPORTS : RED })
      // Painted, so the next switch is not refused as "still being painted".
      tables.content_render_variants.find((row) => row.id === switched.variantId)!.status = 'pass'
    }
    const before = tables.content_render_variants.length
    await expect(switchPieceStyle(client, { workspaceId: WS, contentOutputId: PIECE, setId: SPORTS })).rejects.toThrow(/switched style/)
    expect(tables.content_render_variants).toHaveLength(before)
    expect(tables.content_render_variants.filter((row) => {
      const meta = row.render_metadata as { styleSwitch?: boolean } | undefined
      return meta?.styleSwitch === true
    })).toHaveLength(STYLE_SWITCH_FREE_CAP)
  })

  it('Auto\'s tie-break is given the story title, not an empty one', async () => {
    const { client, tables } = pieceWorld()
    tables.runs[0].metadata = {
      style_choice: {
        setId: SERIOUS,
        name: 'Night Edition',
        reason: 'Matched Sports.',
        source: 'match',
        storyTags: ['Sports'],
        matchedTags: ['Sports'],
      },
    }
    const breakTie = vi.fn(async () => RED)
    await switchPieceStyle(client, { workspaceId: WS, contentOutputId: PIECE, setId: 'auto', breakTie })
    expect(breakTie).toHaveBeenCalledWith(
      { title: 'Late winner', summary: 'A football match' },
      expect.any(Array),
      WS,
    )
  })

  it('stillThere fails when the previous version is gone, not from the pre-insert snapshot', async () => {
    const { client, tables } = pieceWorld()
    tables.content_render_variants = []
    await expect(switchPieceStyle(client, { workspaceId: WS, contentOutputId: PIECE, setId: SPORTS })).resolves.toMatchObject({
      previousVariantId: null,
      keptPrevious: true,
    })

    const gone = pieceWorld()
    gone.tables.content_render_variants[0].id = 'variant-original'
    const originalRpc = gone.client.rpc.bind(gone.client)
    gone.client.rpc = (async (name: string, args: Record<string, unknown>) => {
      if (name === 'insert_style_switch_variant') {
        return { data: null, error: { message: 'the previous version was removed' } }
      }
      return originalRpc(name, args)
    }) as unknown as typeof gone.client.rpc
    await expect(switchPieceStyle(gone.client, { workspaceId: WS, contentOutputId: PIECE, setId: SPORTS })).rejects.toThrow(/previous version was removed/)
  })

  it('a metadata merge keeps style_choice when something else is written', async () => {
    const { client, tables } = pieceWorld()
    await mergeRunMetadata(client, {
      runId: RUN,
      workspaceId: WS,
      patch: { writer_diagnostics: { finish: 'stop' } },
    })
    expect(tables.runs[0].metadata).toMatchObject({
      style_choice: { setId: SERIOUS },
      writer_diagnostics: { finish: 'stop' },
    })
  })

  it('before 20261025_02 reaches a database, a merge falls back to the old whole-object write', async () => {
    const { client, tables } = pieceWorld()
    const missing = Object.assign(Object.create(Object.getPrototypeOf(client)), client) as SupabaseClient
    missing.rpc = (async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.merge_run_metadata' } })) as unknown as typeof client.rpc
    await expect(mergeRunMetadata(missing, { runId: RUN, workspaceId: WS, patch: { writer_diagnostics: { finish: 'stop' } } }))
      .resolves.toEqual({ error: null })
    expect(tables.runs[0].metadata).toMatchObject({ style_choice: { setId: SERIOUS }, writer_diagnostics: { finish: 'stop' } })

    const broken = Object.assign(Object.create(Object.getPrototypeOf(client)), client) as SupabaseClient
    broken.rpc = (async () => ({ data: null, error: { code: '42501', message: 'permission denied' } })) as unknown as typeof client.rpc
    await expect(mergeRunMetadata(broken, { runId: RUN, workspaceId: WS, patch: { x: 1 } }))
      .resolves.toEqual({ error: { message: 'permission denied' } })
  })

  it('tells the agent, from the stored choice, that a named set was not found', () => {
    const metadata = { style_choice: { setId: SERIOUS, name: 'Night Edition', reason: 'No set called "Blue Wave"; used the default, Night Edition.', source: 'default' } }
    expect(styleSetNoticeFields('Blue Wave', metadata, true)).toEqual({
      styleSetNotice: 'No set called "Blue Wave"; used the default, Night Edition.',
    })
    expect(styleSetNoticeFields('night edition', metadata, true)).toEqual({})
    expect(styleSetNoticeFields(undefined, metadata, true)).toEqual({})
    // Not a carousel: no set was looked for, so nothing was missed.
    expect(styleSetNoticeFields('Blue Wave', metadata, false)).toEqual({})
  })

  it('is not silent when the brand has no set to fall back on', () => {
    expect(styleSetNoticeFields('Blue Wave', {}, true)).toEqual({
      styleSetNotice: 'No style set called "Blue Wave" on this brand, so the piece used the brand\'s usual look.',
    })
    expect(missedRequestedStyleSet('Blue Wave', null, 'carousel')).toMatch(/No style set called "Blue Wave"/)
    expect(missedRequestedStyleSet('Blue Wave', null, 'text')).toBeNull()
  })

  it('refuses to queue a switch to a set with no usable pictures (it could only fail)', async () => {
    const { client, tables } = pieceWorld()
    // Away from Night Edition first: switching to the set already on screen is refused on its own.
    ;(tables.runs[0].metadata as { style_choice: { setId: string } }).style_choice.setId = SPORTS
    await expect(switchPieceStyle(client, { workspaceId: WS, contentOutputId: PIECE, setId: SERIOUS }))
      .rejects.toMatchObject({ status: 400, message: expect.stringMatching(/no pictures that can be used/) })
    expect(tables.content_render_variants).toHaveLength(1)
  })

  it('a switch whose set cannot be applied fails instead of painting the kit under its name', async () => {
    const { client } = pieceWorld()
    const identity = { visualIdentity: {} } as unknown as BrandIdentity
    // Night Edition is on the brand but has no reference set rows, so nothing can be applied.
    const choice = { style_choice: { setId: SERIOUS, name: 'Night Edition', source: 'switch', reason: 'Switched.' } }
    await expect(identityForPieceStyle(client, WS, choice, identity)).resolves.toBe(identity)
    await expect(identityForPieceStyle(client, WS, choice, identity, { strict: true })).rejects.toThrow(/style switch/)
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

  it('ENG-1708: a morning reel never takes a video carousel look, even one tagged for the story', async () => {
    const { client } = memory({
      brand_style_sets: [
        view({ ...sports, medium: 'video', kind: 'video_carousel', tags: ['Sports'], name: 'Match carousel' }),
        view({ ...serious, medium: 'video' }),
      ],
    })
    await expect(morningStyleSetId(client, WS, 'A football match report')).resolves.toBeNull()
  })

  it('tells the agent the set names and tags, and the default of each kind', () => {
    const block = styleSetsPromptSection([
      { ...summary(red), isDefault: false },
      { ...summary(serious), isDefault: true },
      { ...summary(sports), medium: 'video', kind: 'reel', name: 'Match reel', isDefault: true },
      { ...summary(sports), medium: 'video', kind: 'video_carousel', name: 'Cream editorial', isDefault: true },
    ])
    expect(block).toContain('use the Red Signal style')
    expect(block).toContain('Red Signal')
    expect(block).toContain('Sports, Breaking')
    expect(block).toContain('Night Edition (default for image carousels)')
    expect(block).toContain('Match reel (default for reels)')
    expect(block).toContain('Cream editorial (default for video carousels)')
  })
})

describe('ENG-1893 a look copied from an example in chat (a one-off set)', () => {
  const COPIED = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  const OTHER_COPIED = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  const COPIED_SLIDE = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
  const copiedChoice = { setId: COPIED, name: '@creator · example from chat', medium: 'carousel', source: 'chat_reference', reason: CHAT_REFERENCE_REASON, matchedTags: [], storyTags: [] }

  /** The view leaves one-off sets out (migration 20261104_01); the table still holds them. */
  function copiedWorld() {
    const world = pieceWorld()
    world.tables.brand_kit_reference_sets.push(
      { id: COPIED, client_workspace_id: WS, name: '@creator · example from chat', origin: 'chat_reference', source_post_url: 'https://www.instagram.com/p/EX1/', ingest_run_id: null, created_at: '2026-11-04', updated_at: '2026-11-04' },
      { id: OTHER_COPIED, client_workspace_id: WS, name: '@someone · example from chat', origin: 'chat_reference', source_post_url: 'https://www.instagram.com/p/EX2/', ingest_run_id: null, created_at: '2026-11-04', updated_at: '2026-11-04' },
      { id: FOREIGN, client_workspace_id: 'another-workspace', name: 'Theirs', origin: 'chat_reference', source_post_url: null, ingest_run_id: null, created_at: '2026-11-04', updated_at: '2026-11-04' },
    )
    world.tables.brand_kit_reference_set_items.push(
      { set_id: COPIED, asset_id: COPIED_SLIDE, position: 0, role: null, enabled: true, restored_from_grader: false },
      { set_id: OTHER_COPIED, asset_id: COPIED_SLIDE, position: 0, role: null, enabled: true, restored_from_grader: false },
      { set_id: FOREIGN, asset_id: COPIED_SLIDE, position: 0, role: null, enabled: true, restored_from_grader: false },
    )
    world.tables.brand_kit_assets.push({ id: COPIED_SLIDE, client_workspace_id: WS, kind: 'image', is_usable: null })
    const run = world.tables.runs[0] as { metadata: Record<string, unknown> }
    run.metadata = { style_choice: copiedChoice }
    return world
  }

  it('the piece painted in its own copied look still finds it; the look is no set the brand lists', async () => {
    const { client } = copiedWorld()
    const identity = { visualIdentity: { palette: [], typography: '', composition: '', mood: '', subjects: [], photography_style: '' } } as unknown as BrandIdentity
    const painted = await identityForPieceStyle(client, WS, { style_choice: copiedChoice }, identity, { strict: true })
    expect(painted.visualIdentity?.style_reference_set_id).toBe(COPIED)
    expect(painted.visualIdentity?.style_reference_asset_ids).toEqual([COPIED_SLIDE])

    // Never matched or offered for a new piece: only the view's sets are.
    const chosen = await resolveStyleChoiceForRun(client, { workspaceId: WS, modality: 'carousel', article: { title: 'Late winner', topicTags: ['Sports'] }, breakTie: async () => SPORTS })
    expect([SPORTS, RED]).toContain(chosen?.setId)
  })

  it('the style screen says the look follows the example, and lists no copied look', async () => {
    const { client } = copiedWorld()
    const screen = await loadStyleChoiceScreen(client, WS, PIECE)
    expect(screen.choice).toMatchObject({ setId: COPIED, source: 'chat_reference', reason: CHAT_REFERENCE_REASON })
    const listed = screen.sets.map((set) => set.id)
    expect(listed).not.toContain(COPIED)
    expect(listed).not.toContain(OTHER_COPIED)
    expect(listed).toEqual(expect.arrayContaining(['auto', SPORTS, SERIOUS, RED]))
  })

  it('"Save this look" keeps the piece\'s copied look: it becomes a brand set, and the block stops offering it', async () => {
    const { client, tables } = copiedWorld()
    expect((await loadStyleChoiceScreen(client, WS, PIECE)).choice).toMatchObject({ setId: COPIED, canKeep: true, reason: CHAT_REFERENCE_REASON })

    await keepPieceLook(client, WS, PIECE)
    const row = (id: string) => tables.brand_kit_reference_sets.find((set) => set.id === id) as { origin: string }
    expect(row(COPIED).origin).toBe('instagram_post')
    // Only the set this piece's choice names: another copied look stays hidden.
    expect(row(OTHER_COPIED).origin).toBe('chat_reference')

    // The view lists it now (migration 20261104_01 only hides chat_reference sets).
    tables.brand_style_sets.push({ ...view({ id: COPIED, name: '@creator · example from chat', medium: 'carousel', kind: 'image_carousel', format: null, tags: [], isDefault: false, createdAt: '2026-11-04', status: null }), origin: 'instagram_post' })
    const kept = await loadStyleChoiceScreen(client, WS, PIECE)
    expect(kept.choice).toMatchObject({ setId: COPIED, source: 'chat_reference', canKeep: false, reason: KEPT_CHAT_REFERENCE_REASON })
    expect(kept.sets.map((set) => set.id)).toContain(COPIED)

    // Saving again is a no-op, not an error.
    await expect(keepPieceLook(client, WS, PIECE)).resolves.toMatchObject({ choice: { setId: COPIED } })
    expect(row(COPIED).origin).toBe('instagram_post')
  })

  it('"Save this look" refuses a piece that copied nothing, and keeps nothing', async () => {
    const { client, tables } = pieceWorld()
    expect((await loadStyleChoiceScreen(client, WS, PIECE)).choice?.canKeep).toBe(false)
    await expect(keepPieceLook(client, WS, PIECE)).rejects.toMatchObject({ status: 409 })
    expect(tables.brand_kit_reference_sets.every((set) => (set as { origin: string }).origin === 'generated')).toBe(true)
  })

  it('switching to one of the brand\'s sets leaves the copied look; a copied look is never a set to switch to', async () => {
    const { client } = copiedWorld()
    const switched = await switchPieceStyle(client, { workspaceId: WS, contentOutputId: PIECE, setId: SPORTS })
    expect(switched.choice).toMatchObject({ setId: SPORTS, source: 'switch', reason: 'Switched from @creator · example from chat to Sports desk.' })

    const again = copiedWorld()
    await expect(switchPieceStyle(again.client, { workspaceId: WS, contentOutputId: PIECE, setId: OTHER_COPIED })).rejects.toMatchObject({ status: 404 })
  })

  it('a stored choice naming another workspace\'s copied look is not applied', async () => {
    const { client } = copiedWorld()
    const identity = { visualIdentity: { palette: [] } } as unknown as BrandIdentity
    const kept = await identityForPieceStyle(client, WS, { style_choice: { ...copiedChoice, setId: FOREIGN } }, identity)
    expect(kept).toBe(identity)
  })

  it('the example set the model names is checked against THIS workspace before a piece is made', async () => {
    const { client } = copiedWorld()
    await expect(styleChoiceForExampleSet(client, WS, COPIED)).resolves.toEqual({
      setId: COPIED, name: '@creator · example from chat', medium: 'carousel', source: 'chat_reference', reason: CHAT_REFERENCE_REASON, matchedTags: [], storyTags: [],
    })
    await expect(checkExampleStyleSet(client, WS, COPIED, 'carousel')).resolves.toEqual({ ok: true, setId: COPIED })

    const foreign = await checkExampleStyleSet(client, WS, FOREIGN, 'carousel')
    expect(foreign).toMatchObject({ ok: false, error: expect.stringMatching(/not one of this client's style sets[\s\S]*read_image_url/) })
    expect(await checkExampleStyleSet(client, WS, 'not-a-uuid', 'carousel')).toMatchObject({ ok: false })
    expect(await checkExampleStyleSet(client, WS, COPIED, 'text')).toMatchObject({ ok: false, error: expect.stringMatching(/only for a carousel/) })
  })

  it('ENG-1893 (staging, 4 Nov) — the cover file id passed by mistake: the look saved from the operator\'s own link is used', async () => {
    const { client } = copiedWorld()
    const coverFileId = 'e320d929-c508-40bf-bcf4-456649223ab5'
    turn.message = 'Break this video down into a graphic carousel in the style of this one: https://www.instagram.com/p/EX1/?img_index=1'
    await expect(checkExampleStyleSet(client, WS, coverFileId, 'carousel', { agentTaskId: 'task-1' })).resolves.toEqual({ ok: true, setId: COPIED })
    // Without the task there is nothing server-side to go by: refused as before.
    expect(await checkExampleStyleSet(client, WS, coverFileId, 'carousel')).toMatchObject({ ok: false })
    // A message with no Instagram link, or one whose post has no set here, is refused too.
    turn.message = 'make a carousel about this'
    expect(await checkExampleStyleSet(client, WS, coverFileId, 'carousel', { agentTaskId: 'task-1' })).toMatchObject({ ok: false })
    turn.message = 'in the style of https://www.instagram.com/p/NOSET/'
    expect(await checkExampleStyleSet(client, WS, coverFileId, 'carousel', { agentTaskId: 'task-1' })).toMatchObject({ ok: false })
    // Two of their links with sets: ambiguous, so refused rather than guessed.
    turn.message = 'mix https://www.instagram.com/p/EX1/ and https://www.instagram.com/p/EX2/'
    expect(await checkExampleStyleSet(client, WS, coverFileId, 'carousel', { agentTaskId: 'task-1' })).toMatchObject({ ok: false })
  })

  it('a new carousel run made from the example takes it as its choice (chat_reference), and is not reference-led', async () => {
    const { client } = copiedWorld()
    const article = { title: 'Late winner', topicTags: ['Sports'] }
    const made = await styleChoiceForNewRun(client, { workspaceId: WS, modality: 'carousel', article, requestedName: 'Red Signal', exampleStyleSetId: COPIED })
    expect(made).toEqual({ choice: expect.objectContaining({ setId: COPIED, source: 'chat_reference', reason: CHAT_REFERENCE_REASON, medium: 'carousel' }), fromExample: true, notice: null })
    expect(isChatReferenceChoice({ style_choice: made.choice })).toBe(true)

    // Another workspace's set, or a piece that is not a carousel: the usual choice, nothing copied.
    const foreign = await styleChoiceForNewRun(client, { workspaceId: WS, modality: 'carousel', article, exampleStyleSetId: FOREIGN, breakTie: async () => SPORTS })
    expect(foreign.fromExample).toBe(false)
    expect(foreign.choice?.source).not.toBe('chat_reference')
    const text = await styleChoiceForNewRun(client, { workspaceId: WS, modality: 'text', article, exampleStyleSetId: COPIED })
    expect(text).toEqual({ choice: null, fromExample: false, notice: null })
    expect(isChatReferenceChoice({ style_choice: { setId: SPORTS, source: 'match' } })).toBe(false)
  })

  it('an example set with no slide that can be used is refused', async () => {
    const { client, tables } = copiedWorld()
    for (const row of tables.brand_kit_reference_set_items) if (row.set_id === COPIED) row.enabled = false
    expect(await styleChoiceForExampleSet(client, WS, COPIED)).toBeNull()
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
