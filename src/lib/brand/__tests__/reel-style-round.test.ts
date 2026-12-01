// @vitest-environment node
/**
 * ENG-1548 / ENG-1855 — a reel style round: one example reel in, three looks out (A as in the example,
 * B with landscape clips fitted the other way, C framed), each rendered and charged like a picture
 * set, fixed with a note (versions 2–3), saved to the shared template gallery and the brand.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const { findRunningStyleGeneration, releaseStaleRound, quoteStyleRound, beginStyleSetCharge, finishStyleSetCharge, saveReelTemplate, useTemplateForBrand, setVideoKitDefault, reportOpsAlert } = vi.hoisted(() => ({
  findRunningStyleGeneration: vi.fn(),
  releaseStaleRound: vi.fn(),
  quoteStyleRound: vi.fn(),
  beginStyleSetCharge: vi.fn(),
  finishStyleSetCharge: vi.fn(),
  saveReelTemplate: vi.fn(),
  useTemplateForBrand: vi.fn(),
  setVideoKitDefault: vi.fn(),
  reportOpsAlert: vi.fn(),
}))

vi.mock('@/lib/brand/style-generation-store', async (orig) => ({ ...(await orig<object>()), findRunningStyleGeneration }))
vi.mock('@/lib/brand/style-generation-run', async (orig) => ({ ...(await orig<object>()), releaseStaleRound }))
vi.mock('@/lib/brand/style-generation-role', () => ({ styleActorStillAuthorised: vi.fn(async () => true), STYLE_GENERATOR_OWNER_OR_STAFF: 'owner or staff' }))
vi.mock('@/lib/usage/style-set-billing', async (orig) => ({ ...(await orig<object>()), quoteStyleRound, beginStyleSetCharge, finishStyleSetCharge }))
vi.mock('@/lib/clip-reel/reel-template-store', async (orig) => ({ ...(await orig<object>()), saveReelTemplate, useTemplateForBrand }))
vi.mock('@/lib/clip-reel/video-kit-store', async (orig) => ({ ...(await orig<object>()), setVideoKitDefault }))
vi.mock('@/lib/clip-reel/reel-brand', () => ({
  loadReelBranding: vi.fn(async () => ({ colors: { accentHex: '#d7141a', groundHex: '#ffffff', inkHex: '#111111' }, fontSource: 'template_default', logo: null, logoSource: 'none' })),
}))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert }))
vi.mock('@/lib/ai/openrouter-cost-ledger', () => ({ recordOpenRouterCost: vi.fn(async () => ({ recorded: true })) }))

import {
  adoptReelLook,
  describeRead,
  finishReelRound,
  latestLooks,
  lookShareFor,
  lookShareUsd,
  openReelRound,
  pickSampleClips,
  planReelLooks,
  presentReelRound,
  readReelExamples,
  renderReelLook,
  reviseReelLook,
  sameShape,
  sampleClip,
  sampleKit,
  sampleSubtitleWords,
  stopReelRound,
  framedPage,
  threeLooks,
} from '@/lib/brand/reel-style-round'
import { reelRenderStateSchema, reelRoundInputsSchema } from '@/lib/brand/reel-style-round-contract'
import { kitFromTemplateRead } from '@/lib/clip-reel/reel-template-kit'
import type { ReelTemplateRead } from '@/lib/clip-reel/reel-template-read-contract'
import { videoKitSchema } from '@/lib/clip-reel/video-kit'

const WS = '11111111-1111-4111-8111-111111111111'
const USER = '22222222-2222-4222-8222-222222222222'
const KIT = '33333333-3333-4333-8333-333333333333'
const LINK = 'https://www.instagram.com/p/DeIP-ISyrrw/'

const t = (role: string, box: { x: number; y: number; w: number; h: number }, extra: Record<string, unknown> = {}) => ({ role, box, align: 'center', case: 'as_written', weight: 'regular', font: 'sans', colour: '#ffffff', seen: '', measured: true, ...extra })
/** Andre's DeIP Aurum reel, as the reel reader returned it (trimmed). */
const READ = {
  version: 1,
  durationSeconds: 80,
  shots: [{ start: 0, end: 4, screen: 's1' }, { start: 4, end: 77, screen: 's2' }, { start: 77, end: 80, screen: 's3' }],
  screens: [
    { id: 's1', kind: 'title', summary: 'Big title over the speaker', background: { kind: 'footage', colour: null }, media: [{ role: 'video', box: { x: 0, y: 0, w: 1, h: 1 }, fit: 'fill', followsSubject: true, treatment: 'colour' }], text: [t('headline', { x: 0.17, y: 0.48, w: 0.66, h: 0.17 }, { case: 'upper', weight: 'black', font: 'condensed_sans', seen: 'GREAT FOUNDERS\nNEVER SELL OUT' }), t('sponsor', { x: 0.72, y: 0.12, w: 0.2, h: 0.04 })], shots: [0] },
    { id: 's2', kind: 'video', summary: 'Speaker full screen, small subtitle', background: { kind: 'footage', colour: null }, media: [{ role: 'video', box: { x: 0, y: 0, w: 1, h: 1 }, fit: 'fill', followsSubject: true, treatment: 'colour' }], text: [t('subtitle', { x: 0.26, y: 0.5, w: 0.48, h: 0.03 }, { seen: 'the board which I think' })], shots: [1] },
    { id: 's3', kind: 'end_card', summary: 'White end card', background: { kind: 'solid', colour: '#ffffff' }, media: [], text: [t('end_title', { x: 0.18, y: 0.16, w: 0.64, h: 0.37 }, { colour: '#000000', weight: 'black', font: 'condensed_sans', case: 'upper', seen: 'DAVID\nSENRA' })], shots: [2] },
  ],
  order: 'Title, speaker, end card.',
  subtitles: { box: { x: 0.26, y: 0.5, w: 0.48, h: 0.03 }, lines: 1, case: 'as_written', colour: '#ffffff', highlight: null, onBox: false, font: 'sans' },
  pace: { averageShotSeconds: 4.7, titleSeconds: 4, endCardSeconds: 2.75, opening: [{ kind: 'title', seconds: 4 }], cutsOn: 'sentence' },
  wideFit: { fit: 'crop_follow_subject', note: 'cropped to the speaker' },
  leftOut: ['The Ramp and Deel sponsor logos'],
} as ReelTemplateRead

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
      lt: (col: string, v: string) => { filters.push((r) => get(r, col) != null && String(get(r, col)) < v); return q },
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
  const opened = await openReelRound(db.client, { workspaceId: WS, actorUserId: USER, body: { kind: 'reel', links: [LINK] } })
  return { db, job: { generationId: opened.id, workspaceId: WS, actorUserId: USER }, opened }
}

