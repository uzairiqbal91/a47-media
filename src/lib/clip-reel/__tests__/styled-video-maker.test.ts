// @vitest-environment node
/**
 * ENG-1270 — making an approved style-matched video: a person approves or turns down the plan; the
 * make step makes pages until its slot is spent and hands the rest on; the finished piece carries the
 * caption with its sources and video credits, goes back to pending review, and the hold comes down
 * once to the video pages made.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * End to end with real clips (the 12–13 Oct sample sources): off unless VIDEO_KIT_E2E_DIR points at a
 * folder holding race1080.mp4, senra_agent.mp4, words_agent.json and kimi_full.jpg; pages land in out/.
 */
const E2E = vi.hoisted(() => process.env.VIDEO_KIT_E2E_DIR)


const m = vi.hoisted(() => ({
  refund: vi.fn(async (..._a: unknown[]) => undefined),
  settle: vi.fn(async (..._a: unknown[]) => undefined),
  freePlan: vi.fn(async (..._a: unknown[]) => undefined),
  rpc: vi.fn(async (..._a: unknown[]) => ({ error: null })),
}))
vi.mock('../chat-reel-store', () => ({ refundChatReel: m.refund, settleChatReelCharge: m.settle, tellChatVideoFailed: vi.fn(async () => undefined) }))
vi.mock('../styled-video-planner', async (importOriginal) => ({ ...(await importOriginal<typeof import('../styled-video-planner')>()), freePlanClips: m.freePlan }))
vi.mock('@/lib/brand/brand-identity', () => ({ loadBrandIdentity: vi.fn(async () => ({ name: 'Torchlight 10' })) }))
vi.mock('../reel-brand', () => ({ loadReelBranding: vi.fn(async () => ({ colors: { groundHex: '#000000', accentHex: '#ff0000', inkHex: '#ffffff' }, logo: null })) }))
vi.mock('../video-kit-fonts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../video-kit-fonts')>()
  return { ...real, ensureVideoKitFonts: E2E ? real.ensureVideoKitFonts : vi.fn(async () => undefined) }
})
vi.mock('@/lib/storage/upload-video', () => ({
  deleteVideoFromStorage: vi.fn(async () => undefined),
  uploadVideoToStorage: vi.fn(async (bytes: Buffer, owner: string, name: string) => {
    if (E2E) { mkdirSync(path.join(E2E, 'out'), { recursive: true }); writeFileSync(path.join(E2E, 'out', `${name}.mp4`), bytes) }
    return { videoUrl: `https://s/${owner}/${name}.mp4`, storagePath: `${owner}/${name}.mp4`, storageProvider: 'supabase' }
  }),
}))
vi.mock('../prepare-reel', () => ({
  fetchKeptSource: vi.fn(async (_s: unknown, reel: { source_storage_path: string }, dest: string) => {
    copyFileSync(path.join(E2E ?? '', reel.source_storage_path), dest)
    return { path: dest, bytes: 1 }
  }),
}))
vi.mock('../reel-subtitles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../reel-subtitles')>()),
  transcribeReelWindow: vi.fn(async (_s: unknown, params: { clipPath: string; startSeconds: number; durationSeconds: number }) => {
    if (!E2E || !params.clipPath.includes('p1-c0') || !existsSync(path.join(E2E, 'words_agent.json'))) return { ok: false, reason: 'no speech' }
    // The sample's word timings are of the full interview; the kept clip starts 1254.9 s in.
    const all = (JSON.parse(readFileSync(path.join(E2E!, 'words_agent.json'), 'utf8')) as Array<[number, string]>).map(([t, w]) => [t - 1254.9, w] as [number, string])
    const end = params.startSeconds + params.durationSeconds
    const words = all.filter(([t]) => t >= params.startSeconds && t <= end).map(([t, text], i, list) => ({ text, start: t - params.startSeconds, end: (list[i + 1]?.[0] ?? t + 0.4) - params.startSeconds }))
    return words.length ? { ok: true, words, costs: [{ provider: 'fal', externalId: null, costUsd: 0, recorded: true }] } : { ok: false, reason: 'no speech', costs: [] }
  }),
}))
vi.mock('@/lib/net/safe-fetch', () => ({
  downloadImageAsBase64: vi.fn(async () => (E2E ? { base64: readFileSync(path.join(E2E, 'kimi_full.jpg')).toString('base64'), mime: 'image/jpeg' } : null)),
}))
vi.mock('@/lib/ops/report-refund-failure', () => ({ reportRefundFailure: vi.fn(async () => undefined) }))

import { approveStyledPlan, clipWindows, clipsOfPage, kitPageOf, makePage, makeStyledVideo, pageText, rejectStyledPlan, photosLine, styledCaption, styledContentClass, videoCredits, videoPageNeedsMs } from '../styled-video-maker'
import { pastedVideoIsTheSource } from '../styled-video-planner'
import { readStyledRequest } from '../styled-request'
import type { StyledClip, StyledPage, StyledRequest } from '../styled-request'
import { videoPreset } from '../video-kit-presets'

type Row = Record<string, unknown>

/** An in-memory editorial_reels + content_outputs with the filters these paths use. */
function cell(r: Row, col: string): unknown {
  const [base, key] = col.split('->>')
  if (key === undefined) return r[base]
  const v = (r[base] as Record<string, unknown> | null | undefined)?.[key]
  return v == null ? null : String(v)
}

