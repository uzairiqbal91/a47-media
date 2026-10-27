// @vitest-environment node
/**
 * ENG-1548 — a reel style round: start (links, clips, the one-round lock), read, plan five checked
 * looks, render each charged like a picture set, save one as a video style.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const { findRunningStyleGeneration, releaseStaleRound, quoteStyleRound, beginStyleSetCharge, finishStyleSetCharge, readReel, kitFromPages, saveLearnedVideoKit, confirmVideoKit, setVideoKitDefault, reportOpsAlert } = vi.hoisted(() => ({
  findRunningStyleGeneration: vi.fn(),
  releaseStaleRound: vi.fn(),
  quoteStyleRound: vi.fn(),
  beginStyleSetCharge: vi.fn(),
  finishStyleSetCharge: vi.fn(),
  readReel: vi.fn(),
  kitFromPages: vi.fn(),
  saveLearnedVideoKit: vi.fn(),
  confirmVideoKit: vi.fn(),
  setVideoKitDefault: vi.fn(),
  reportOpsAlert: vi.fn(),
}))

vi.mock('@/lib/brand/style-generation-store', async (orig) => ({ ...(await orig<object>()), findRunningStyleGeneration }))
vi.mock('@/lib/brand/style-generation-run', async (orig) => ({ ...(await orig<object>()), releaseStaleRound }))
vi.mock('@/lib/brand/style-generation-access', () => ({ staffStillAuthorised: vi.fn(async () => true) }))
vi.mock('@/lib/usage/style-set-billing', async (orig) => ({ ...(await orig<object>()), quoteStyleRound, beginStyleSetCharge, finishStyleSetCharge }))
vi.mock('@/lib/clip-reel/video-kit-learn-links', async (orig) => ({ ...(await orig<object>()), readReel }))
vi.mock('@/lib/clip-reel/video-kit-learn', async (orig) => ({ ...(await orig<object>()), kitFromPages }))
vi.mock('@/lib/clip-reel/video-kit-store', async (orig) => ({ ...(await orig<object>()), saveLearnedVideoKit, confirmVideoKit, setVideoKitDefault }))
vi.mock('@/lib/clip-reel/reel-brand', () => ({
  loadReelBranding: vi.fn(async () => ({ colors: { accentHex: '#d7141a', groundHex: '#ffffff', inkHex: '#111111' }, fontSource: 'template_default', logo: null, logoSource: 'none' })),
}))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert }))
vi.mock('@/lib/ai/openrouter-cost-ledger', () => ({ recordOpenRouterCost: vi.fn(async () => ({ recorded: true })) }))

import {
  adoptReelLook,
  finishReelRound,
  lookShareUsd,
  openReelRound,
  pickSampleClips,
  planReelLooks,
  presentReelRound,
  readReelExamples,
  readReelPlan,
  renderReelLook,
  sampleClip,
  sampleSubtitleWords,
  stopReelRound,
} from '@/lib/brand/reel-style-round'
import { checkReelLook, defaultRecipe } from '@/lib/brand/reel-style-looks'
import { reelRenderStateSchema, reelRoundInputsSchema } from '@/lib/brand/reel-style-round-contract'
import { videoKitSchema } from '@/lib/clip-reel/video-kit'
import { videoPreset } from '@/lib/clip-reel/video-kit-presets'

const WS = '11111111-1111-4111-8111-111111111111'
const USER = '22222222-2222-4222-8222-222222222222'
const KIT = '33333333-3333-4333-8333-333333333333'
const LINKS = ['https://www.instagram.com/reel/DetPO60tHRc/', 'https://www.tiktok.com/@someone/video/7430000000000000001', 'https://x.com/someone/status/1849000000000000001']

type Row = Record<string, unknown>

/** An in-memory PostgREST look-alike: the chains this module uses, nothing more. */
function fakeDb(tables: Record<string, Row[]>) {
  let next = 1
  const id = () => `00000000-0000-4000-8000-${String(next++).padStart(12, '0')}`
  const uploads: string[] = []
  const query = (table: string) => {
    const rows = (tables[table] ??= [])
    const filters: Array<(row: Row) => boolean> = []
    let op: { kind: 'select' } | { kind: 'update'; patch: Row } | { kind: 'insert'; values: Row[] } | { kind: 'delete' } = { kind: 'select' }
    let limit = Infinity
    let order: { col: string; asc: boolean } | null = null
    const get = (row: Row, col: string) => col.split('->>').reduce<unknown>((v, k) => (v as Row | null)?.[k], row)
    const run = () => {
      if (op.kind === 'insert') {
        const made: Row[] = []
        for (const value of op.values) {
          const dup = table === 'brand_style_variations' && rows.some((r) => r.generation_id === value.generation_id && r.letter === value.letter && r.version === value.version)
          const running = table === 'brand_style_generations' && value.status === 'running' && rows.some((r) => r.client_workspace_id === value.client_workspace_id && r.status === 'running')
          if (dup || running) return { data: null, error: { code: '23505', message: 'duplicate' } }
          const row = { id: id(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(), charge_status: null, adopted_reel_style_id: null, ...value }
          rows.push(row)
          made.push(row)
        }
        return { data: made, error: null }
      }
      let hit = rows.filter((row) => filters.every((f) => f(row)))
      if (order) { const o = order; hit = [...hit].sort((a, b) => String(get(a, o.col)).localeCompare(String(get(b, o.col))) * (o.asc ? 1 : -1)) }
      hit = hit.slice(0, limit)
      if (op.kind === 'update') { for (const row of hit) Object.assign(row, op.patch) }
      if (op.kind === 'delete') { for (const row of hit) rows.splice(rows.indexOf(row), 1) }
      return { data: hit, error: null }
    }
    const q: Record<string, unknown> = {
      select: () => q,
      insert: (values: Row | Row[]) => { op = { kind: 'insert', values: Array.isArray(values) ? values : [values] }; return q },
      update: (patch: Row) => { op = { kind: 'update', patch }; return q },
      delete: () => { op = { kind: 'delete' }; return q },
      eq: (col: string, v: unknown) => { filters.push((r) => get(r, col) === v); return q },
      neq: (col: string, v: unknown) => { filters.push((r) => get(r, col) !== v); return q },
      in: (col: string, vs: unknown[]) => { filters.push((r) => vs.includes(get(r, col))); return q },
      is: (col: string, v: unknown) => { filters.push((r) => (get(r, col) ?? null) === v); return q },
      not: (col: string, _op: string, v: unknown) => { filters.push((r) => (get(r, col) ?? null) !== v); return q },
      gte: (col: string, v: string) => { filters.push((r) => String(get(r, col)) >= v); return q },
      order: (col: string, opts?: { ascending?: boolean }) => { order = { col, asc: opts?.ascending !== false }; return q },
      limit: (n: number) => { limit = n; return q },
      maybeSingle: async () => { const r = run(); return { data: (r.data as Row[] | null)?.[0] ?? null, error: r.error } },
      single: async () => { const r = run(); return { data: (r.data as Row[] | null)?.[0] ?? null, error: r.error ?? ((r.data as Row[]).length ? null : { message: 'none' }) } },
      then: (resolve: (v: unknown) => void) => resolve(run()),
    }
    return q
  }
  const storage = {
    from: () => ({
      upload: async (path: string) => { uploads.push(path); return { error: null } },
      createSignedUrls: async (paths: string[]) => ({ data: paths.map((path) => ({ path, signedUrl: `https://signed/${path}` })) }),
    }),
  }
  return { client: { from: query, storage } as unknown as SupabaseClient, tables, uploads }
}

function clipRow(over: Row): Row {
  return { id: 'c-tall', client_workspace_id: WS, headline: 'Christmas Wonderland returns to Al Quoz', source_storage_path: 'k/tall.mp4', source_storage_provider: 'supabase', source_width: 720, source_height: 1280, source_seconds: 8.7, window_start: 0, window_end: 8.7, created_at: '2026-10-26T00:00:00Z', ...over }
}

function world(clips: Row[] = [clipRow({})]) {
  return fakeDb({ client_workspaces: [{ id: WS, brand_kit_id: KIT, name: 'Torchlight 10' }], editorial_video_candidates: clips, brand_style_generations: [], brand_style_variations: [] })
}

const QUOTE = { usageCents: 265, minutes: 3, roundsLeftThisWeek: 3, resetsAt: '2026-11-02T00:00:00Z', blocked: null, billing: { paidBy: 'client', billingPublisherId: 'p1', a47Reason: null } }

beforeEach(() => {
  vi.clearAllMocks()
  findRunningStyleGeneration.mockResolvedValue(null)
  releaseStaleRound.mockResolvedValue(false)
  quoteStyleRound.mockResolvedValue(QUOTE)
  reportOpsAlert.mockResolvedValue(undefined)
})

async function started(db = world()) {
  const opened = await openReelRound(db.client, { workspaceId: WS, actorUserId: USER, body: { kind: 'reel', links: LINKS } })
  return { db, job: { generationId: opened.id, workspaceId: WS, actorUserId: USER }, opened }
}

function round(db: ReturnType<typeof world>) {
  return db.tables.brand_style_generations[0]
}

describe('starting a reel round', () => {
  it('opens a reel round on the brand\'s newest tall clip; a tall clip\'s middle band stands in for wide footage', async () => {
    const { db, opened } = await started()
    const row = round(db)
    expect(row).toMatchObject({ kind: 'reel', status: 'running', paid_by: 'client', created_by: USER })
    const inputs = reelRoundInputsSchema.parse(row.inputs)
    expect(inputs.stage).toBe('reading')
    expect(inputs.links).toEqual(LINKS)
    expect(inputs.samples.tall).toMatchObject({ candidateId: 'c-tall', startSeconds: 0, endSeconds: 8 })
    expect(inputs.samples.wide.band?.height).toBeCloseTo((720 * 9) / 16 / 1280, 3)
    expect(inputs.samples.headline).toBe('Christmas Wonderland returns to Al Quoz')
    expect(opened.quote).toEqual({ usageCents: 265, minutes: 5, roundsLeftThisWeek: 2 })
  })

  it('takes a wide kept clip for the wide sample when the brand has one', async () => {
    const samples = await pickSampleClips(world([clipRow({}), clipRow({ id: 'c-wide', source_width: 1920, source_height: 1080, source_storage_path: 'k/wide.mp4' })]).client, WS)
    expect(samples?.wide).toMatchObject({ candidateId: 'c-wide', endSeconds: 6 })
    expect(samples?.wide.band).toBeUndefined()
  })

  it('refuses before any round exists: a YouTube link, one link twice, no kept clip, the weekly cap', async () => {
    await expect(openReelRound(world().client, { workspaceId: WS, actorUserId: USER, body: { kind: 'reel', links: [LINKS[0], 'https://youtu.be/abc'] } })).rejects.toMatchObject({ status: 400 })
    await expect(openReelRound(world().client, { workspaceId: WS, actorUserId: USER, body: { kind: 'reel', links: [LINKS[0], LINKS[0]] } })).rejects.toMatchObject({ status: 400 })
    const none = world([])
    await expect(openReelRound(none.client, { workspaceId: WS, actorUserId: USER, body: { kind: 'reel', links: LINKS } })).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/no kept clip/) })
    quoteStyleRound.mockResolvedValueOnce({ ...QUOTE, blocked: { message: 'three this week', resetsAt: QUOTE.resetsAt } })
    const capped = world()
    await expect(openReelRound(capped.client, { workspaceId: WS, actorUserId: USER, body: { kind: 'reel', links: LINKS } })).rejects.toMatchObject({ status: 429 })
    expect(none.tables.brand_style_generations).toHaveLength(0)
    expect(capped.tables.brand_style_generations).toHaveLength(0)
  })

  it('a running picture round blocks a reel round (one round per brand, either kind)', async () => {
    findRunningStyleGeneration.mockResolvedValue({ id: 'picture-round' })
    await expect(openReelRound(world().client, { workspaceId: WS, actorUserId: USER, body: { kind: 'reel', links: LINKS } })).rejects.toMatchObject({ status: 409, detail: { roundId: 'picture-round' } })
  })

  it('a second reel round loses to the first', async () => {
    const { db } = await started()
    const second = openReelRound(db.client, { workspaceId: WS, actorUserId: USER, body: { kind: 'reel', links: LINKS } })
    await expect(second).rejects.toMatchObject({ status: 409 })
  })
})