function round(db: ReturnType<typeof world>) {
  return db.tables.brand_style_generations[0]
}

describe('starting a reel round', () => {
  it('opens on ONE example and the brand\'s newest tall clip; a tall clip\'s middle band stands in for wide footage', async () => {
    const { db, opened } = await started()
    const row = round(db)
    expect(row).toMatchObject({ kind: 'reel', status: 'running', paid_by: 'client', created_by: USER })
    const inputs = reelRoundInputsSchema.parse(row.inputs)
    expect(inputs).toMatchObject({ stage: 'reading', links: [LINK] })
    expect(inputs.samples?.tall).toMatchObject({ candidateId: 'c-tall', startSeconds: 0 })
    expect(inputs.samples?.wide.band?.height).toBeCloseTo((720 * 9) / 16 / 1280, 3)
    expect(opened.quote).toEqual({ usageCents: 265, minutes: 4, roundsLeftThisWeek: 2 })
  })

  it('a brand with no kept clip still starts: its samples play on stock footage (the Aurum case)', async () => {
    const { db } = await started(world([]))
    expect(reelRoundInputsSchema.parse(round(db).inputs).samples).toBeNull()
  })

  it('takes a wide kept clip for the wide sample when the brand has one', async () => {
    const samples = await pickSampleClips(world([clipRow({}), clipRow({ id: 'c-wide', source_width: 1920, source_height: 1080, source_storage_path: 'k/wide.mp4' })]).client, WS)
    expect(samples?.wide).toMatchObject({ candidateId: 'c-wide', endSeconds: 6 })
  })

  it('refuses a YouTube link, a second link and the weekly cap before any round exists', async () => {
    await expect(openReelRound(world().client, { workspaceId: WS, actorUserId: USER, body: { kind: 'reel', links: ['https://youtu.be/abc'] } })).rejects.toMatchObject({ status: 400 })
    await expect(openReelRound(world().client, { workspaceId: WS, actorUserId: USER, body: { kind: 'reel', links: [LINK, 'https://www.tiktok.com/@a/video/7430000000000000001'] } })).rejects.toMatchObject({ status: 400 })
    quoteStyleRound.mockResolvedValueOnce({ ...QUOTE, blocked: { message: 'ten this week', resetsAt: QUOTE.resetsAt } })
    const capped = world()
    await expect(openReelRound(capped.client, { workspaceId: WS, actorUserId: USER, body: { kind: 'reel', links: [LINK] } })).rejects.toMatchObject({ status: 429 })
    expect(capped.tables.brand_style_generations).toHaveLength(0)
  })

  it('one round per brand, either kind', async () => {
    findRunningStyleGeneration.mockResolvedValueOnce({ id: 'picture-round' })
    await expect(openReelRound(world().client, { workspaceId: WS, actorUserId: USER, body: { kind: 'reel', links: [LINK] } })).rejects.toMatchObject({ status: 409 })
    const { db } = await started()
    await expect(openReelRound(db.client, { workspaceId: WS, actorUserId: USER, body: { kind: 'reel', links: [LINK] } })).rejects.toMatchObject({ status: 409 })
  })
})