function fakeService(tables: Record<string, Row[]>) {
  const writes: Array<{ table: string; patch: Row }> = []
  const query = (table: string) => {
    const filters: Array<(r: Row) => boolean> = []
    let patch: Row | null = null
    const rows = () => (tables[table] ?? []).filter((r) => filters.every((f) => f(r)))
    const run = () => {
      const hit = rows()
      if (patch) { for (const r of hit) Object.assign(r, patch); writes.push({ table, patch }) }
      return hit
    }
    const chain: Record<string, unknown> = {
      select: () => chain,
      update: (p: Row) => { patch = p; return chain },
      // A json path ("content->>plan_rev") reads the key as text, as PostgREST does.
      eq: (col: string, val: unknown) => { filters.push((r) => cell(r, col) === val); return chain },
      is: (col: string, val: unknown) => { filters.push((r) => (cell(r, col) ?? null) === val); return chain },
      not: (col: string) => { filters.push((r) => r[col] != null); return chain },
      maybeSingle: async () => { const hit = run()[0]; return { data: hit ? { ...hit } : null, error: null } },
      then: (resolve: (v: unknown) => unknown) => resolve({ data: run(), error: null }),
    }
    return chain
  }
  return {
    writes,
    from: (table: string) => query(table),
    rpc: m.rpc,
    storage: { from: () => ({ remove: async () => ({}) }) },
  } as never as { writes: typeof writes }
}

const clip = (n: number, over: Partial<StyledClip> = {}): StyledClip => ({
  postUrl: `https://x.com/a/status/${n}`, platform: 'x', account: `@acct${n}`, caption: '', storagePath: `p/${n}.mp4`, storageProvider: 'supabase',
  width: 1920, height: 1080, hasAudio: true, window: { startSeconds: 2, endSeconds: 14 },
  clean: { x: 0, y: 0, width: 1, height: 1 }, focus: { x: 0.5, y: 0.5 }, croppedAround: [], shows: '', fitScore: 8, sourceKind: 'news', sensitive: false, ...over,
})
const page = (over: Partial<StyledPage>): StyledPage => ({
  role: 'inside', sources: [], headline: 'H', body: 'B', clipMoment: '', kind: 'video', moreClips: [], alternates: [], flags: { sensitive: false, fanUpload: false }, ...over,
})
const carouselPages: StyledPage[] = [
  page({ role: 'cover', headline: 'The week in tech', useClipOfPage: 2 }),
  page({ headline: 'Muse ships', newsId: 'n1', clip: clip(1), sources: [{ url: 'https://cnn.com/a', title: '', source_name: 'CNN' }] }),
  page({ headline: 'Kimi K3', newsId: 'n2', kind: 'photo', clipNote: 'none', sources: [{ url: 'https://www.techcrunch.com/b', title: '', source_name: '' }, { url: 'https://cnn.com/a2', title: '', source_name: 'cnn' }] }),
  page({ role: 'end', kind: 'text', headline: 'That\'s the week.', body: 'Follow us.' }),
]
const request = (over: Partial<StyledRequest> = {}): StyledRequest => ({
  version: 1, format: 'carousel', stories: ['a', 'b'], pastedUrls: [], subtitles: true, styleName: null, styleRef: 'preset:cream_editorial',
  hold: { videoPages: 3, cents: 165 }, plan: { status: 'approved', pages: carouselPages, dropped: [] }, draftPieceId: 'piece-1', made: [], ...over,
})

beforeEach(() => vi.clearAllMocks())

const STORY_CPL = 'Navin Bidaisee takes a superhuman catch at Warner Park in CPL 2026'

describe('ENG-1344 — a long video page waits for a slot with room for its cut', () => {
  it('keeps the 150 s floor for short pages and grows 4 s a second for long ones', () => {
    expect(videoPageNeedsMs(10)).toBe(150_000)
    expect(videoPageNeedsMs(40)).toBe(220_000)
    expect(videoPageNeedsMs(60)).toBe(300_000)
  })
})

describe('pages and caption', () => {
  it('the cover borrows its story page\'s clip; a photo or text page shows none', () => {
    expect(clipsOfPage(carouselPages, 0).map((c) => c.postUrl)).toEqual([clip(1).postUrl])
    expect(clipsOfPage(carouselPages, 2)).toEqual([])
    expect(clipsOfPage(carouselPages, 3)).toEqual([])
  })

  it('a page is as long as its moment (ENG-1317); a borrowed cover plays a few seconds to a clean break; a reel joins clips up to its length', () => {
    const kit = videoPreset('evolving_reel')
    const cream = videoPreset('cream_editorial')
    expect(clipWindows([clip(1)], 'cover', cream)).toMatchObject([{ startSeconds: 2, endSeconds: 14 }])
    expect(clipWindows([clip(1, { window: { startSeconds: 0, endSeconds: 90 } })], 'inside', { ...cream, pacing: { minSeconds: 5, maxSeconds: 8 } })).toMatchObject([{ startSeconds: 0, endSeconds: 60 }])
    expect(clipWindows([clip(1)], 'cover', cream, true)).toMatchObject([{ startSeconds: 2, endSeconds: 8 }])
    expect(clipWindows([clip(1, { cleanEnds: [5.5, 9, 13] })], 'cover', cream, true)).toMatchObject([{ startSeconds: 2, endSeconds: 5.5 }])
    expect(clipWindows([clip(1, { cleanEnds: [9, 11.5] })], 'cover', cream, true)).toMatchObject([{ startSeconds: 2, endSeconds: 9 }])
    // A reel's clips share 60 s, whatever the style's length (Andre, 14 Oct). The second clip does not
    // fit whole: it ends at its last clean break inside the time left.
    const reelKit = { ...kit, pacing: { minSeconds: 5, maxSeconds: 20 } }
    const long = { window: { startSeconds: 0, endSeconds: 40 } }
    const joined = clipWindows([clip(1, long), clip(2, { ...long, cleanEnds: [12, 19.5, 25] }), clip(3)], 'reel', reelKit)
    expect(joined.map(({ clip: c, ...w }) => [c.postUrl, w])).toEqual([[clip(1).postUrl, { startSeconds: 0, endSeconds: 40 }], [clip(2).postUrl, { startSeconds: 0, endSeconds: 19.5 }]])
    // With no clean break known, a later clip is left out rather than cut mid-sentence.
    expect(clipWindows([clip(1, long), clip(2, long), clip(3)], 'reel', reelKit).map((w) => w.clip.postUrl)).toEqual([clip(1).postUrl])
    // A clip too short to use is skipped, and the next window keeps ITS clip.
    const skipped = clipWindows([clip(1, { window: { startSeconds: 0, endSeconds: 0.5 } }), clip(2)], 'reel', kit)
    expect(skipped.map((w) => w.clip.postUrl)).toEqual([clip(2).postUrl])
  })

  it('ENG-1341 — a highlight reel\'s clips share the operator\'s own limit, never more than 60 s', () => {
    const kit = videoPreset('evolving_reel')
    const moment = (n: number, ends: number[] = []) => clip(n, { window: { startSeconds: 0, endSeconds: 12 }, cleanEnds: ends })
    const thirty = clipWindows([moment(1), moment(2), moment(3, [4])], 'reel', kit, false, 30)
    expect(thirty.map(({ startSeconds, endSeconds }) => [startSeconds, endSeconds])).toEqual([[0, 12], [0, 12], [0, 4]])
    expect(clipWindows([moment(1), moment(2), moment(3)], 'reel', kit, false, 90).length).toBe(3)
    expect(clipWindows(Array.from({ length: 6 }, (_, i) => moment(i + 1)), 'reel', kit, false, 90).length).toBe(5)
  })

  it('a photo page with no picture is drawn without an empty box', () => {
    const kit = videoPreset('cream_editorial')
    expect(kitPageOf(kit, carouselPages[2], false).media).toBeUndefined()
    expect(kitPageOf(kit, carouselPages[1], false).media).toBeDefined()
  })

  it('the caption names every source once and credits who made the video', () => {
    // ENG-1303 — the story is the caption written for the carousel; never one line per slide.
    const caption = styledCaption('carousel', carouselPages, 'Muse ships, and Kimi K3 follows.')
    expect(caption.startsWith('Muse ships, and Kimi K3 follows.\n\nSources:')).toBe(true)
    expect(caption).not.toMatch(/^\d+\. /m)
    // Not written: the cover's words and the first story's, still no list.
    expect(styledCaption('carousel', carouselPages)).not.toMatch(/^\d+\. /m)
    expect(caption).toContain('Sources: CNN, techcrunch.com.')
    expect(caption).toContain('Video: @acct1 on X.')
    expect(videoCredits(carouselPages)).toEqual([{ name: '@acct1', platform: 'x', url: clip(1).postUrl }])
  })
})