const analysed = (ground: string) => ({ analysed: { inside: [{ status: 'analysed' }], grounds: [ground] } })

describe('reading the examples', () => {
  it('learns look A from the readable examples and keeps the read\'s cost, Apify included', async () => {
    const { db, job } = await started()
    readReel.mockImplementation(async (url: string, sink: { onCost: (usd: number) => void }, _deps: unknown, onCompletion: (c: { costUsd: number }) => Promise<void>) => {
      sink.onCost(0.004)
      await onCompletion({ costUsd: 0.01 })
      return url.includes('x.com') ? { error: 'could not be downloaded (private or removed)' } : analysed('#101010')
    })
    kitFromPages.mockReturnValue({ ok: true, kit: videoPreset('evolving_reel'), base: 'evolving_reel', notes: ['Learned from 2 pages.'] })
    expect(await readReelExamples(db.client, job)).toEqual({ continue: true })
    const inputs = reelRoundInputsSchema.parse(round(db).inputs)
    expect(inputs.stage).toBe('planning')
    expect(inputs.readCostUsd).toBeCloseTo(0.042, 5)
    expect(inputs.examples[2].error).toMatch(/could not be downloaded/)
    expect(videoKitSchema.safeParse(inputs.learned).success).toBe(true)
  })

  it('fails the round, free, with fewer than two readable examples', async () => {
    const { db, job } = await started()
    readReel.mockImplementation(async (url: string) => (url.includes('instagram') ? analysed('#ffffff') : { error: 'could not be read' }))
    expect(await readReelExamples(db.client, job)).toEqual({ continue: false })
    expect(round(db)).toMatchObject({ status: 'failed' })
    expect(reelRoundInputsSchema.parse(round(db).inputs).error).toMatch(/Only 1 of 3 .* Nothing was charged/)
    expect(db.tables.brand_style_variations).toHaveLength(0)
  })
})