describe('reading the example', () => {
  it('learns look A with the reel reader, keeps the read\'s cost, what was left out and what we learned', async () => {
    const { db, job } = await started()
    const read = vi.fn(async (_url: string, sink: { onCost: (usd: number) => void }, _deps: unknown, onCompletion: (c: { costUsd: number }) => Promise<void>) => {
      sink.onCost(0.004)
      await onCompletion({ costUsd: 0.02 })
      return { ok: true as const, read: READ }
    })
    expect(await readReelExamples(db.client, job, { read: read as never })).toEqual({ continue: true })
    const inputs = reelRoundInputsSchema.parse(round(db).inputs)
    expect(inputs).toMatchObject({ stage: 'planning', leftOut: ['The Ramp and Deel sponsor logos'], madeByUs: ['reel_photo'] })
    expect(inputs.readCostUsd).toBeCloseTo(0.024, 5)
    expect(inputs.learnedNotes[0]).toBe('Opens with: Title over the footage (4.0 s)')
    expect(videoKitSchema.safeParse(inputs.learned).success).toBe(true)
  })

  it('fails the round, free, when the example cannot be read; "just now" when the model was busy', async () => {
    const { db, job } = await started()
    expect(await readReelExamples(db.client, job, { read: vi.fn(async () => ({ ok: false as const, error: 'could not be downloaded (private or removed)' })) as never })).toEqual({ continue: false })
    expect(round(db).status).toBe('failed')
    expect(reelRoundInputsSchema.parse(round(db).inputs).error).toMatch(/could not be downloaded.*Nothing was charged/)
    const again = await started(world())
    await readReelExamples(again.db.client, again.job, { read: vi.fn(async () => ({ ok: false as const, error: 'could not be read just now', busy: true })) as never })
    expect(reelRoundInputsSchema.parse(round(again.db).inputs).error).toMatch(/just now/)
  })

  it('says what it learned in plain words', () => {
    const lines = describeRead(READ)
    expect(lines).toContain('Subtitles: as spoken, no box, 50% down the screen')
    expect(lines.some((l) => l.startsWith('Pace: a cut every 4.7 s'))).toBe(true)
  })
})

async function planned() {
  const s = await started()
  const inputs = reelRoundInputsSchema.parse(round(s.db).inputs)
  round(s.db).inputs = { ...inputs, stage: 'planning', learned: kitFromTemplateRead(READ), readCostUsd: 0.06, leftOut: READ.leftOut }
  await planReelLooks(s.db.client, s.job)
  return s
}