describe('approve / turn down', () => {
  const tables = () => ({
    content_outputs: [{ id: 'piece-1', client_workspace_id: 'ws-1', content: { kind: 'styled_video', styled_reel_id: 'reel-1', plan_status: 'awaiting_approval' } }],
    editorial_reels: [{ id: 'reel-1', client_workspace_id: 'ws-1', status: 'queued', chat_stage: 'plan_ready', updated_at: '2026-10-13T00:00:00+00:00', styled: request({ plan: { status: 'ready', pages: carouselPages, dropped: [] } }), chat_charge: { status: 'ok' }, content_output_id: null }],
  })

  it('approving moves the plan to the make step once, naming the person', async () => {
    const t = tables()
    const service = fakeService(t)
    const dispatchMake = vi.fn(async () => ({ started: ['reel-1'] }))
    const first = await approveStyledPlan(service as never, { pieceId: 'piece-1', workspaceId: 'ws-1', actorUserId: 'person-1', dispatchMake })
    expect(first.ok).toBe(true)
    expect(t.editorial_reels[0]).toMatchObject({ chat_stage: 'making', styled: { plan: { status: 'approved' }, approvedBy: 'person-1' } })
    expect(t.content_outputs[0].content).toMatchObject({ plan_status: 'approved' })
    expect(dispatchMake).toHaveBeenCalledWith('reel-1')
    const again = await approveStyledPlan(service as never, { pieceId: 'piece-1', workspaceId: 'ws-1', actorUserId: 'person-1', dispatchMake })
    expect(again).toMatchObject({ ok: false, status: 409 })
  })

  it('refuses a piece of another workspace', async () => {
    const service = fakeService(tables())
    const result = await approveStyledPlan(service as never, { pieceId: 'piece-1', workspaceId: 'ws-2', actorUserId: 'p', dispatchMake: vi.fn() })
    expect(result).toMatchObject({ ok: false, status: 404 })
  })

  it('turning it down fails the row, frees its clips and refunds once', async () => {
    const t = tables()
    const result = await rejectStyledPlan(fakeService(t) as never, { pieceId: 'piece-1', workspaceId: 'ws-1' })
    expect(result.ok).toBe(true)
    expect(t.editorial_reels[0]).toMatchObject({ status: 'failed' })
    expect(m.freePlan).toHaveBeenCalledTimes(1)
    expect(m.refund).toHaveBeenCalledTimes(1)
  })
})