async function planned(reply: unknown = null) {
  const s = await started()
  const inputs = reelRoundInputsSchema.parse(round(s.db).inputs)
  round(s.db).inputs = { ...inputs, stage: 'planning', learned: videoPreset('evolving_reel'), readCostUsd: 0.05 }
  const call = vi.fn(async () => ({ content: JSON.stringify(reply ?? {}), costUsd: 0.02, finishReason: 'stop', model: 'm', usage: null, requestId: 'r1' }))
  await planReelLooks(s.db.client, s.job, call as never)
  return { ...s, call }
}

describe('planning five looks', () => {
  it('queues A–E as checked reel kits with wide pages; a letter the planner got wrong takes its fallback', async () => {
    const recipe = { ...defaultRecipe('C', 'framed'), layout: 'full' }
    const { db } = await planned({ A: { name: 'Your examples', description: 'Dark, framed.' }, B: { name: 'Close', description: 'Near A.', recipe }, C: { name: 'Broken', recipe: { layout: 'diagonal' } } })
    const looks = db.tables.brand_style_variations
    expect(looks.map((l) => l.letter)).toEqual(['A', 'B', 'C', 'D', 'E'])
    for (const look of looks) {
      const kit = videoKitSchema.parse((look.spec as { kit: unknown }).kit)
      expect(kit.pages.reel_wide).toBeDefined()
      const state = reelRenderStateSchema.parse(look.paint_state)
      expect(state.status).toBe('queued')
      expect(state.tall.path).toMatch(new RegExp(`^style-sets/${WS}/.+/${look.letter}/v1/tall\\.mp4$`))
      if (look.letter !== 'A') expect(checkReelLook(kit).notes).toEqual([])
    }
    expect((looks[1].spec as { name: string }).name).toBe('Close')
    expect((looks[2].spec as { name: string }).name).toBe('Halfway to your brand')
    const inputs = reelRoundInputsSchema.parse(round(db).inputs)
    expect(inputs).toMatchObject({ stage: 'rendering', planCostUsd: 0.02, planCostComplete: true })
  })

  it('is safe to run again', async () => {
    const { db, job, call } = await planned()
    await planReelLooks(db.client, job, call as never)
    expect(db.tables.brand_style_variations).toHaveLength(5)
    expect(call).toHaveBeenCalledTimes(1)
    // A retry that died after queueing the looks moves on without buying the plan again.
    const inputs = reelRoundInputsSchema.parse(round(db).inputs)
    round(db).inputs = { ...inputs, stage: 'planning' }
    await planReelLooks(db.client, job, call as never)
    expect(call).toHaveBeenCalledTimes(1)
    expect(reelRoundInputsSchema.parse(round(db).inputs)).toMatchObject({ stage: 'rendering', planCostUsd: 0.02 })
    expect((db.tables.brand_style_variations[0].preview_paths as Array<{ label: string }>)[0].label).toBe('cover')
  })

  it('reads a reply that is not JSON as no plan: every letter takes its fallback', () => {
    const plan = readReelPlan('nope', 'full')
    expect(plan.B.recipe).toEqual(defaultRecipe('B', 'full'))
    expect(plan.A.recipe).toBeNull()
  })
})