describe('the three looks', () => {
  it('A is the example, B fits landscape clips the other way, C is framed on the page colour', () => {
    const [a, b, c] = threeLooks(kitFromTemplateRead(READ))
    expect(a.kit.wideFit).toBe('crop_follow')
    expect(b.kit.wideFit).toBe('boxed_blur')
    expect(b.name).toBe('Landscape clips boxed')
    expect(c.kit.pages.reel?.media?.box).toEqual({ x: 0.06, y: 0.2, width: 0.88, height: 0.56 })
    expect(c.kit.pages.reel?.background.colours).toEqual(['ground'])
    for (const look of [a, b, c]) expect(videoKitSchema.safeParse(look.kit).success).toBe(true)
  })

  it('ENG-1879 — C frames the clip under a headline the example set in the top half, never under it', () => {
    const page = threeLooks(kitFromTemplateRead(READ))[0].kit.pages.reel!
    const withHeadline = { ...page, texts: [{ ...page.texts[0] ?? {}, content: 'headline', box: { x: 0.065, y: 0.308, width: 0.829, height: 0.105 } }] } as typeof page
    const framed = framedPage(withHeadline).media!.box
    expect(framed.y).toBeGreaterThanOrEqual(0.413)
    expect(framed.y + framed.height).toBeLessThanOrEqual(0.95)
    // Words only in the lower half (a caption) leave the box where it was.
    const lowWords = { ...withHeadline, texts: [{ ...withHeadline.texts[0], box: { x: 0.1, y: 0.8, width: 0.8, height: 0.08 } }] }
    expect(framedPage(lowWords).media!.box).toEqual({ x: 0.06, y: 0.2, width: 0.88, height: 0.56 })
  })

  it('queues A–C with no model call, safe to run again', async () => {
    const { db, job } = await planned()
    expect(db.tables.brand_style_variations.map((l) => l.letter)).toEqual(['A', 'B', 'C'])
    expect(reelRoundInputsSchema.parse(round(db).inputs)).toMatchObject({ stage: 'rendering', planCostUsd: 0 })
    const state = reelRenderStateSchema.parse(db.tables.brand_style_variations[0].paint_state)
    expect(state.tall.path).toMatch(new RegExp(`^style-sets/${WS}/.+/A/v1/tall\\.mp4$`))
    await planReelLooks(db.client, job)
    expect(db.tables.brand_style_variations).toHaveLength(3)
  })
})

const HOLD = { ok: true, charge: { status: 'ok', cents: 53, chargedTo: 'p1', usageRef: 'u1', paidBy: 'client', a47Reason: null, alreadyCharged: false }, holdCents: 53, billing: {} }
const fakeRender = async (_s: unknown, _r: unknown, _k: unknown, state: { tall: object; wide: object; stills: object[] }) => ({ ...state, tall: { ...state.tall, ready: true }, wide: { ...state.wide, ready: true }, stills: state.stills.map((x) => ({ ...x, ready: true })) })

describe('rendering a look', () => {
  it('holds, renders, settles at a third of the read, and marks the look ready', async () => {
    const { db, job } = await planned()
    beginStyleSetCharge.mockResolvedValue(HOLD)
    finishStyleSetCharge.mockResolvedValue({ outcome: 'settled', chargedCents: 4, refundedCents: 49 })
    const render = vi.fn(fakeRender)
    await renderReelLook(db.client, job, 'B', { render: render as never })
    expect(finishStyleSetCharge).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ result: 'painted', costUsd: 0.06 / 3, costComplete: true }))
    expect(reelRenderStateSchema.parse(db.tables.brand_style_variations[1].paint_state)).toMatchObject({ status: 'ready' })
    await renderReelLook(db.client, job, 'B', { render: render as never })
    expect(render).toHaveBeenCalledTimes(1)
  })

  it('a render that fails is refunded; a look the usage refuses is not rendered', async () => {
    const { db, job } = await planned()
    beginStyleSetCharge.mockResolvedValue(HOLD)
    finishStyleSetCharge.mockResolvedValue({ outcome: 'refunded', refunded: true })
    await renderReelLook(db.client, job, 'C', { render: vi.fn(async () => { throw new Error('ffmpeg exited 1') }) as never })
    expect(reelRenderStateSchema.parse(db.tables.brand_style_variations[2].paint_state)).toMatchObject({ status: 'failed', error: expect.stringMatching(/ffmpeg exited 1.*refunded/) })
    beginStyleSetCharge.mockResolvedValue({ ok: false, outcome: 'out_of_usage', message: 'Your weekly usage is used up.', canRunOnA47: false })
    const render = vi.fn()
    await renderReelLook(db.client, job, 'A', { render: render as never })
    expect(render).not.toHaveBeenCalled()
  })

  it('a round that kept money still counts toward the week, even with no look to show', async () => {
    const { db, job } = await planned()
    for (const look of db.tables.brand_style_variations) look.paint_state = { ...(look.paint_state as object), status: 'failed' }
    db.tables.brand_style_variations[0].charge_status = 'indeterminate'
    await finishReelRound(db.client, job)
    expect(round(db).status).toBe('ready')
  })

  it('a first version shares the read three ways; a note\'s version costs its own edit', () => {
    expect(lookShareUsd({ readCostUsd: 0.09, planCostUsd: 0, readCostComplete: true, planCostComplete: true }).costUsd).toBeCloseTo(0.03, 10)
    expect(lookShareFor({ readCostUsd: 0.09, planCostUsd: 0, readCostComplete: true, planCostComplete: true }, { version: 2, spec: { noteCostUsd: 0.001, noteCostComplete: false } })).toEqual({ costUsd: 0.001, complete: false })
  })
})