describe('make', () => {
  const tables = (req: StyledRequest) => ({
    content_outputs: [{ id: 'piece-1', client_workspace_id: 'ws-1', content: { kind: 'styled_video' }, review_status: 'draft' }],
    editorial_reels: [{ id: 'reel-1', origin: 'chat', client_workspace_id: 'ws-1', requested_by: 'owner-1', status: 'queued', chat_stage: 'making', styled: req, chat_charge: { status: 'ok', chargedTo: 'pub-1', usageRef: 'dd:1', cents: 165 }, cost_refs: [], content_output_id: null }],
  })
  const made = (index: number, kind: 'video' | 'photo' | 'text') => ({ index, kind, url: `https://s/p${index}`, storagePath: `o/p${index}`, storageProvider: 'supabase', ...(kind === 'video' ? { seconds: 8, posterUrl: `https://s/p${index}-poster.jpg` } : {}), warnings: [] })

  it('makes every page, finishes the piece for review, settles, then gives back the page that ended without a clip', async () => {
    const t = tables(request())
    const makePage = vi.fn(async (_ctx: unknown, index: number) => made(index, carouselPages[index].kind === 'video' ? 'video' : carouselPages[index].kind === 'photo' ? 'photo' : 'text'))
    await makeStyledVideo(fakeService(t) as never, 'reel-1', { makePage: makePage as never })
    expect(makePage).toHaveBeenCalledTimes(4)
    const piece = t.content_outputs[0]
    expect(piece).toMatchObject({ review_status: 'pending_review', video_status: 'completed', video_url: null })
    expect((piece.content as unknown as { pages: unknown[] }).pages).toHaveLength(4)
    expect(piece.content).toMatchObject({ plan_status: 'made', thumbnail_url: 'https://s/p0-poster.jpg', text: expect.stringContaining('Sources: CNN') })
    expect(m.settle).toHaveBeenCalledWith(expect.anything(), 'reel-1', 'piece-1')
    // Held 3 video pages (165¢); made 2 (cover + one story) → 55¢ back, once.
    expect(m.rpc).toHaveBeenCalledWith('refund_usage_difference', expect.objectContaining({ p_amount: 55, p_dedupe_id: 'styled-video-settle:reel-1', p_usage_ref: 'dd:1' }))
    expect(t.editorial_reels[0]).toMatchObject({ status: 'ready' })
    expect(m.refund).not.toHaveBeenCalled()
  })

  it('ENG-1440 — a one-video carousel planned one slide short of its hold (a repeat dropped) gives that slide\'s 55¢ back through the same settle', async () => {
    const slides = Array.from({ length: 5 }, (_, i) => page({ role: i === 0 ? 'cover' : 'inside', headline: `S${i}`, clip: clip(1, { window: { startSeconds: i * 7, endSeconds: i * 7 + 6 } }) }))
    const t = tables(request({ stories: [], hold: { videoPages: 6, cents: 330 }, plan: { status: 'approved', pages: slides, dropped: [] } }))
    t.editorial_reels[0].chat_charge = { status: 'ok', chargedTo: 'pub-1', usageRef: 'dd:1', cents: 330 }
    const makePage = vi.fn(async (_ctx: unknown, index: number) => made(index, 'video'))
    await makeStyledVideo(fakeService(t) as never, 'reel-1', { makePage: makePage as never })
    expect(makePage).toHaveBeenCalledTimes(5)
    expect(m.rpc).toHaveBeenCalledWith('refund_usage_difference', expect.objectContaining({ p_amount: 55, p_dedupe_id: 'styled-video-settle:reel-1' }))
    expect(m.refund).not.toHaveBeenCalled()
  })

  it('carries on where an earlier slot stopped', async () => {
    const t = tables(request({ made: [made(0, 'video'), made(1, 'video')] }))
    const makePage = vi.fn(async (_ctx: unknown, index: number) => made(index, index === 2 ? 'photo' : 'text'))
    await makeStyledVideo(fakeService(t) as never, 'reel-1', { makePage: makePage as never })
    expect(makePage.mock.calls.map((c) => c[1])).toEqual([2, 3])
  })

  it('a page that fails fails the video: made pages and clips freed, the draft cannot post, the hold refunded', async () => {
    const t = tables(request())
    const makePage = vi.fn(async (_ctx: unknown, index: number) => { if (index === 1) throw new Error('ffmpeg broke'); return made(index, 'video') })
    await makeStyledVideo(fakeService(t) as never, 'reel-1', { makePage: makePage as never })
    expect(t.editorial_reels[0]).toMatchObject({ status: 'failed' })
    expect(t.content_outputs[0]).toMatchObject({ video_status: 'failed', content: { plan_status: 'failed', pages: [] } })
    expect(m.freePlan).toHaveBeenCalled()
    expect(m.refund).toHaveBeenCalledTimes(1)
    expect(m.settle).not.toHaveBeenCalled()
  })

  it('a draft deleted while it was made is not charged: the video fails and is refunded', async () => {
    const t = tables(request())
    t.content_outputs = []
    const makePage = vi.fn(async (_ctx: unknown, index: number) => made(index, 'text'))
    await makeStyledVideo(fakeService(t) as never, 'reel-1', { makePage: makePage as never })
    expect(m.settle).not.toHaveBeenCalled()
    expect(m.refund).toHaveBeenCalledTimes(1)
    expect(t.editorial_reels[0]).toMatchObject({ status: 'failed' })
  })

  it('never makes a plan no person approved', async () => {
    const t = tables(request({ plan: { status: 'ready', pages: carouselPages, dropped: [] } }))
    const makePage = vi.fn()
    await makeStyledVideo(fakeService(t) as never, 'reel-1', { makePage: makePage as never })
    expect(makePage).not.toHaveBeenCalled()
    expect(t.editorial_reels[0]).toMatchObject({ status: 'failed' })
  })
})