const HOLD = { ok: true, charge: { status: 'ok', cents: 53, chargedTo: 'p1', usageRef: 'u1', paidBy: 'client', a47Reason: null, alreadyCharged: false }, holdCents: 53, billing: {} }

describe('rendering a look', () => {
  it('holds, renders, settles at its share of the round\'s cost, and marks the look ready', async () => {
    const { db, job } = await planned()
    beginStyleSetCharge.mockResolvedValue(HOLD)
    finishStyleSetCharge.mockResolvedValue({ outcome: 'settled', chargedCents: 4, refundedCents: 49 })
    const render = vi.fn(async (_s: unknown, _r: unknown, _k: unknown, state: { tall: object; wide: object; stills: object[] }) => ({ ...state, tall: { ...state.tall, ready: true }, wide: { ...state.wide, ready: true }, stills: state.stills.map((s) => ({ ...s, ready: true })) }))
    await renderReelLook(db.client, job, 'B', { render: render as never })
    expect(finishStyleSetCharge).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ result: 'painted', costUsd: (0.05 + 0.02) / 5, costComplete: true }))
    const state = reelRenderStateSchema.parse(db.tables.brand_style_variations[1].paint_state)
    expect(state).toMatchObject({ status: 'ready', tall: { ready: true } })
    // Again: a finished look is left as it is.
    await renderReelLook(db.client, job, 'B', { render: render as never })
    expect(render).toHaveBeenCalledTimes(1)
  })

  it('a render that fails is refunded, never left unknown', async () => {
    const { db, job } = await planned()
    beginStyleSetCharge.mockResolvedValue(HOLD)
    finishStyleSetCharge.mockResolvedValue({ outcome: 'refunded', refunded: true })
    await renderReelLook(db.client, job, 'C', { render: vi.fn(async () => { throw new Error('ffmpeg exited 1') }) as never })
    expect(finishStyleSetCharge).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ result: 'failed' }))
    expect(reelRenderStateSchema.parse(db.tables.brand_style_variations[2].paint_state)).toMatchObject({ status: 'failed', error: expect.stringMatching(/ffmpeg exited 1.*refunded/) })
  })

  it('a look the cap or the usage refuses is not rendered', async () => {
    const { db, job } = await planned()
    beginStyleSetCharge.mockResolvedValue({ ok: false, outcome: 'out_of_usage', message: 'Your weekly usage is used up.', canRunOnA47: false })
    const render = vi.fn()
    await renderReelLook(db.client, job, 'D', { render: render as never })
    expect(render).not.toHaveBeenCalled()
    expect(reelRenderStateSchema.parse(db.tables.brand_style_variations[3].paint_state)).toMatchObject({ status: 'failed', error: 'Your weekly usage is used up.' })
  })

  it('review: a retry after the charge settled marks the look ready and never charges again', async () => {
    const { db, job } = await planned()
    const look = db.tables.brand_style_variations[1]
    look.charge_status = 'settled'
    look.paint_state = { ...(look.paint_state as object), status: 'painting' }
    const render = vi.fn()
    await renderReelLook(db.client, job, 'B', { render: render as never })
    expect(render).not.toHaveBeenCalled()
    expect(beginStyleSetCharge).not.toHaveBeenCalled()
    expect(reelRenderStateSchema.parse(look.paint_state)).toMatchObject({ status: 'ready', tall: { ready: true }, stills: [{ ready: true }, { ready: true }, { ready: true }] })
  })

  it('review: a hold left standing when the start fails is reported to ops and kept', async () => {
    const { db, job } = await planned()
    const look = db.tables.brand_style_variations[3]
    beginStyleSetCharge.mockImplementation(async () => { look.charge_status = 'held'; return { ok: false, outcome: 'error', message: 'style sets: the hold went through but could not be recorded; try again.' } })
    await renderReelLook(db.client, job, 'D', { render: vi.fn() as never })
    expect(reportOpsAlert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'style_set_charge_indeterminate', dedupeKey: `style-set:${look.id}` }))
    expect(reelRenderStateSchema.parse(look.paint_state).error).toMatch(/hold is kept until the A47 team checks it/)
  })

  it('review: a round that kept money still counts toward the week, even with no look to show', async () => {
    const { db, job } = await planned()
    for (const look of db.tables.brand_style_variations) look.paint_state = { ...(look.paint_state as object), status: 'failed' }
    db.tables.brand_style_variations[0].charge_status = 'indeterminate'
    await finishReelRound(db.client, job)
    expect(round(db).status).toBe('ready')
    expect(reelRoundInputsSchema.parse(round(db).inputs).error).toMatch(/checking 1 look charge/)
  })

  it('splits the read and the plan over the five looks', () => {
    const share = lookShareUsd({ readCostUsd: 0.1, planCostUsd: 0.05, readCostComplete: true, planCostComplete: false })
    expect(share.costUsd).toBeCloseTo(0.03, 10)
    expect(share.complete).toBe(false)
  })
})