async function rendered() {
  const s = await planned()
  beginStyleSetCharge.mockResolvedValue(HOLD)
  finishStyleSetCharge.mockResolvedValue({ outcome: 'settled', chargedCents: 4, refundedCents: 49 })
  for (const letter of ['A', 'B'] as const) await renderReelLook(s.db.client, s.job, letter, { render: fakeRender as never })
  await finishReelRound(s.db.client, s.job)
  return s
}

describe('fixing a look with a note', () => {
  const editCall = (edit: (kit: Record<string, unknown>) => unknown, finishReason = 'stop') => vi.fn(async (_system: string, user: string) => {
    const kit = JSON.parse(user.slice(user.indexOf('{')))
    return { content: JSON.stringify(edit(kit)), costUsd: 0.002, finishReason, model: 'm', usage: null, requestId: 'r' }
  })
  const higher = (kit: Record<string, unknown>) => {
    const pages = kit.pages as Record<string, { texts: Array<{ box: { y: number } }> }>
    pages.reel_title.texts[0].box.y = 0.3
    return kit
  }

  it('makes version 2 from the note, queues it, and runs the round again', async () => {
    const { db, job } = await rendered()
    expect(await reviseReelLook(db.client, job, 'A', 'Move the headline higher', editCall(higher) as never)).toEqual({ version: 2 })
    const v2 = db.tables.brand_style_variations.find((l) => l.letter === 'A' && l.version === 2)!
    expect(v2).toMatchObject({ parent_variation_id: db.tables.brand_style_variations[0].id })
    expect(((v2.spec as { kit: { pages: { reel_title: { texts: Array<{ box: { y: number } }> } } } }).kit.pages.reel_title.texts[0].box.y)).toBe(0.3)
    expect(reelRenderStateSchema.parse(v2.paint_state).tall.path).toMatch(/\/A\/v2\/tall\.mp4$/)
    expect(round(db).status).toBe('running')
    const view = await presentReelRound(db.client, WS, job.generationId)
    expect(view?.looks[0]).toMatchObject({ letter: 'A', version: 2, status: 'queued', note: 'Move the headline higher' })
  })

  it('renders the new version as a redo: its own hold, settled at the edit\'s cost', async () => {
    const { db, job } = await rendered()
    await reviseReelLook(db.client, job, 'A', 'Move the headline higher', editCall(higher) as never)
    finishStyleSetCharge.mockClear()
    await renderReelLook(db.client, job, 'A', { render: fakeRender as never })
    expect(finishStyleSetCharge).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ letter: 'A', version: 2, costUsd: 0.002 }))
  })

  it('refuses an edit that drops a page or a word slot, a cut-short answer, a look not finished, a fourth version', async () => {
    const { db, job } = await rendered()
    const dropPage = (kit: Record<string, unknown>) => { delete (kit.pages as Record<string, unknown>).reel_end; return kit }
    await expect(reviseReelLook(db.client, job, 'A', 'Lose the end card', editCall(dropPage) as never)).rejects.toMatchObject({ status: 400 })
    await expect(reviseReelLook(db.client, job, 'A', 'Higher', editCall(higher, 'length') as never)).rejects.toMatchObject({ status: 400 })
    await expect(reviseReelLook(db.client, job, 'C', 'Higher', editCall(higher) as never)).rejects.toMatchObject({ status: 400 })
    await reviseReelLook(db.client, job, 'B', 'Higher', editCall(higher) as never)
    await renderReelLook(db.client, job, 'B', { render: fakeRender as never })
    await finishReelRound(db.client, job)
    await reviseReelLook(db.client, job, 'B', 'Higher still', editCall(higher) as never)
    await renderReelLook(db.client, job, 'B', { render: fakeRender as never })
    await finishReelRound(db.client, job)
    await expect(reviseReelLook(db.client, job, 'B', 'Even higher', editCall(higher) as never)).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/fixed twice/) })
  })

  it('waits for the round: never a second render while looks are still rendering (review)', async () => {
    const { db, job } = await planned()
    beginStyleSetCharge.mockResolvedValue(HOLD)
    finishStyleSetCharge.mockResolvedValue({ outcome: 'settled', chargedCents: 4, refundedCents: 49 })
    await renderReelLook(db.client, job, 'A', { render: fakeRender as never })
    const call = editCall(higher)
    await expect(reviseReelLook(db.client, job, 'A', 'Higher', call as never)).rejects.toMatchObject({ status: 409 })
    expect(call).not.toHaveBeenCalled()
  })

  it('a running picture round refuses the note before the edit is paid for (review)', async () => {
    const { db, job } = await rendered()
    findRunningStyleGeneration.mockResolvedValueOnce({ id: 'picture-round' })
    const call = editCall(higher)
    await expect(reviseReelLook(db.client, job, 'A', 'Higher', call as never)).rejects.toMatchObject({ status: 409 })
    expect(call).not.toHaveBeenCalled()
    expect(round(db).status).toBe('ready')
  })

  it('a note that cannot be turned into a change gives the round back, ready (review)', async () => {
    const { db, job } = await rendered()
    await expect(reviseReelLook(db.client, job, 'A', 'Higher', editCall(higher, 'length') as never)).rejects.toMatchObject({ status: 400 })
    expect(round(db).status).toBe('ready')
  })

  it('a failed version 2 keeps the charged version 1 on screen and saveable, and the round stays counted (review)', async () => {
    const { db, job } = await rendered()
    await reviseReelLook(db.client, job, 'A', 'Higher', editCall(higher) as never)
    finishStyleSetCharge.mockResolvedValueOnce({ outcome: 'refunded', refunded: true })
    await renderReelLook(db.client, job, 'A', { render: vi.fn(async () => { throw new Error('ffmpeg exited 1') }) as never })
    await finishReelRound(db.client, job)
    const view = await presentReelRound(db.client, WS, job.generationId)
    expect(view?.looks[0]).toMatchObject({ letter: 'A', version: 1, status: 'ready', notice: expect.stringMatching(/^Version 2 could not be made.*Version 1 is kept\.$/) })
    expect(round(db).status).toBe('ready')
  })

  it('an edit keeps the template\'s pages and word slots', () => {
    const kit = kitFromTemplateRead(READ)
    expect(sameShape(kit, structuredClone(kit))).toBe(true)
    const fewer = structuredClone(kit)
    fewer.pages.reel_title!.texts = []
    expect(sameShape(kit, fewer)).toBe(false)
  })
})