describe.skipIf(!E2E || !existsSync(path.join(E2E ?? '', 'race1080.mp4')))('make pages with real clips', () => {
  const branding = { colors: { groundHex: '#000000', accentHex: '#d7141a', inkHex: '#ffffff' }, logo: null }
  const ctxFor = async (req: StyledRequest, kitId: Parameters<typeof videoPreset>[0], id = 'e2e') => {
    const { workDir } = { workDir: path.join(E2E!, 'out', 'work') }
    mkdirSync(workDir, { recursive: true })
    const uploads: string[] = []
    const service = {
      // The plan keeps research's news_id: a lookup by the numeric id finds no photo.
      from: () => ({ select: () => ({ eq: (column: string) => ({ maybeSingle: async () => ({ data: column === 'news_id' ? { image_scrape_url: 'https://example.com/a.jpg' } : null, error: null }) }) }) }),
      storage: { from: () => ({ upload: async (p: string, bytes: Buffer) => { writeFileSync(path.join(E2E!, 'out', path.basename(p)), bytes); uploads.push(p); return { error: null } } }) },
    }
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
    return { service, row: { id, requested_by: 'owner', client_workspace_id: 'ws' }, request: req, kit: videoPreset(kitId), colours: { accent: '#d7141a', ground: '#000000', ink: '#ffffff' }, branding, brandName: 'Torchlight 10', costRefs: [], workDir, timeLeft: () => 250_000 }
  }

  it('cream editorial carousel: a video cover, a story page with a clip, a photo page and an end card', async () => {
    const race = clip(1, { storagePath: 'race1080.mp4', window: { startSeconds: 20, endSeconds: 30 }, clean: { x: 0.17, y: 0.05, width: 0.83, height: 0.81 }, focus: { x: 0.55, y: 0.5 } })
    const pages: StyledPage[] = [
      page({ role: 'cover', headline: 'The five tech stories that mattered this week', highlight: 'this week', dek: 'Muse, Kimi and more', useClipOfPage: 2 }),
      page({ headline: 'Verstappen wins in Austin', body: 'He led every lap.', stat: '12 OCT', clip: race }),
      page({ headline: 'Kimi K3 tops the coding charts', body: 'Moonshot\'s new model beat the field.', kind: 'photo', newsId: 'n2' }),
      page({ role: 'end', kind: 'text', headline: 'That\'s the week.', body: 'Follow Torchlight 10 for more.' }),
    ]
    const ctx = await ctxFor(request({ plan: { status: 'approved', pages, dropped: [] } }), 'cream_editorial')
    const results = []
    for (const index of [0, 1, 2, 3]) results.push(await makePage(ctx as never, index))
    expect(results.map((r) => r.kind)).toEqual(['video', 'video', 'photo', 'text'])
    expect(results[0].seconds).toBeCloseTo(6, 0)
    expect(results[1].seconds).toBeCloseTo(10, 0)
  }, 240_000)

  it('A47 News reel: the story photo on top, the interview clip below with subtitles', async () => {
    const senra = clip(2, { storagePath: 'senra_agent.mp4', width: 1920, height: 1080, window: { startSeconds: 0, endSeconds: 13 } })
    const pages = [page({ role: 'reel', headline: 'Meta\'s AI chief: Muse is not a chatbot', body: 'It runs agents.', newsId: 'n1', clip: senra })]
    const ctx = await ctxFor(request({ format: 'reel', plan: { status: 'approved', pages, dropped: [] } }), 'a47_reel', 'e2e-reel')
    const result = await makePage(ctx as never, 0)
    expect(result.kind).toBe('video')
    expect(result.seconds).toBeCloseTo(13, 0)
  }, 240_000)
})

describe('ENG-1279 — photos from outside a story\'s sources are credited', () => {
  it('names the outlet of a photo the desk found, once; never a photo from the story\'s own sources', () => {
    const page = (photoUrl: string, sourceUrl: string, kind: 'photo' | 'video' = 'photo') => ({ role: 'inside', kind, headline: 'h', body: '', sources: [{ url: sourceUrl, title: 't', source_name: 'Own' }], moreClips: [], alternates: [], flags: { sensitive: false, fanUpload: false }, photo: { url: photoUrl, sourceUrl: photoUrl.replace(/\/[^/]+$/, '/a'), shows: '' } }) as never
    expect(photosLine([page('https://gulfnews.com/p.jpg', 'https://thenational.ae/x'), page('https://gulfnews.com/q.jpg', 'https://reuters.com/y'), page('https://reuters.com/r.jpg', 'https://reuters.com/z')])).toBe('Photos: gulfnews.com.')
    expect(photosLine([page('https://reuters.com/r.jpg', 'https://reuters.com/z')])).toBeNull()
  })
})

describe('ENG-1601 — what the research could not confirm is for the reviewer, never the caption', () => {
  const CPL = 'https://x.com/CPL/status/2112884136549757363'
  const crictracker = { url: 'https://www.crictracker.com/cricket-players/navin-bidaisee/news/', title: '', source_name: 'crictracker.com', published_date: '2026-10-10' }
  const reelPage = page({
    role: 'reel', newsId: 'n1', headline: 'Bidaisee catch ends de Kock’s hundred',
    body: 'Navin Bidaisee took a stunning catch to dismiss Quinton de Kock after he reached a hundred in the CPL.',
    reviewNote: 'The available report does not confirm the venue or how the catch was taken.',
    clip: clip(1, { postUrl: CPL, account: '@CPL' }), sources: [crictracker],
  })
  const tables = (req: StyledRequest) => ({
    content_outputs: [{ id: 'piece-1', client_workspace_id: 'ws-1', content: { kind: 'styled_video' }, review_status: 'draft' }],
    editorial_reels: [{ id: 'reel-1', origin: 'chat', client_workspace_id: 'ws-1', requested_by: 'owner-1', status: 'queued', chat_stage: 'making', styled: req, chat_charge: { status: 'ok', chargedTo: 'pub-1', usageRef: 'dd:1', cents: 55 }, cost_refs: [], content_output_id: null }],
  })

  it('the finished reel lists the note and the clip\'s date gap for review; its caption carries neither', async () => {
    const t = tables(request({ format: 'reel', styleRef: 'preset:a47_reel', stories: [STORY_CPL], pastedUrls: [CPL], hold: { videoPages: 1, cents: 55 }, plan: { status: 'approved', pages: [reelPage], dropped: [] } }))
    await makeStyledVideo(fakeService(t) as never, 'reel-1', { makePage: (async (_ctx: unknown, index: number) => ({ index, kind: 'video', url: 'https://s/p0', storagePath: 'o/p0', storageProvider: 'supabase', seconds: 25, posterUrl: 'https://s/p0-poster.jpg', warnings: [] })) as never })
    const content = t.content_outputs[0].content as unknown as { text: string; warnings: string[] }
    expect(content.warnings).toEqual([
      'The available report does not confirm the venue or how the catch was taken.',
      'The clip was posted on 21 Oct, but the closest source its words come from is dated 10 Oct: check the clip shows this same story before approving.',
    ])
    expect(content.text).toMatch(/^Bidaisee catch ends de Kock’s hundred\n\nNavin Bidaisee took a stunning catch/)
    expect(content.text).not.toMatch(/does not confirm|posted on/)
  })

  it('ENG-1936 — the reel names where its chosen cover frame is, so the post uses that frame (none when the poster was blind)', async () => {
    const req = () => request({ format: 'reel', styleRef: 'preset:a47_reel', stories: [STORY_CPL], pastedUrls: [CPL], hold: { videoPages: 1, cents: 55 }, plan: { status: 'approved', pages: [reelPage], dropped: [] } })
    const page0 = { index: 0, kind: 'video', url: 'https://s/p0', storagePath: 'o/p0', storageProvider: 'supabase', seconds: 25, posterUrl: 'https://s/p0-poster.jpg', warnings: [] }
    const t = tables(req())
    await makeStyledVideo(fakeService(t) as never, 'reel-1', { makePage: (async () => ({ ...page0, posterSeconds: 11.5 })) as never })
    expect(t.content_outputs[0].content).toMatchObject({ thumbnail_url: 'https://s/p0-poster.jpg', cover_seconds: 11.5 })
    const blind = tables(req())
    await makeStyledVideo(fakeService(blind) as never, 'reel-1', { makePage: (async () => page0) as never })
    expect(blind.content_outputs[0].content).not.toHaveProperty('cover_seconds')
  })
})