describe('finishing, the screen, saving', () => {
  async function rendered() {
    const s = await planned()
    beginStyleSetCharge.mockResolvedValue(HOLD)
    finishStyleSetCharge.mockResolvedValue({ outcome: 'settled', chargedCents: 4, refundedCents: 49 })
    const render = async (_s: unknown, _r: unknown, _k: unknown, state: { tall: object; wide: object; stills: object[] }) => ({ ...state, tall: { ...state.tall, ready: true }, wide: { ...state.wide, ready: true }, stills: state.stills.map((x) => ({ ...x, ready: true })) })
    await renderReelLook(s.db.client, s.job, 'A', { render: render as never })
    await renderReelLook(s.db.client, s.job, 'B', { render: render as never })
    return s
  }

  it('the round ends ready when a look rendered; stopping marks the unfinished looks failed', async () => {
    const { db, job } = await rendered()
    await stopReelRound(db.client, job)
    expect(round(db).status).toBe('ready')
    const states = db.tables.brand_style_variations.map((l) => reelRenderStateSchema.parse(l.paint_state).status)
    expect(states).toEqual(['ready', 'ready', 'failed', 'failed', 'failed'])
  })

  it('the round fails when no look rendered', async () => {
    const { db, job } = await planned()
    for (const look of db.tables.brand_style_variations) look.paint_state = { ...(look.paint_state as object), status: 'failed' }
    await finishReelRound(db.client, job)
    expect(round(db).status).toBe('failed')
  })

  it('shows each look with signed samples once rendered, and its layouts in words', async () => {
    const { db, job } = await rendered()
    const view = await presentReelRound(db.client, WS, job.generationId)
    expect(view?.looks).toHaveLength(5)
    expect(view?.looks[0]).toMatchObject({ letter: 'A', axis: 'Closest to your examples', status: 'ready', sample: { tall: expect.stringMatching(/^https:\/\/signed\/style-sets\//) } })
    expect(view?.looks[0].sample.stills.map((s) => s.role)).toEqual(['opening', 'middle', 'end'])
    expect(view?.looks[2].sample.tall).toBeNull()
    expect(view?.looks[1].layout.wide).toMatch(/Wide clips are shown whole/)
    expect(await presentReelRound(db.client, WS, '99999999-9999-4999-8999-999999999999')).toBeNull()
  })

  it('saves a rendered look as a confirmed generated video style, once, and can make it the reel style', async () => {
    const { db, job } = await rendered()
    saveLearnedVideoKit.mockResolvedValue({ ok: true, styleId: 'style-1' })
    confirmVideoKit.mockResolvedValue({ ok: true, styleId: 'style-1' })
    setVideoKitDefault.mockResolvedValue({ ok: true, styleId: 'style-1' })
    db.tables.brand_reel_styles = [{ id: 'style-1', client_workspace_id: WS }]
    expect(await adoptReelLook(db.client, job, 'B', 'Bold framed', true)).toEqual({ styleId: 'style-1' })
    expect(saveLearnedVideoKit).toHaveBeenCalledWith(expect.anything(), WS, expect.objectContaining({ name: 'Bold framed', origin: 'generated' }))
    expect(setVideoKitDefault).toHaveBeenCalledWith(expect.anything(), WS, { styleId: 'style-1' })
    expect(db.tables.brand_style_variations[1].adopted_reel_style_id).toBe('style-1')
    expect(db.tables.brand_reel_styles[0].generated_variation_id).toBe(db.tables.brand_style_variations[1].id)
    // Saving it again returns the first save.
    expect(await adoptReelLook(db.client, job, 'B', 'Again', false)).toEqual({ styleId: 'style-1' })
    expect(saveLearnedVideoKit).toHaveBeenCalledTimes(1)
    // A look not rendered cannot be saved.
    await expect(adoptReelLook(db.client, job, 'C', 'Nope', false)).rejects.toMatchObject({ status: 400 })
  })
})

describe('sample helpers', () => {
  it('times the sample words inside the clip', () => {
    const words = sampleSubtitleWords(8)
    expect(words[0].start).toBeGreaterThan(0)
    expect(words.at(-1)!.end).toBeLessThanOrEqual(8)
  })

  it('shows a tall clip\'s band whole as wide footage', () => {
    const clip = sampleClip({ candidateId: 'c', storagePath: 'p', storageProvider: 'supabase', width: 720, height: 1280, startSeconds: 0, endSeconds: 6, band: { y: 0.3418, height: 0.3164 } }, '/tmp/x.mp4', { width: 720, height: 1280, durationSeconds: 8.7, hasAudio: true }, 6)
    expect(clip.clean).toEqual({ x: 0, y: 438, width: 720, height: 405 })
    expect(clip.content).toEqual(clip.clean)
    expect(clip.endSeconds).toBe(6)
  })
})