describe('the screen and saving', () => {
  it('shows what we learned, what was left out, and each look\'s samples', async () => {
    const { db, job } = await rendered()
    const view = await presentReelRound(db.client, WS, job.generationId)
    expect(view).toMatchObject({ status: 'ready', leftOut: ['The Ramp and Deel sponsor logos'], onStock: false })
    expect(view?.looks.map((l) => [l.letter, l.axis, l.status])).toEqual([
      ['A', 'As close to the example as we can', 'ready'], ['B', 'Landscape clips fitted the other way', 'ready'], ['C', 'Framed on your page colour', 'queued'],
    ])
    expect(view?.looks[0].sample.tall).toMatch(/^https:\/\/signed\/style-sets\//)
  })

  it('stopping marks the unfinished look failed', async () => {
    const { db, job } = await rendered()
    round(db).status = 'running'
    await stopReelRound(db.client, job)
    expect(db.tables.brand_style_variations.map((l) => reelRenderStateSchema.parse(l.paint_state).status)).toEqual(['ready', 'ready', 'failed'])
  })

  it('saving a look puts it in the shared gallery and gives it to the brand with its tags, once', async () => {
    const { db, job } = await rendered()
    saveReelTemplate.mockResolvedValue({ ok: true, ref: 'template:44444444-4444-4444-8444-444444444444' })
    useTemplateForBrand.mockResolvedValue({ ok: true, styleId: 'style-1' })
    db.tables.brand_reel_styles = [{ id: 'style-1', client_workspace_id: WS }]
    expect(await adoptReelLook(db.client, job, 'A', 'Aurum podcast', true, ['Business & markets'])).toEqual({ styleId: 'style-1', templateRef: 'template:44444444-4444-4444-8444-444444444444' })
    expect(saveReelTemplate).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ name: 'Aurum podcast', sourceUrl: LINK, leftOut: ['The Ramp and Deel sponsor logos'], createdIn: WS }))
    expect(useTemplateForBrand).toHaveBeenCalledWith(expect.anything(), WS, { ref: 'template:44444444-4444-4444-8444-444444444444', tags: ['Business & markets'], makeDefault: true, name: 'Aurum podcast' })
    expect(db.tables.brand_style_variations[0].adopted_reel_style_id).toBe('style-1')
    expect(await adoptReelLook(db.client, job, 'A', 'Again', false)).toEqual({ styleId: 'style-1', templateRef: null })
    expect(saveReelTemplate).toHaveBeenCalledTimes(1)
    await expect(adoptReelLook(db.client, job, 'C', 'Nope', false)).rejects.toMatchObject({ status: 400 })
  })
})