describe('ENG-1667 — a morning reel story\'s video carousel of its one clip takes the reel\'s class', () => {
  // 25 Oct, A47 social posts: @eusimonahapciuc's clip, its only source her own post (social).
  const CLIP = 'https://www.instagram.com/p/DezkCi_scAh/'
  const post = { url: CLIP, title: '', source_name: '@eusimonahapciuc' }
  const slides = Array.from({ length: 3 }, (_, i) => page({ role: i === 0 ? 'cover' : 'inside', headline: `S${i}`, clip: clip(1, { postUrl: CLIP, platform: 'instagram', account: '@eusimonahapciuc', window: { startSeconds: i * 7, endSeconds: i * 7 + 6 } }), sources: [post] }))
  const momentsReq = () => request({ stories: [], pastedUrls: [CLIP], moments: { url: CLIP, slides: 3, subtitles: [] }, hold: { videoPages: 3, cents: 165 }, plan: { status: 'approved', pages: slides, dropped: [] } })
  const made = async (_ctx: unknown, index: number) => ({ index, kind: 'video' as const, url: `https://s/p${index}`, storagePath: `o/p${index}`, storageProvider: 'supabase', seconds: 6, posterUrl: `https://s/p${index}-poster.jpg`, warnings: [] })
  const tables = (over: { chatRequest?: Row | null; item?: Row | null; reelClass?: string } = {}) => ({
    content_outputs: [
      { id: 'piece-1', client_workspace_id: 'ws-1', content: { kind: 'styled_video' }, review_status: 'draft' },
      { id: 'reel-piece', client_workspace_id: 'ws-1', content_class: over.reelClass ?? 'creative', review_status: 'approved' },
    ],
    editorial_reels: [{ id: 'reel-1', origin: 'chat', client_workspace_id: 'ws-1', requested_by: 'owner-1', status: 'queued', chat_stage: 'making', styled: momentsReq(), chat_charge: { status: 'ok', chargedTo: 'pub-1', usageRef: 'dd:1', cents: 165 }, cost_refs: [], content_output_id: null, chat_request: over.chatRequest === undefined ? { story: 'Getting lost in Dubai Mall', postUrl: CLIP, morningItemId: 'item-1' } : over.chatRequest }],
    daily_plan_items: over.item === null ? [] : [{ id: 'item-1', client_workspace_id: 'ws-1', format: 'clip_reel', format_delivered: null, content_output_id: 'reel-piece', material: { video_carousel: { styled_reel_id: 'reel-1', started_at: '2026-10-25T04:42:04Z' } }, ...over.item }],
  })
  const classOf = (t: ReturnType<typeof tables>) => t.content_outputs.find((r) => r.id === 'piece-1')?.content_class

  it('both ends name each other: the carousel is creative like its reel, so it can publish once approved', async () => {
    const t = tables()
    await makeStyledVideo(fakeService(t) as never, 'reel-1', { makePage: made as never })
    expect(classOf(t)).toBe('creative')
    // The same pages without the morning link stay as before (only a post as source: blocked).
    expect(styledContentClass(momentsReq(), slides, [post])).toBe('factual_unverified')
  })

  it('a reel whose class is not creative lends nothing: the carousel\'s own rule applies', async () => {
    const t = tables({ reelClass: 'factual' })
    await makeStyledVideo(fakeService(t) as never, 'reel-1', { makePage: made as never })
    expect(classOf(t)).toBe('factual_unverified')
  })

  it('research found an outside source: it stays factual and keeps its sources (review of #2042)', async () => {
    const reuters = { url: 'https://www.reuters.com/dubai-mall-visitors', title: '', source_name: 'Reuters' }
    const t = tables()
    const req = t.editorial_reels[0].styled as StyledRequest
    req.plan.pages = req.plan.pages.map((p, i) => (i === 1 ? { ...p, sources: [post, reuters] } : p))
    await makeStyledVideo(fakeService(t) as never, 'reel-1', { makePage: made as never })
    const piece = t.content_outputs.find((r) => r.id === 'piece-1') as Row
    expect(piece.content_class).toBe('factual')
    expect(piece.sources).toEqual([post, reuters])
    expect(styledContentClass(req, req.plan.pages, [post, reuters], 'creative')).toBe('factual')
  })

  it('a read that fails leaves it blocked, with a warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const t = tables()
    const service = fakeService(t) as never as { from: (table: string) => unknown }
    const from = service.from
    service.from = (table: string) => {
      if (table !== 'daily_plan_items') return from(table)
      const chain: Record<string, unknown> = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: null, error: { message: 'down' } }) }
      return chain
    }
    await makeStyledVideo(service as never, 'reel-1', { makePage: made as never })
    expect(classOf(t)).toBe('factual_unverified')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('ENG-1667'), expect.objectContaining({ reelId: 'reel-1', pieceId: 'piece-1' }))
    warn.mockRestore()
  })

  it.each([
    ['a chat-made carousel (no morning item)', { chatRequest: { story: 'x', postUrl: CLIP } }],
    ['an item that names another request', { item: { material: { video_carousel: { styled_reel_id: 'reel-2' } } } }],
    ['an item in another workspace', { item: { client_workspace_id: 'ws-2' } }],
    ['an item that is not a reel story', { item: { format: 'carousel' } }],
    ['an item that is gone', { item: null }],
  ])('%s keeps the existing rule', async (_label, over) => {
    const t = tables(over as never)
    await makeStyledVideo(fakeService(t) as never, 'reel-1', { makePage: made as never })
    expect(classOf(t)).toBe('factual_unverified')
  })
})

describe('ENG-1383 — a highlight reel of the operator\'s own pasted video', () => {
  const X = 'https://x.com/cb_doge/status/2110915288296575280'
  const xSource = { url: X, title: 'Here’s the full Tesla Roadster unveiling event.', source_name: '@cb_doge' }
  const pastedClip = clip(1, { postUrl: X, account: '@cb_doge' })
  const reelPage = (over: Partial<StyledPage> = {}) => page({ role: 'reel', headline: 'Tesla Roadster event shows hovering vehicle', body: 'Elon Musk says flying cars are real.', clip: pastedClip, sources: [xSource], ...over })
  // As make_reel records "create a highlight reel from this video: <X link>" (ENG-1380).
  const highlight = (over: Partial<StyledRequest> = {}, pages = [reelPage()]) => request({ format: 'reel', stories: [], pastedUrls: [X], findVideo: "Highlight reel from the operator's linked X video", hold: { videoPages: 1, cents: 55 }, plan: { status: 'approved', pages, dropped: [] }, ...over })
  const tables = (req: StyledRequest) => ({
    content_outputs: [{ id: 'piece-1', client_workspace_id: 'ws-1', content: { kind: 'styled_video' }, review_status: 'draft' }],
    editorial_reels: [{ id: 'reel-1', origin: 'chat', client_workspace_id: 'ws-1', requested_by: 'owner-1', status: 'queued', chat_stage: 'making', styled: req, chat_charge: { status: 'ok', chargedTo: 'pub-1', usageRef: 'dd:1', cents: 55 }, cost_refs: [], content_output_id: null }],
  })
  const madeReel = async (_ctx: unknown, index: number) => ({ index, kind: 'video' as const, url: 'https://s/p0', storagePath: 'o/p0', storageProvider: 'supabase', seconds: 20, posterUrl: 'https://s/p0-poster.jpg', warnings: [] })

  it('no independent source: the piece is pasted_video, its only source the video, the caption flagged', async () => {
    const t = tables(highlight())
    await makeStyledVideo(fakeService(t) as never, 'reel-1', { makePage: madeReel as never })
    const piece = t.content_outputs[0] as Record<string, unknown>
    expect(piece).toMatchObject({ content_class: 'pasted_video', sources: [xSource], review_status: 'pending_review' })
    expect((piece.content as { text: string }).text).toMatch(/\n\nFrom @cb_doge's own footage\.$/)
  })

  it('research found verified sources: they ship as today (factual, no flag)', async () => {
    const reuters = { url: 'https://reuters.com/tesla-roadster', title: '', source_name: 'Reuters' }
    const t = tables(highlight({}, [reelPage({ sources: [xSource, reuters] })]))
    await makeStyledVideo(fakeService(t) as never, 'reel-1', { makePage: madeReel as never })
    const piece = t.content_outputs[0] as Record<string, unknown>
    expect(piece.content_class).toBe('factual')
    expect((piece.content as { text: string }).text).not.toContain('own footage')
  })

  it('a news reel, a searched clip or a carousel with only a post as its source stays factual_unverified', () => {
    const searchedClip = clip(7, { postUrl: 'https://x.com/someone/status/7', account: '@someone' })
    const searchedSource = { url: 'https://x.com/someone/status/7', title: '', source_name: '@someone' }
    // A researched news reel whose clip was found by search.
    const news = highlight({ findVideo: undefined, pastedUrls: [], stories: ['Tesla unveils the Roadster'] }, [reelPage({ clip: searchedClip, sources: [searchedSource] })])
    expect(styledContentClass(news, news.plan.pages, [searchedSource])).toBe('factual_unverified')
    // "Find that video and make a highlight reel": searched for, not pasted.
    const found = highlight({ pastedUrls: [] }, [reelPage({ clip: searchedClip, sources: [searchedSource] })])
    expect(styledContentClass(found, found.plan.pages, [searchedSource])).toBe('factual_unverified')
    // A news reel with the operator's clip as footage (no findVideo: the story was researched).
    const newsWithClip = highlight({ findVideo: undefined, stories: ['Tesla unveils the Roadster'] })
    expect(styledContentClass(newsWithClip, newsWithClip.plan.pages, [xSource])).toBe('factual_unverified')
    // A carousel of moments from the pasted video.
    const slides = highlight({ format: 'carousel', findVideo: undefined, moments: { url: X, slides: 6, subtitles: [] } })
    expect(styledContentClass(slides, slides.plan.pages, [xSource])).toBe('factual_unverified')
    // A pasted video whose clip was swapped for another account's.
    const swapped = highlight({}, [reelPage({ clip: searchedClip })])
    expect(styledContentClass(swapped, swapped.plan.pages, [xSource])).toBe('factual_unverified')
    expect(pastedVideoIsTheSource(swapped, swapped.plan.pages)).toBe(false)
    // ENG-1617 — but a clean copy of the pasted video, credited to an earlier poster, is still that video.
    const cleanCopy = highlight({}, [reelPage({ clip: { ...searchedClip, picked: { postUrl: X, platform: 'x', account: '@cb_doge' } } })])
    expect(pastedVideoIsTheSource(cleanCopy, cleanCopy.plan.pages)).toBe(true)
  })

  it('ENG-1341 — a highlight reel cut from the pasted video\'s moments is the same case; a one-video carousel is not', () => {
    const moments = { url: X, slides: 5, subtitles: [], highlight: { maxSeconds: 60 } }
    const second = clip(2, { postUrl: X, account: '@cb_doge' })
    const reel = highlight({ moments }, [reelPage({ moreClips: [second, second] })])
    expect(pastedVideoIsTheSource(reel, reel.plan.pages)).toBe(true)
    expect(styledContentClass(reel, reel.plan.pages, [xSource])).toBe('pasted_video')
    // A video found by search is not theirs: it stays unverified (review of ENG-1341).
    const found = highlight({ moments: { ...moments, find: 'Tesla Roadster event' } }, [reelPage()])
    expect(pastedVideoIsTheSource(found, found.plan.pages)).toBe(false)
    // …also once a found long X video went on as one moment (its moments dropped).
    const foundLongX = highlight({ foundUrl: X }, [reelPage()])
    expect(pastedVideoIsTheSource(foundLongX, foundLongX.plan.pages)).toBe(false)
    const { highlight: _h, ...carousel } = moments
    const slides = highlight({ moments: carousel })
    expect(pastedVideoIsTheSource(slides, slides.plan.pages)).toBe(false)
  })

  it('a pasted YouTube talk is the same case; another YouTube video is not', () => {
    const talk = 'https://www.youtube.com/watch?v=abcdefghijk'
    const ytSource = { url: talk, title: 'Garry Tan at YC', source_name: '@ycombinator' }
    const ytClip = clip(9, { postUrl: talk, platform: 'youtube', account: '@ycombinator' })
    const yt = highlight({ pastedUrls: [talk] }, [reelPage({ clip: ytClip, sources: [ytSource] })])
    expect(styledContentClass(yt, yt.plan.pages, [ytSource])).toBe('pasted_video')
    const other = clip(10, { postUrl: 'https://www.youtube.com/watch?v=zzzzzzzzzzz', platform: 'youtube' })
    expect(pastedVideoIsTheSource(yt, [reelPage({ clip: other, sources: [ytSource] })])).toBe(false)
  })

  it('the marker cannot come from a request field: a forged flag on a news reel is dropped and ignored', async () => {
    const searchedSource = { url: 'https://x.com/someone/status/7', title: '', source_name: '@someone' }
    const forged = { ...highlight({ findVideo: undefined, pastedUrls: [], stories: ['Tesla unveils the Roadster'] }, [reelPage({ clip: clip(7, { postUrl: searchedSource.url }), sources: [searchedSource] })]), pastedVideoSource: true, contentClass: 'pasted_video', content_class: 'pasted_video' }
    const read = readStyledRequest(forged)!
    expect(read).not.toHaveProperty('pastedVideoSource')
    expect(read).not.toHaveProperty('content_class')
    const t = tables(forged as never)
    await makeStyledVideo(fakeService(t) as never, 'reel-1', { makePage: madeReel as never })
    expect(t.content_outputs[0]).toMatchObject({ content_class: 'factual_unverified' })
    expect(((t.content_outputs[0] as Record<string, unknown>).content as { text: string }).text).not.toContain('own footage')
  })

  it('ENG-1633 — the finished reel says whether its line under the headline went on', async () => {
    const news = highlight({ findVideo: undefined, pastedUrls: [], stories: ['Tesla unveils the Roadster'] })
    const pagesOf = (t: ReturnType<typeof tables>) => ((t.content_outputs[0] as Record<string, unknown>).content as { pages: Array<Record<string, unknown>> }).pages
    const on = tables(news)
    await makeStyledVideo(fakeService(on) as never, 'reel-1', { makePage: (async (c: unknown, i: number) => ({ ...(await madeReel(c, i)), contextShown: true })) as never })
    expect(pagesOf(on)[0].context).toEqual({ line: 'Elon Musk says flying cars are real.', shown: true })
    const off = tables(news)
    await makeStyledVideo(fakeService(off) as never, 'reel-1', { makePage: (async (c: unknown, i: number) => ({ ...(await madeReel(c, i)), contextShown: false })) as never })
    expect(pagesOf(off)[0].context).toEqual({ line: 'Elon Musk says flying cars are real.', shown: false })
    // No line was offered (a highlight reel, a page made before ENG-1625): nothing is said.
    const none = tables(news)
    await makeStyledVideo(fakeService(none) as never, 'reel-1', { makePage: madeReel as never })
    expect(pagesOf(none)[0]).not.toHaveProperty('context')
  })
})

describe('ENG-1625 — a styled reel\'s line under the headline', () => {
  const page = (role: 'reel' | 'inside', body: string) => ({ role, headline: 'Firefighter does bar tricks on the beach', body, sources: [], clipMoment: '', kind: 'video', moreClips: [], alternates: [], flags: { sensitive: false, fanUpload: false } }) as never
  it('a reel shows its body\'s first sentence when it is short; a carousel page and a long sentence show none', () => {
    expect(pageText(page('reel', 'He trains there before his shifts. The beach is in Abu Dhabi.'), 0, 1, 'T10').context).toBe('He trains there before his shifts.')
    expect(pageText(page('inside', 'He trains there before his shifts.'), 0, 1, 'T10').context).toBeUndefined()
    expect(pageText(page('reel', 'He has been training on the public bars of the beach every morning before his shift for several years.'), 0, 1, 'T10').context).toBeUndefined()
    expect(pageText(page('reel', ''), 0, 1, 'T10').context).toBeUndefined()
  })
})

describe('ENG-1625 review — which sentence goes on a styled reel', () => {
  const page = (body: string) => ({ role: 'reel', headline: 'H', body, sources: [], clipMoment: '', kind: 'video', moreClips: [], alternates: [], flags: { sensitive: false, fanUpload: false } }) as never
  it('never cuts at an abbreviation or initials; a highlight reel shows no line', () => {
    expect(pageText(page('U.S. forces struck a base. More later.'), 0, 1, 'T10').context).toBe('U.S. forces struck a base.')
    expect(pageText(page('Mr. Trump met him in Doha. Then he left.'), 0, 1, 'T10').context).toBe('Mr. Trump met him in Doha.')
    expect(pageText(page('He scored his No. 1 goal. The crowd cheered.'), 0, 1, 'T10').context).toBe('He scored his No. 1 goal.')
    expect(pageText(page('Short. Then a much longer second sentence.'), 0, 1, 'T10').context).toBeUndefined()
    expect(pageText(page('He trains there before his shifts.'), 0, 1, 'T10', { highlightReel: true }).context).toBeUndefined()
  })
})