describe('sample helpers', () => {
  it('times the sample words inside the clip', () => {
    const words = sampleSubtitleWords(12)
    expect(words[0].start).toBeGreaterThan(0)
    expect(words.at(-1)!.end).toBeLessThanOrEqual(12)
  })

  it('a sample shortens the openers and end card so they fit, even on a short clip (review)', () => {
    const kit = sampleKit(kitFromTemplateRead(READ))
    expect(kit.sequence).toMatchObject({ titleSeconds: 2.5, endCardSeconds: 2 })
    const short = sampleKit({ ...kitFromTemplateRead(READ), sequence: { titleSeconds: 3, nameCardSeconds: 3, endCardSeconds: 3, openerSubtitles: false, madeByUs: [] } }, 9.54)
    expect(short.sequence!.titleSeconds + short.sequence!.nameCardSeconds).toBeLessThanOrEqual(9.54 * 0.4)
    expect(short.sequence!.nameCardSeconds).toBeGreaterThan(0)
  })

  it('shows a tall clip\'s band whole as wide footage', () => {
    const clip = sampleClip({ candidateId: 'c', storagePath: 'p', storageProvider: 'supabase', width: 720, height: 1280, startSeconds: 0, endSeconds: 6, band: { y: 0.3418, height: 0.3164 } }, '/tmp/x.mp4', { width: 720, height: 1280, durationSeconds: 8.7, hasAudio: true }, 6)
    expect(clip.clean).toEqual({ x: 0, y: 438, width: 720, height: 405 })
    expect(clip.content).toEqual(clip.clean)
  })

  it('the newest version that did not fail is the look', () => {
    expect(latestLooks([{ letter: 'B', version: 1 }, { letter: 'A', version: 1 }, { letter: 'A', version: 2 }])).toEqual([{ letter: 'A', version: 2 }, { letter: 'B', version: 1 }])
    const failed = (r: { ok: boolean }) => !r.ok
    expect(latestLooks([{ letter: 'A', version: 1, ok: true }, { letter: 'A', version: 2, ok: false }], failed)).toEqual([{ letter: 'A', version: 1, ok: true, newerFailed: { letter: 'A', version: 2, ok: false } }])
    expect(latestLooks([{ letter: 'A', version: 1, ok: false }], failed)).toEqual([{ letter: 'A', version: 1, ok: false }])
  })
})
