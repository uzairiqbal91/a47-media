// @vitest-environment node
/**
 * ENG-1032 / ENG-1041 / ENG-1040 — the morning video pipeline's rules, each one settled on 5 Oct:
 * the $2 cap from RECORDED costs, an unknown cost never read as zero, a silent clip skipped, a failed
 * download retried once, a sharp cover picked by measurement.
 */
import sharp from 'sharp'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { coverSampleTimes, scoreFrame } from '../reel-cover'

/* ───────────── cover ───────────── */

describe('the cover frame (ENG-1040)', () => {
  it('samples only inside the reel, never its first or last half second', () => {
    const times = coverSampleTimes(20)
    expect(times).toHaveLength(8)
    expect(Math.min(...times)).toBeGreaterThanOrEqual(0.5)
    expect(Math.max(...times)).toBeLessThanOrEqual(19.5)
  })

  it('scores a sharp frame above a blurred copy of it, and calls a flat frame flat', async () => {
    const checker = await sharp(Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="270" height="480">${Array.from({ length: 12 }, (_, i) => `<rect x="${(i % 4) * 68}" y="${Math.floor(i / 4) * 160}" width="34" height="80" fill="#fff"/>`).join('')}<rect width="270" height="480" fill="none"/></svg>`,
    )).flatten({ background: '#000' }).png().toBuffer()
    const blurred = await sharp(checker).blur(6).png().toBuffer()
    const flat = await sharp({ create: { width: 270, height: 480, channels: 3, background: '#111111' } }).png().toBuffer()
    const [sharpScore, blurScore, flatScore] = await Promise.all([scoreFrame(checker), scoreFrame(blurred), scoreFrame(flat)])
    expect(sharpScore.sharpness).toBeGreaterThan(blurScore.sharpness)
    expect(flatScore.flat).toBe(true)
    expect(sharpScore.flat).toBe(false)
  })
})

/* ───────────── prepareReel ───────────── */

const mocks = vi.hoisted(() => ({
  claim: vi.fn(),
  update: vi.fn(async (..._args: unknown[]): Promise<void> => undefined),
  spend: vi.fn(async () => ({ totalUsd: 0, fromLedgerUsd: 0, reportedUsd: 0, unknownCalls: 0 })),
  acquire: vi.fn(),
  probe: vi.fn(),
  watch: vi.fn(),
  copy: vi.fn(),
  render: vi.fn(),
  cover: vi.fn(async () => ({ seconds: 3.2, png: Buffer.from('png'), sharpness: 900 })),
  store: vi.fn(async () => ({ videoUrl: 'https://cdn/reel.mp4', thumbnailUrl: 'https://cdn/cover.png', storagePath: 'p', storageProvider: 's', thumbnailPath: 't' })),
  create: vi.fn(async () => ({ ok: true, contentOutputId: 'out-9', runId: 'run-9' })),
  remove: vi.fn(async () => ({ ok: true })),
  updateOutput: vi.fn(async () => ({ ok: true })),
  keep: vi.fn(async () => ({ videoUrl: 'https://cdn/src.mp4', storagePath: 'o/src.mp4', storageProvider: 'supabase' })),
  del: vi.fn(async (..._a: unknown[]) => undefined),
  frame: vi.fn(async (..._a: unknown[]): Promise<Buffer | null> => Buffer.from('frame')),
  // ENG-1177 — the checked clean-up runs on every fresh cover; by default it finds nothing to clean.
  clean: vi.fn(async (..._a: unknown[]): Promise<Record<string, unknown>> => ({ png: null, note: null, attemptCosts: [], attempts: 0 })),
}))
vi.mock('../reel-cover-clean', async (orig) => ({ ...(await orig<typeof import('../reel-cover-clean')>()), cleanCheckedCover: mocks.clean, stillToClip: vi.fn(async () => undefined) }))
const candidateRow = vi.hoisted(() => ({ value: null as Record<string, unknown> | null }))
const cropMock = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => undefined))
/** ENG-1176 — a montage's other clips, by candidate id. */
const memberRows = vi.hoisted(() => ({ value: {} as Record<string, Record<string, unknown>> }))
const joinMock = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => undefined))
vi.mock('../montage', async (orig) => ({ ...(await orig<typeof import('../montage')>()), joinMontage: joinMock }))
const styleMock = vi.hoisted(() => ({ resolve: null as null | ((...a: unknown[]) => Promise<unknown>) }))
vi.mock('../reel-style-store', async (orig) => {
  const actual = await orig<typeof import('../reel-style-store')>()
  return { ...actual, resolveReelStyle: (...a: unknown[]) => (styleMock.resolve ? styleMock.resolve(...a) : (actual.resolveReelStyle as (...x: unknown[]) => Promise<unknown>)(...a)) }
})
vi.mock('../clean-copy', async (orig) => ({ ...(await orig<typeof import('../clean-copy')>()), cropClip: cropMock }))
vi.mock('../candidate-store', async (orig) => ({ ...(await orig<typeof import('../candidate-store')>()), getCandidate: async (_s: unknown, id: string) => memberRows.value[id] ?? candidateRow.value }))
const dispatchMock = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => ({ started: [] as string[], failed: [] as string[] })))
vi.mock('../reel-dispatch', async (orig) => ({ ...(await orig<typeof import('../reel-dispatch')>()), dispatchReelPrep: dispatchMock }))
vi.mock('../reel-store', async (orig) => ({ ...(await orig<typeof import('../reel-store')>()), claimReel: mocks.claim, updateReel: mocks.update }))
const chatMocks = vi.hoisted(() => ({ claim: vi.fn(), refund: vi.fn(async (..._a: unknown[]) => undefined), settle: vi.fn(async (..._a: unknown[]) => undefined) }))
vi.mock('../chat-reel-store', () => ({ claimChatReelForMake: chatMocks.claim, refundChatReel: chatMocks.refund, settleChatReelCharge: chatMocks.settle }))
vi.mock('../video-budget', async (orig) => ({ ...(await orig<typeof import('../video-budget')>()), videoSpendForDay: mocks.spend }))
const classified = vi.hoisted(() => [] as string[])
vi.mock('@/lib/ingest/social-post-media', () => { const classify = (url?: string) => { classified.push(url ?? ''); return { ok: true, platform: 'instagram', url: 'https://www.instagram.com/reel/x/' } }; return { classifyWatchUrl: classify, classifyReelSourceUrl: classify, acquireSocialVideo: mocks.acquire } })
vi.mock('../compose-seventy-thirty', async (orig) => ({ ...(await orig<typeof import('../compose-seventy-thirty')>()), probeMedia: mocks.probe, extractClipFrame: mocks.frame }))
vi.mock('../reel-watch', async (orig) => ({ ...(await orig<typeof import('../reel-watch')>()), watchReel: mocks.watch }))
vi.mock('../reel-copy', () => ({ writeReelCopy: mocks.copy }))
vi.mock('../render-brand-reel', () => ({ renderBrandReel: mocks.render }))
const kitRender = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => ({ seconds: 24, warnings: [] as string[], drawn: {} })))
vi.mock('../kit-video-page', () => ({ renderKitVideoPage: kitRender }))
const subtitleMock = vi.hoisted(() => vi.fn(async (..._a: unknown[]): Promise<Record<string, unknown>> => ({ ok: true, words: [{ text: 'Hello', start: 0.4, end: 0.8 }], costs: [{ provider: 'fal', externalId: 'sub-1', costUsd: 0.002, recorded: true }] })))
vi.mock('../reel-subtitles', async (orig) => ({ ...(await orig<typeof import('../reel-subtitles')>()), transcribeReelWindow: subtitleMock }))
vi.mock('../reel-cover', async (orig) => ({ ...(await orig<typeof import('../reel-cover')>()), pickCoverFrame: mocks.cover }))
vi.mock('../store-reel', () => ({ storeClipReel: mocks.store, deleteStoredReel: mocks.remove }))
vi.mock('../create-reel-output', () => ({ createClipReelContentOutput: mocks.create, updateClipReelContentOutput: mocks.updateOutput }))
vi.mock('@/lib/storage/upload-video', () => ({ uploadVideoToStorage: mocks.keep, deleteVideoFromStorage: mocks.del }))
// ENG-1230 — a file's size on disk, by path (1234 bytes unless a test says otherwise).
const fileSizes = vi.hoisted(() => new Map<string, number>())
vi.mock('node:fs/promises', async (orig) => ({ ...(await orig<typeof import('node:fs/promises')>()), readFile: async () => Buffer.from('mp4'), stat: async (p: unknown) => ({ size: fileSizes.get(String(p)) ?? [...fileSizes].find(([k]) => String(p).endsWith(k))?.[1] ?? 1234 }) }))
const shrinkMock = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => undefined))
vi.mock('../keep-source', async (orig) => ({ ...(await orig<typeof import('../keep-source')>()), shrinkForKeeping: shrinkMock }))
vi.mock('../reel-brand', async (orig) => ({
  ...(await orig<typeof import('../reel-brand')>()),
  loadReelBranding: async () => ({ colors: { groundHex: '#000', accentHex: '#f00', inkHex: '#fff' }, fontSource: 'template_default', logo: null, logoSource: 'none' }),
}))
vi.mock('@/lib/brand/brand-identity', () => ({ loadBrandIdentity: async () => ({ lensVoiceBrief: 'Warm.', guidelines: null }) }))

// ENG-1144 — who pays for the reel. Default: it may run; one test pauses it.
const usage = vi.hoisted(() => ({
  gate: { run: true, billing: null } as Record<string, unknown>,
  charge: vi.fn(async () => ({ status: 'ok', chargedTo: 'client-1', cents: 4, alreadyCharged: false, usageRef: 'dd:x' })),
  refund: vi.fn(async () => undefined),
}))
vi.mock('@/lib/usage/workspace-billing', () => ({
  backgroundWorkGate: vi.fn(async () => usage.gate),
  chargeBackgroundWork: usage.charge,
  refundWorkspaceCharge: usage.refund,
}))

import { afterWatchNeedsMs, montageClipsLeftOut, prepareReel, renderLimitMs, renderNeedsMs, renderSqueezed, wordSpans } from '../prepare-reel'
import { ComposeError } from '../compose-seventy-thirty'

const REEL = {
  id: 'reel-1', plan_item_id: 'item-1', plan_id: 'plan-1', client_workspace_id: 'ws-1', plan_date: '2026-10-07',
  status: 'making', source_post_url: 'https://www.instagram.com/reel/x/', platform: 'instagram', account: '@lovindubai',
  source_caption: 'caption', attempts: 1, version: 1, edit: null, content_output_id: null,
}

const storyStatus: { value: string; decision: string | null } = { value: 'pending', decision: null }
const kitStyle: { value: string | null } = { value: null }
/** Saved styles the database still holds (ENG-1175: a style deleted mid-render is not recorded). */
const savedStyles = new Set<string>(['style-9'])
const linkFails = { value: false }
/** ENG-1468 — the reel changed (a swap) before the copy kept after it was recorded. */
const guardedMiss = { value: false }

function service() {
  const itemUpdates: unknown[] = []
  const ledgerInserts: unknown[] = []
  const svc = {
    from(table: string) {
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => {
          if (table === 'daily_plans') return { data: { routine_id: 'r1', editorial_routines: { owner_user_id: 'owner-1' } }, error: null }
          if (table === 'client_workspaces') return { data: { name: 'Torchlight 10', brand_kit_id: kitStyle.value ? 'kit-1' : null }, error: null }
          if (table === 'brand_kits') return { data: { reel_template: kitStyle.value }, error: null }
          if (table === 'brand_reel_styles') return { data: savedStyles.size > 0 ? { id: [...savedStyles][0] } : null, error: null }
          if (table === 'daily_plan_items') {
            if (storyStatus.value === 'read-error') return { data: null, error: { message: 'timeout' } }
            return { data: { execution_status: storyStatus.value, decision: storyStatus.decision }, error: null }
          }
          return { data: null, error: null }
        },
        update: (patch: unknown) => {
          itemUpdates.push({ table, patch })
          // Chainable (`.eq().eq()`) and awaitable; a story link can be made to fail (ENG-1289).
          const failed = table === 'daily_plan_items' && linkFails.value
          // ENG-1468 — a guarded update (`.is().select().maybeSingle()`) can find the row changed.
          const result = {
            eq: () => result,
            is: () => result,
            select: () => ({ maybeSingle: async () => ({ data: guardedMiss.value ? null : { id: 'row' }, error: null }) }),
            then: (resolve: (v: unknown) => void) => resolve({ error: failed ? { message: 'down' } : null }),
          }
          return result
        },
        insert: async (row: unknown) => { ledgerInserts.push(row); return { error: null } },
      }
      return chain
    },
  }
  const downloads: string[] = []
  ;(svc as Record<string, unknown>).storage = {
    from: (bucket: string) => ({
      download: async (path: string) => { downloads.push(`${bucket}/${path}`); return { data: new Blob([new Uint8Array(10)]), error: null } },
      upload: async () => ({ data: {}, error: null }),
    }),
  }
  return { svc: svc as never, itemUpdates, ledgerInserts, downloads }
}

const okAcquire = { ok: true, platform: 'instagram', path: '/tmp/x.mp4', bytes: 1000, sourceUrl: 'u', caption: 'c', runId: 'run-a', costUsd: 0.001 }
const okWatch = {
  window: { startSeconds: 10, endSeconds: 34, reason: 'r', trimChecked: true, adjustments: [] },
  analysis: { story_point: 's', payoff_seconds: null, outro_starts_seconds: null, sentence_end_seconds: [], language: 'English', spoken_words: 'w', on_screen_text: '', english_translation: '', has_own_headline: false, keepClear: [] },
  costRefs: [{ provider: 'openrouter', externalId: 'gen-w', costUsd: 0.006, recorded: true }],
  attempts: 1,
}

/**
 * ENG-1468 — no copy was made before the render: any copy is the cheaper one kept after the reel is
 * made (whole, its shorter side at 720 px).
 */
function expectNoCopyBeforeRender() {
  const firstRender = Math.min(...[...mocks.render.mock.invocationCallOrder, ...kitRender.mock.invocationCallOrder])
  shrinkMock.mock.calls.forEach((call, i) => {
    expect(shrinkMock.mock.invocationCallOrder[i]).toBeGreaterThan(firstRender)
    expect((call as unknown[])[2]).toMatchObject({ fromSeconds: 0, shortSide: 720 })
  })
}

describe('prepareReel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.claim.mockResolvedValue(REEL)
    mocks.probe.mockResolvedValue({ durationSeconds: 60, width: 1080, height: 1920, hasAudio: true })
    mocks.watch.mockResolvedValue(okWatch)
    mocks.copy.mockResolvedValue({ headline: 'Video shows a rider helping a driver.', summary: 's', caption: 's\n\n🎥 @lovindubai on Instagram', guard: null, costRefs: [{ provider: 'openrouter', externalId: 'gen-c', costUsd: 0.002, recorded: true }], attempts: 1 })
    mocks.render.mockResolvedValue({ path: '/tmp/reel.mp4', durationSeconds: 24, fileSizeBytes: 1, hasAudio: true, layout: { mode: 'full', shape: 'portrait', headline: { position: 'upper' }, logo: null }, headlineFit: null, headlineLeftOut: null, overlayPng: Buffer.from('') })
  })

  it('ENG-1144 — out of usage: the reel is skipped with the reason on its card, before any spend', async () => {
    usage.gate = { run: false, reason: 'client_out_of_usage', message: "Paused: the client's weekly usage is used up. This starts again by itself when their week resets or they add extra usage." }
    try {
      const out = await prepareReel(service().svc, 'reel-1')
      expect(out).toMatchObject({ status: 'skipped', reason: expect.stringMatching(/weekly usage is used up/) })
      expect(mocks.acquire).not.toHaveBeenCalled()
      expect(usage.charge).not.toHaveBeenCalled()
    } finally {
      usage.gate = { run: true, billing: null }
    }
  })

  it('ENG-1144 — a reel is charged 4 cents to the workspace, keyed on the reel', async () => {
    mocks.acquire.mockResolvedValue(okAcquire)
    await prepareReel(service().svc, 'reel-1')
    expect(usage.charge).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ workspaceId: 'ws-1', kind: 'reel', cents: 4, dedupeKey: 'reel:reel-1:1' }))
  })

  it('ENG-1144 — a reel that is not made gives its charge back (same charge), marked on the row once (ENG-1289)', async () => {
    mocks.acquire.mockResolvedValue({ ok: false, code: 'vendor_error', reason: 'fetch failed', runId: 'run-0', costUsd: 0.001 })
    const out = await prepareReel(service().svc, 'reel-1')
    expect(out.status).not.toBe('ready')
    // The charge is kept on the row first, so a slot that dies is refunded by the sweep instead.
    expect(mocks.update).toHaveBeenCalledWith(expect.anything(), 'reel-1', { chat_charge: expect.objectContaining({ usageRef: 'dd:x', cents: 4 }) })
    expect(chatMocks.refund).toHaveBeenCalledWith(expect.anything(), { id: 'reel-1', chat_charge: expect.objectContaining({ usageRef: 'dd:x', cents: 4 }) }, 'failed', 'Morning video reel')
    expect(usage.refund).not.toHaveBeenCalled()
  })

  it('ENG-1289 — with the video styles on, a morning reel is 55¢; the made reel keeps it (settled)', async () => {
    mocks.acquire.mockResolvedValue(okAcquire)
    usage.charge.mockResolvedValueOnce({ status: 'ok', chargedTo: 'client-1', cents: 55, alreadyCharged: false, usageRef: 'dd:y' })
    process.env.MORNING_VIDEO_KITS_ENABLED = 'true'
    try {
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      expect(usage.charge).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'reel', cents: 55, dedupeKey: 'reel:reel-1:1' }))
      // Settled only once the reel is on its story.
      const { svc, itemUpdates } = service()
      usage.charge.mockResolvedValueOnce({ status: 'ok', chargedTo: 'client-1', cents: 55, alreadyCharged: false, usageRef: 'dd:y' })
      expect((await prepareReel(svc, 'reel-1')).status).toBe('ready')
      expect(itemUpdates.at(-1)).toEqual({ table: 'editorial_reels', patch: { chat_charge: expect.objectContaining({ status: 'settled', cents: 55, usageRef: 'dd:y' }) } })
      expect(chatMocks.refund).not.toHaveBeenCalled()

      // A finished reel that cannot be attached to its story is failed and its charge given back.
      linkFails.value = true
      usage.charge.mockResolvedValueOnce({ status: 'ok', chargedTo: 'client-1', cents: 55, alreadyCharged: false, usageRef: 'dd:z' })
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('failed')
      expect(chatMocks.refund).toHaveBeenCalledTimes(1)
      expect(chatMocks.refund).toHaveBeenCalledWith(expect.anything(), { id: 'reel-1', chat_charge: expect.objectContaining({ usageRef: 'dd:z' }) }, 'failed', 'Morning video reel', { linked: true })
      expect(usage.refund).not.toHaveBeenCalled()
    } finally {
      delete process.env.MORNING_VIDEO_KITS_ENABLED
      linkFails.value = false
    }
  })

  it('makes the video, attaches it to its story, and names every cost it caused', async () => {
    mocks.acquire.mockResolvedValue(okAcquire)
    const { svc, itemUpdates } = service()
    const out = await prepareReel(svc, 'reel-1')
    expect(out).toEqual({ status: 'ready', reelId: 'reel-1', contentOutputId: 'out-9' })
    expect(itemUpdates).toContainEqual({ table: 'daily_plan_items', patch: { content_output_id: 'out-9' } })
    const ready = (mocks.update.mock.calls.at(-1) as unknown[] | undefined)?.[2] as Record<string, unknown>
    expect(ready).toMatchObject({ status: 'ready', headline: 'Video shows a rider helping a driver.', cover_seconds: 3.2, window_start: 10, window_end: 34 })
    expect((ready.cost_refs as Array<{ provider: string }>).map((r) => r.provider)).toEqual(['apify', 'openrouter', 'openrouter', 'ffmpeg'])
    // No news sources and no on-screen credit: the credit is in the caption.
    expect((mocks.create.mock.calls[0] as unknown[])[1]).toMatchObject({ sources: [], credit: '', caption: expect.stringMatching(/🎥 @lovindubai on Instagram$/) })
  })

  it('ENG-1036 — the video is made in the reel style the brand picked; none picked is template 1', async () => {
    mocks.acquire.mockResolvedValue(okAcquire)
    kitStyle.value = 'brand_frame'
    await prepareReel(service().svc, 'reel-1')
    kitStyle.value = null
    expect((mocks.render.mock.calls[0] as unknown[])[0]).toMatchObject({ template: 'brand_frame' })
    await prepareReel(service().svc, 'reel-1')
    expect((mocks.render.mock.calls[1] as unknown[])[0]).toMatchObject({ template: 'headline_top' })
  })

  it('ENG-1180 — a style with subtitles: the window\'s speech is transcribed (its cost on the reel) and drawn; a failure only leaves them out', async () => {
    mocks.acquire.mockResolvedValue(okAcquire)
    const base = (await import('../reel-style-recipe')).BUILT_IN_RECIPES.headline_top
    const recipe = { ...base, subtitles: { show: true, style: 'word_highlight' as const, box: 'none' as const, highlight: 'accent' as const, case: 'as_written' as const } }
    styleMock.resolve = vi.fn(async () => ({ ref: 'style-9', template: 'headline_top', recipe, styleId: 'style-9', name: 'Talky' }))
    try {
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      expect(subtitleMock).toHaveBeenCalledTimes(1)
      expect((mocks.render.mock.calls.at(-1) as unknown[])[0]).toMatchObject({ spokenWords: [{ text: 'Hello', start: 0.4, end: 0.8 }] })
      expect(mocks.update.mock.calls.some((call) => JSON.stringify((call as unknown[])[2]).includes('sub-1'))).toBe(true)
      // ENG-1202 — the words are kept on the reel, in the kept clip's time.
      expect(mocks.update.mock.calls.some((call) => JSON.stringify((call as unknown[])[2]).includes('"subtitle_words"'))).toBe(true)
      subtitleMock.mockResolvedValueOnce({ ok: false, reason: 'transcription failed: HTTP 500' })
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      expect((mocks.render.mock.calls.at(-1) as unknown[])[0]).toMatchObject({ spokenWords: null })
    } finally {
      styleMock.resolve = null
    }
  })

  it('ENG-1463 — the subtitles\' transcript leaves THIS reel its render: after 100 s, a 60 s reel\'s transcript may take ~95 s, not ~240 s (staging, 20 Oct: the render was left 91 s)', async () => {
    const realNow = Date.now.bind(Date)
    let spent = 0
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + spent)
    const base = (await import('../reel-style-recipe')).BUILT_IN_RECIPES.headline_top
    const recipe = { ...base, subtitles: { show: true, style: 'word_highlight' as const, box: 'none' as const, highlight: 'accent' as const, case: 'as_written' as const } }
    styleMock.resolve = vi.fn(async () => ({ ref: 'style-9', template: 'headline_top', recipe, styleId: 'style-9', name: 'Talky' }))
    try {
      mocks.acquire.mockResolvedValue(okAcquire)
      mocks.probe.mockResolvedValue({ durationSeconds: 85.73, width: 1920, height: 1080, hasAudio: true })
      mocks.watch.mockReset()
      mocks.watch.mockImplementationOnce(async () => {
        spent += 100_000
        return { ...okWatch, window: { startSeconds: 0, endSeconds: 60, reason: 'r', trimChecked: true, adjustments: [] } }
      })
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      const budget = (subtitleMock.mock.calls[0] as unknown as [unknown, { budgetMs: number }])[1].budgetMs
      // 320 s left, less this reel's 220 s render and 5 s.
      expect(budget).toBeLessThanOrEqual(95_000)
      expect(budget).toBeGreaterThan(85_000)
    } finally {
      clock.mockRestore()
      styleMock.resolve = null
    }
  })

  it('ENG-1463 — a full-HD clip\'s late copy is not started when a server could not finish it in the time left (staging, 20 Oct: it ran 168 s, failed, and took the render\'s time)', async () => {
    const realNow = Date.now.bind(Date)
    let spent = 0
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + spent)
    fileSizes.set('/tmp/x.mp4', 56_532_141)
    try {
      mocks.acquire.mockResolvedValue(okAcquire)
      mocks.probe.mockResolvedValue({ durationSeconds: 85.73, width: 1920, height: 1080, hasAudio: true })
      mocks.watch.mockReset()
      // A 60 s reel after a 60 s download and watch: 360 s left, 310 s kept for after the copy, so 50 s
      // for a copy of the whole 85.7 s: enough at the old 0.3 s estimate (26 s), not at a server's (~214 s).
      mocks.watch.mockImplementationOnce(async () => {
        spent += 60_000
        return { ...okWatch, window: { startSeconds: 0, endSeconds: 60, reason: 'r', trimChecked: true, adjustments: [] } }
      })
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      try {
        expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
        expectNoCopyBeforeRender()
        // The late keep was reached, and refused: a server could not finish this copy.
        expect(warn).toHaveBeenCalledWith('[prepare-reel] a smaller copy of this clip could not finish in time; not kept', expect.objectContaining({ bytes: 56_532_141 }))
      } finally {
        warn.mockRestore()
      }
    } finally {
      clock.mockRestore()
      fileSizes.clear()
    }
  })

  it('ENG-1463 review — the reel\'s own cropped full-HD copy is costed by its frame too: a copy no server finishes in ffmpeg\'s limit is never started, even with room', async () => {
    candidateRow.value = {
      id: 'cand-1', platform: 'instagram', post_url: 'https://www.instagram.com/reel/x/', account: '@cluttered', caption: 'c', source_caption: 'c',
      analysis: { ...okWatch.analysis, clean_plan: { kind: 'crop', top: 0, bottom: 0.22, note: 'n' } },
      window_start: 0, window_end: 60, window_reason: 'w', trim_checked: true, trim_adjustments: [],
      source_storage_path: 'owner-1/vet-src.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/vet-src.mp4',
    }
    mocks.claim.mockResolvedValueOnce({ ...REEL, candidate_id: 'cand-1' })
    mocks.probe.mockResolvedValue({ durationSeconds: 66, width: 1920, height: 1080, hasAudio: true })
    fileSizes.set('cropped.mp4', 60_000_000)
    try {
      // A slot of its own: 110 s for the copy, enough at the old estimate (20 s), not at a server's (165 s).
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      expectNoCopyBeforeRender()
    } finally {
      candidateRow.value = null
      fileSizes.clear()
    }
  })

  it('ENG-1463 review — with no time left for the transcript, the reel is made without subtitles and says why', async () => {
    const realNow = Date.now.bind(Date)
    let spent = 0
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + spent)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const base = (await import('../reel-style-recipe')).BUILT_IN_RECIPES.headline_top
    const recipe = { ...base, subtitles: { show: true, style: 'word_highlight' as const, box: 'none' as const, highlight: 'accent' as const, case: 'as_written' as const } }
    styleMock.resolve = vi.fn(async () => ({ ref: 'style-9', template: 'headline_top', recipe, styleId: 'style-9', name: 'Talky' }))
    try {
      mocks.acquire.mockResolvedValue(okAcquire)
      mocks.probe.mockResolvedValue({ durationSeconds: 85.73, width: 1920, height: 1080, hasAudio: true })
      mocks.watch.mockReset()
      // 250 s spent: 170 s left, under a 60 s reel's 220 s render plus the transcript's 30 s.
      mocks.watch.mockImplementationOnce(async () => {
        spent += 250_000
        return { ...okWatch, window: { startSeconds: 0, endSeconds: 60, reason: 'r', trimChecked: true, adjustments: [] } }
      })
      await prepareReel(service().svc, 'reel-1')
      expect(subtitleMock).not.toHaveBeenCalled()
      expect(warn).toHaveBeenCalledWith('[prepare-reel] no subtitles: no time left for the transcript', expect.objectContaining({ reelId: 'reel-1', renderSeconds: 60 }))
    } finally {
      clock.mockRestore()
      warn.mockRestore()
      styleMock.resolve = null
    }
  })

  // ENG-1468 — production's 86 s full-HD clip: no copy fits before the render, so one is kept after it.
  const tooLargeToKeepFirst = () => {
    fileSizes.set('/tmp/x.mp4', 56_532_141)
    mocks.acquire.mockResolvedValue(okAcquire)
    mocks.probe.mockResolvedValue({ durationSeconds: 85.73, width: 1920, height: 1080, hasAudio: true })
    mocks.watch.mockReset()
    mocks.watch.mockResolvedValueOnce({ ...okWatch, window: { startSeconds: 0, endSeconds: 60, reason: 'r', trimChecked: true, adjustments: [] } })
  }

  it('ENG-1468 — a clip too large to keep before the render is kept once the reel is made: whole, its shorter side at 720 px, on the row for later edits', async () => {
    tooLargeToKeepFirst()
    try {
      const { svc, ledgerInserts, itemUpdates } = service()
      expect((await prepareReel(svc, 'reel-1')).status).toBe('ready')
      // One copy, made after the reel: the whole clip (no cut, so no re-timing), scaled to 720 px.
      expect(shrinkMock).toHaveBeenCalledTimes(1)
      expect(shrinkMock).toHaveBeenCalledWith('/tmp/x.mp4', '/tmp/x.mp4.kept.mp4', expect.objectContaining({ fromSeconds: 0, seconds: 85.73, shortSide: 720 }), expect.any(Number))
      // Made first (ready), then recorded only onto this version while it keeps nothing.
      expect(mocks.update.mock.calls.some((c) => ((c as unknown[])[2] as Record<string, unknown>).status === 'ready')).toBe(true)
      expect(mocks.update.mock.calls.some((c) => typeof ((c as unknown[])[2] as Record<string, unknown>).source_storage_path === 'string')).toBe(false)
      const recorded = (itemUpdates as Array<{ table: string; patch: Record<string, unknown> }>).find((u) => u.table === 'editorial_reels' && u.patch.source_storage_path === 'o/src.mp4')
      expect(recorded?.patch).toMatchObject({ source_storage_path: 'o/src.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/src.mp4' })
      expect(mocks.del).not.toHaveBeenCalled()
      // Its compute is recorded under its own key.
      expect(ledgerInserts.some((row) => String((row as { external_id: string }).external_id).includes(':reel-keep-after:'))).toBe(true)
    } finally {
      fileSizes.clear()
    }
  })

  it('ENG-1468 — a copy kept after the reel never costs the reel: a failed copy leaves it made, with no clip recorded on it', async () => {
    tooLargeToKeepFirst()
    shrinkMock.mockRejectedValueOnce(new Error('ffmpeg killed'))
    try {
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      expect(mocks.update.mock.calls.some((c) => typeof ((c as unknown[])[2] as Record<string, unknown>).source_storage_path === 'string')).toBe(false)
    } finally {
      fileSizes.clear()
    }
  })

  it('ENG-1468 — with too little of its own slot left, no copy is started after the reel, and it says so', async () => {
    tooLargeToKeepFirst()
    const realNow = Date.now.bind(Date)
    let spent = 0
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + spent)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const rendered = await mocks.render()
    // The render takes 280 s of the 420: ~120 s of copy plus 25 s no longer fits.
    mocks.render.mockImplementationOnce(async () => { spent += 280_000; return rendered })
    try {
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      expect(shrinkMock).not.toHaveBeenCalled()
      expect(warn).toHaveBeenCalledWith('[prepare-reel] no time to make a smaller copy of a large clip', expect.objectContaining({ bytes: 56_532_141 }))
    } finally {
      clock.mockRestore()
      warn.mockRestore()
      fileSizes.clear()
    }
  })

  it('ENG-1468 review — never inside the shared sweep\'s slot: a reel made there keeps no copy after it', async () => {
    tooLargeToKeepFirst()
    try {
      expect((await prepareReel(service().svc, 'reel-1', new Date(), { deadlineMs: Date.now() + 280_000 })).status).toBe('ready')
      expect(shrinkMock).not.toHaveBeenCalled()
    } finally {
      fileSizes.clear()
    }
  })

  it('ENG-1468 review — a clip swapped in while the copy was made keeps its own: the copy is not recorded and its file is deleted', async () => {
    tooLargeToKeepFirst()
    guardedMiss.value = true
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      expect(shrinkMock).toHaveBeenCalledTimes(1)
      expect(mocks.del).toHaveBeenCalledWith('o/src.mp4', 'supabase', expect.anything())
      expect(warn).toHaveBeenCalledWith('[prepare-reel] the clip kept after the reel was not recorded', expect.objectContaining({ error: 'the reel changed meanwhile' }))
    } finally {
      guardedMiss.value = false
      warn.mockRestore()
      fileSizes.clear()
    }
  })

  it('ENG-1468 review — a watched clip\'s own cropped copy too large to keep first is kept after the reel, and the candidate\'s uncropped file is then freed', async () => {
    candidateRow.value = {
      id: 'cand-1', platform: 'instagram', post_url: 'https://www.instagram.com/reel/x/', account: '@cluttered', caption: 'c', source_caption: 'c',
      analysis: { ...okWatch.analysis, clean_plan: { kind: 'crop', top: 0, bottom: 0.22, note: 'n' } },
      window_start: 0, window_end: 60, window_reason: 'w', trim_checked: true, trim_adjustments: [],
      source_storage_path: 'owner-1/vet-src.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/vet-src.mp4',
    }
    mocks.claim.mockResolvedValueOnce({ ...REEL, candidate_id: 'cand-1' })
    mocks.probe.mockResolvedValue({ durationSeconds: 66, width: 1920, height: 1080, hasAudio: true })
    fileSizes.set('cropped.mp4', 60_000_000)
    try {
      const { svc, itemUpdates } = service()
      expect((await prepareReel(svc, 'reel-1')).status).toBe('ready')
      expect(shrinkMock).toHaveBeenCalledTimes(1)
      expect(String((shrinkMock.mock.calls[0] as unknown[])[0])).toMatch(/cropped\.mp4$/)
      expect((shrinkMock.mock.calls[0] as unknown[])[2]).toMatchObject({ fromSeconds: 0, shortSide: 720 })
      expect((itemUpdates as Array<{ table: string; patch: Record<string, unknown> }>).some((u) => u.table === 'editorial_video_candidates' && u.patch.source_storage_path === null)).toBe(true)
      expect(mocks.del).toHaveBeenCalledWith('owner-1/vet-src.mp4', 'supabase', expect.anything())
    } finally {
      candidateRow.value = null
      fileSizes.clear()
    }
  })

  it('ENG-1468 — a clip kept before the render (under the limit) is not copied again after it', async () => {
    mocks.acquire.mockResolvedValue(okAcquire)
    expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
    expect(shrinkMock).not.toHaveBeenCalled()
    expect(mocks.keep).toHaveBeenCalledTimes(1)
  })

  // ENG-1600 — production, 22 Oct: a chat reel of the same 86 s full-HD clip, too large to keep in its find step.
  const chatClipNotKept = (extra: Record<string, unknown> = {}) => ({
    ...REEL, plan_item_id: null, plan_id: null, plan_date: null, origin: 'chat', requested_by: 'user-9', conversation_id: 'conv-1',
    chat_request: { story: null, postUrl: 'https://x.com/DXBMediaOffice/status/2112180740779806856' }, chat_charge: { status: 'ok' }, chat_stage: 'making',
    source_post_url: 'https://x.com/DXBMediaOffice/status/2112180740779806856', platform: 'x', account: '@DXBMediaOffice',
    source_storage_path: null, source_storage_provider: null, source_video_url: null, source_seconds: 85.73,
    window_start: 12, window_end: 52, window_reason: 'w', trim_checked: true, trim_adjustments: [],
    analysis: { ...okWatch.analysis, pasted: true, keep_after_reel: true },
    ...extra,
  })

  it('ENG-1600 — a chat clip too large to keep before the reel is made from a fresh download (no second watch), then kept whole at 720 px after it', async () => {
    chatMocks.claim.mockResolvedValueOnce(chatClipNotKept())
    fileSizes.set('/tmp/x.mp4', 56_532_141)
    mocks.acquire.mockResolvedValue(okAcquire)
    mocks.probe.mockResolvedValue({ durationSeconds: 85.73, width: 1920, height: 1080, hasAudio: true })
    try {
      const { svc, itemUpdates, downloads } = service()
      expect((await prepareReel(svc, 'reel-1', new Date(), { chat: true })).status).toBe('ready')
      // Downloaded once more, never watched again: the find step's window and look are used.
      expect(mocks.acquire).toHaveBeenCalledTimes(1)
      expect(mocks.watch).not.toHaveBeenCalled()
      expect(downloads).toEqual([])
      const ready = mocks.update.mock.calls.map((c) => (c as unknown[])[2] as Record<string, unknown>).find((p) => p.status === 'ready')!
      expect(ready).toMatchObject({ window_start: 12, window_end: 52, analysis: expect.objectContaining({ pasted: true }) })
      expect(ready.analysis).not.toHaveProperty('keep_after_reel')
      // Its paid re-download is counted on the reel.
      expect((ready.cost_refs as Array<{ provider: string }>).some((r) => r.provider === 'apify')).toBe(true)
      // The copy comes only after the reel: the whole clip at 720 px, recorded on the row for later edits.
      expect(shrinkMock).toHaveBeenCalledTimes(1)
      expectNoCopyBeforeRender()
      expect(shrinkMock).toHaveBeenCalledWith('/tmp/x.mp4', '/tmp/x.mp4.kept.mp4', expect.objectContaining({ fromSeconds: 0, seconds: 85.73, shortSide: 720 }), expect.any(Number))
      const recorded = (itemUpdates as Array<{ table: string; patch: Record<string, unknown> }>).find((u) => u.table === 'editorial_reels' && u.patch.source_storage_path === 'o/src.mp4')
      expect(recorded?.patch).toMatchObject({ source_storage_path: 'o/src.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/src.mp4' })
      expect(chatMocks.refund).not.toHaveBeenCalled()
    } finally {
      fileSizes.clear()
    }
  })

  it('ENG-1617 — a clean copy too large to keep is downloaded again from the COPY, not the cluttered link it credits', async () => {
    classified.length = 0
    chatMocks.claim.mockResolvedValueOnce(chatClipNotKept({ analysis: { ...okWatch.analysis, keep_after_reel: true, clean_copy: { post_url: 'https://x.com/creator/status/1111111111111111111', account: '@creator', platform: 'x', note: 'Using a clean copy from X (@creator).' } } }))
    fileSizes.set('/tmp/x.mp4', 56_532_141)
    mocks.acquire.mockResolvedValue(okAcquire)
    mocks.probe.mockResolvedValue({ durationSeconds: 85.73, width: 1920, height: 1080, hasAudio: true })
    try {
      expect((await prepareReel(service().svc, 'reel-1', new Date(), { chat: true })).status).toBe('ready')
      expect(classified).toContain('https://x.com/creator/status/1111111111111111111')
      expect(classified).not.toContain('https://x.com/DXBMediaOffice/status/2112180740779806856')
    } finally {
      fileSizes.clear()
    }
  })

  it('ENG-1600 — a failed copy after a chat reel only logs: the reel stays made, with no clip recorded on it', async () => {
    chatMocks.claim.mockResolvedValueOnce(chatClipNotKept())
    fileSizes.set('/tmp/x.mp4', 56_532_141)
    mocks.acquire.mockResolvedValue(okAcquire)
    mocks.probe.mockResolvedValue({ durationSeconds: 85.73, width: 1920, height: 1080, hasAudio: true })
    shrinkMock.mockRejectedValueOnce(new Error('ffmpeg killed'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const { svc, itemUpdates } = service()
      expect((await prepareReel(svc, 'reel-1', new Date(), { chat: true })).status).toBe('ready')
      expect(shrinkMock).toHaveBeenCalledTimes(1)
      expect(warn).toHaveBeenCalledWith('[prepare-reel] a smaller copy of a large clip could not be made', expect.objectContaining({ bytes: 56_532_141 }))
      expect((itemUpdates as Array<{ table: string; patch: Record<string, unknown> }>).some((u) => u.table === 'editorial_reels' && typeof u.patch.source_storage_path === 'string')).toBe(false)
      expect(mocks.update.mock.calls.some((c) => typeof ((c as unknown[])[2] as Record<string, unknown>).source_storage_path === 'string')).toBe(false)
      expect(chatMocks.refund).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
      fileSizes.clear()
    }
  })

  it('ENG-1600 — a fresh download of a different length is never cut at the old times, nor watched afresh without the find step\'s checks: failed, refunded', async () => {
    chatMocks.claim.mockResolvedValueOnce(chatClipNotKept())
    mocks.acquire.mockResolvedValue(okAcquire)
    mocks.probe.mockResolvedValue({ durationSeconds: 40, width: 1080, height: 1920, hasAudio: true })
    const out = await prepareReel(service().svc, 'reel-1', new Date(), { chat: true })
    expect(out).toMatchObject({ status: 'failed', reason: expect.stringMatching(/not the one that was checked/) })
    expect(mocks.acquire).toHaveBeenCalledTimes(1)
    expect(mocks.watch).not.toHaveBeenCalled()
    expect(mocks.render).not.toHaveBeenCalled()
    expect(chatMocks.refund).toHaveBeenCalledTimes(1)
  })

  it('ENG-1600 review — a second download that fails once is retried; failing again, the reel fails with the reason (never watched afresh)', async () => {
    chatMocks.claim.mockResolvedValueOnce(chatClipNotKept())
    mocks.acquire.mockResolvedValue({ ok: false, code: 'vendor_error', reason: 'fetch failed', runId: 'run-0', costUsd: 0.001 })
    const out = await prepareReel(service().svc, 'reel-1', new Date(), { chat: true })
    expect(out.status).toBe('failed')
    expect(mocks.acquire).toHaveBeenCalledTimes(2)
    expect(mocks.watch).not.toHaveBeenCalled()
    expect(chatMocks.refund).toHaveBeenCalledTimes(1)

    // A retry that works makes the reel.
    vi.clearAllMocks()
    chatMocks.claim.mockResolvedValueOnce(chatClipNotKept())
    mocks.acquire.mockResolvedValueOnce({ ok: false, code: 'vendor_error', reason: 'fetch failed', runId: 'run-0', costUsd: 0.001 }).mockResolvedValueOnce(okAcquire)
    mocks.probe.mockResolvedValue({ durationSeconds: 85.73, width: 1920, height: 1080, hasAudio: true })
    expect((await prepareReel(service().svc, 'reel-1', new Date(), { chat: true })).status).toBe('ready')
    expect(mocks.watch).not.toHaveBeenCalled()
  })

  it('ENG-1180 — no subtitles in the style, no transcription', async () => {
    mocks.acquire.mockResolvedValue(okAcquire)
    subtitleMock.mockClear()
    await prepareReel(service().svc, 'reel-1')
    expect(subtitleMock).not.toHaveBeenCalled()
  })

  it('ENG-1442 — a tall clip showing captions keeps them in view in the style\'s box; ours stay off (staging, 19 Oct: reel 728152e7)', async () => {
    mocks.acquire.mockResolvedValue(okAcquire)
    const captions = { kind: 'captions', top: 0.66, bottom: 0.82, left: 0.14, right: 0.86, from_seconds: null, to_seconds: null }
    mocks.watch.mockResolvedValueOnce({ ...okWatch, analysis: { ...okWatch.analysis, clutter: [captions], keepClear: [{ top: 0.11, bottom: 0.33, kind: 'face' }] } })
    process.env.MORNING_VIDEO_KITS_ENABLED = 'true'
    try {
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      const clip = ((kitRender.mock.calls[0] as unknown[])[0] as Record<string, any>).clips[0]
      // What matters spans its faces and its captions, full width: a box that cannot hold it shows the whole clip.
      expect(clip.content).toEqual({ x: 0, y: Math.round(0.11 * 1920), width: 1080, height: Math.round(0.82 * 1920) - Math.round(0.11 * 1920) })
      expect(clip).toMatchObject({ ownSubtitles: true, ownSubtitleRows: [{ top: expect.closeTo(0.66 * 1920, 1), bottom: expect.closeTo(0.82 * 1920, 1) }] })
    } finally {
      delete process.env.MORNING_VIDEO_KITS_ENABLED
    }
  })

  it('ENG-1625 — a video-style reel draws the line in the style\'s headline space, and the row says whether it went on', async () => {
    mocks.acquire.mockResolvedValue(okAcquire)
    mocks.copy.mockResolvedValueOnce({ headline: 'A rider stops to help.', context: 'He pushed the car for ten minutes.', summary: 's', caption: 'c', guard: null, costRefs: [], attempts: 1 })
    kitRender.mockResolvedValueOnce({ seconds: 24, warnings: [], drawn: { contextDrawn: true } })
    process.env.MORNING_VIDEO_KITS_ENABLED = 'true'
    try {
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      expect(((kitRender.mock.calls.at(-1) as unknown[])[0] as Record<string, any>).text).toMatchObject({ headline: 'A rider stops to help.', context: 'He pushed the car for ten minutes.' })
      expect((mocks.update.mock.calls.at(-1) as unknown[])[2]).toMatchObject({ context_line: 'He pushed the car for ten minutes.', layout: expect.objectContaining({ mode: 'kit', contextShown: true }) })
    } finally {
      delete process.env.MORNING_VIDEO_KITS_ENABLED
    }
  })

  it('ENG-1633 — a video-style morning reel keeps our headline off the clip\'s own words; with no room left it goes without, and says so', async () => {
    mocks.acquire.mockResolvedValue(okAcquire)
    kitRender.mockResolvedValueOnce({ seconds: 24, warnings: ['The headline is not drawn: the clip shows its own words where it would go.'], drawn: { contextDrawn: false } })
    process.env.MORNING_VIDEO_KITS_ENABLED = 'true'
    try {
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      expect(((kitRender.mock.calls.at(-1) as unknown[])[0] as Record<string, any>).headlineOffClipWords).toBe(true)
      // The morning card reads a note as "not on the video".
      expect((mocks.update.mock.calls.at(-1) as unknown[])[2]).toMatchObject({ status: 'ready', headline_note: 'No headline: the video shows its own words where this style puts it. A shorter headline may fit beside them.' })

      // Review — a reviewer's headline there is refused; a switch into the style goes through with the
      // note (as a first make in it would); a line under no headline says why, not "try a shorter one".
      const notDrawn = { seconds: 24, warnings: ['The headline is not drawn: the clip shows its own words where it would go.'], drawn: { contextDrawn: false } }
      const made = { ...REEL, content_output_id: 'out-1', headline: 'Rain', caption: 'c', window_start: 2, window_end: 30, source_seconds: 60, source_video_url: 'https://cdn/src.mp4', source_storage_path: 'o/src.mp4', source_storage_provider: 'supabase', analysis: okWatch.analysis, kit_ref: 'preset:evolving_reel', template: null }
      kitRender.mockResolvedValueOnce(notDrawn)
      mocks.claim.mockResolvedValueOnce({ ...made, edit: { kind: 'headline', headline: 'New words', requested_by: 'u', requested_at: 'now' } })
      expect(await prepareReel(service().svc, 'reel-1')).toMatchObject({ status: 'failed', reason: expect.stringMatching(/^No headline: the video shows its own words/) })
      kitRender.mockResolvedValueOnce(notDrawn)
      mocks.claim.mockResolvedValueOnce({ ...made, kit_ref: null, template: 'headline_top', edit: { kind: 'style', ref: 'preset:evolving_reel', requested_by: 'u', requested_at: 'now' } })
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      expect(kitRender).toHaveBeenCalledTimes(3)
      kitRender.mockResolvedValueOnce(notDrawn)
      mocks.claim.mockResolvedValueOnce({ ...made, edit: { kind: 'context', context: 'He says nobody else stopped.', requested_by: 'u', requested_at: 'now' } })
      expect(await prepareReel(service().svc, 'reel-1')).toMatchObject({ status: 'failed', reason: expect.stringMatching(/The line goes under it, so it is not added/) })
    } finally {
      delete process.env.MORNING_VIDEO_KITS_ENABLED
    }
  })

  it('ENG-1288 — with the switch on, a morning reel is drawn in the brand\'s video style (the house reel when none is chosen) and stamped with it', async () => {
    mocks.acquire.mockResolvedValue(okAcquire)
    process.env.MORNING_VIDEO_KITS_ENABLED = 'true'
    try {
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      expect(mocks.render).not.toHaveBeenCalled()
      const params = (kitRender.mock.calls[0] as unknown[])[0] as Record<string, any>
      expect(params).toMatchObject({ format: 'reel', still: null, text: { headline: 'Video shows a rider helping a driver.', brandName: 'Torchlight 10' } })
      expect(params.clips).toEqual([expect.objectContaining({ path: '/tmp/x.mp4', startSeconds: 10, endSeconds: 34 })])
      // No words of its own seen: no text rows.
      expect(params.clips[0].textBands).toBeUndefined()
      // Subtitles are on in the house style: the window's words are heard once and drawn.
      expect(subtitleMock).toHaveBeenCalledTimes(1)
      expect(await params.subtitles.wordsFor()).toEqual([{ text: 'Hello', start: 0.4, end: 0.8 }])
      // The cover is a frame of the finished video: no clean-up in the old look.
      expect(mocks.clean).not.toHaveBeenCalled()
      expect((mocks.update.mock.calls.at(-1) as unknown[])[2]).toMatchObject({ status: 'ready', kit_ref: expect.stringMatching(/^preset:/), template: null, style_id: null, cover_seconds: 3.2 })

      // A headline change re-renders in the stamped style; a reel made before the switch keeps its look.
      const made = { ...REEL, content_output_id: 'out-1', headline: 'Rain', caption: 'c', window_start: 2, window_end: 30, source_seconds: 60, source_video_url: 'https://cdn/src.mp4', source_storage_path: 'o/src.mp4', source_storage_provider: 'supabase', analysis: okWatch.analysis, edit: { kind: 'headline', headline: 'New words', requested_by: 'u', requested_at: 'now' } }
      kitRender.mockClear()
      mocks.claim.mockResolvedValueOnce({ ...made, kit_ref: 'preset:evolving_reel', template: null })
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      expect(kitRender).toHaveBeenCalledTimes(1)
      mocks.claim.mockResolvedValueOnce({ ...made, kit_ref: null, template: 'headline_top' })
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      expect(kitRender).toHaveBeenCalledTimes(1)
      expect(mocks.render).toHaveBeenCalledTimes(1)
      expect((mocks.update.mock.calls.at(-1) as unknown[])[2]).toMatchObject({ kit_ref: null, template: 'headline_top' })

      // A change crops around the bands kept for the reel's own frame, inside the window only; a
      // headline too long for the style's space is refused.
      kitRender.mockClear()
      kitRender.mockResolvedValueOnce({ seconds: 24, warnings: ['The headline is longer than its space even at 40px; it is drawn whole.'], drawn: {} })
      const bands = [{ kind: 'outlet_logo', top: 0.85, bottom: 0.95, from_seconds: null, to_seconds: null }, { kind: 'graphic', top: 0, bottom: 0.1, from_seconds: 50, to_seconds: 55 }]
      mocks.claim.mockResolvedValueOnce({ ...made, kit_ref: 'preset:evolving_reel', template: null, analysis: { ...okWatch.analysis, clutter: [{ kind: 'captions', top: 0, bottom: 0.3, from_seconds: null, to_seconds: null }], render_clutter: bands } })
      expect(await prepareReel(service().svc, 'reel-1')).toMatchObject({ status: 'failed', reason: expect.stringMatching(/too long for this style/) })
      const clip = ((kitRender.mock.calls[0] as unknown[])[0] as Record<string, any>).clips[0]
      expect(clip.clean).toEqual({ x: 0, y: 0, width: 1080, height: 1632 })
    } finally {
      delete process.env.MORNING_VIDEO_KITS_ENABLED
    }
  })

  it('ENG-1338 — a morning reel in a video style hands the clip\'s own text rows (headline card, banner) to the page, so our subtitles stay above them', async () => {
    mocks.acquire.mockResolvedValue(okAcquire)
    // berita ks 652c7bf7 (16 Oct): a face, and the clip's own headline from 72% to 98% of the frame.
    mocks.watch.mockResolvedValue({ ...okWatch, analysis: { ...okWatch.analysis, keepClear: [{ top: 0.08, bottom: 0.55, kind: 'face' }, { top: 0.72, bottom: 0.98, kind: 'text' }] } })
    process.env.MORNING_VIDEO_KITS_ENABLED = 'true'
    try {
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      const clip = ((kitRender.mock.calls[0] as unknown[])[0] as Record<string, any>).clips[0]
      // In source pixels (the clip is 1920 tall); the face is not words.
      expect(clip.textBands).toEqual([{ top: expect.closeTo(1382.4, 3), bottom: expect.closeTo(1881.6, 3) }])
    } finally {
      delete process.env.MORNING_VIDEO_KITS_ENABLED
    }
  })

  it('ENG-1338 — the clip\'s own headline card (own_text) showing in the window reaches the page too; one outside it does not', async () => {
    mocks.acquire.mockResolvedValue(okAcquire)
    // The window is 10–34 s. A card at 33–60% from 9 to 12 s shows in it; one at 10–20% from 40 s does not.
    mocks.watch.mockResolvedValue({ ...okWatch, analysis: { ...okWatch.analysis, ownText: [{ top: 0.33, bottom: 0.6, from_seconds: 9, to_seconds: 12 }, { top: 0.1, bottom: 0.2, from_seconds: 40, to_seconds: 45 }] } })
    process.env.MORNING_VIDEO_KITS_ENABLED = 'true'
    try {
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      const clip = ((kitRender.mock.calls[0] as unknown[])[0] as Record<string, any>).clips[0]
      // With the seconds it shows for (a second longer at each end), for our subtitles to move off it only then.
      expect(clip.textBands).toEqual([{ top: expect.closeTo(633.6, 3), bottom: expect.closeTo(1152, 3), from: 8, to: 13 }])
    } finally {
      delete process.env.MORNING_VIDEO_KITS_ENABLED
    }
  })

  it('ENG-1171 — a chosen candidate\'s reel reuses its kept download and its watch: nothing is paid twice', async () => {
    candidateRow.value = {
      id: 'cand-1', platform: 'instagram', post_url: 'https://www.instagram.com/reel/x/', account: '@lovindubai', caption: 'c', source_caption: 'own caption',
      analysis: okWatch.analysis, window_start: 4, window_end: 28, window_reason: 'watched', trim_checked: true, trim_adjustments: [],
      source_storage_path: 'owner-1/vet-src.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/vet-src.mp4',
    }
    mocks.claim.mockResolvedValueOnce({ ...REEL, candidate_id: 'cand-1' })
    try {
      const { svc, downloads } = service()
      const out = await prepareReel(svc, 'reel-1')
      expect(out.status).toBe('ready')
      expect(mocks.acquire).not.toHaveBeenCalled()
      expect(mocks.watch).not.toHaveBeenCalled()
      expect(mocks.keep).not.toHaveBeenCalled()
      expect(downloads).toEqual(['ai_videos/owner-1/vet-src.mp4'])
      // Still charged as a reel (the watching itself is not charged to the client).
      expect(usage.charge).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'reel', cents: 4 }))
      const ready = (mocks.update.mock.calls.at(-1) as unknown[] | undefined)?.[2] as Record<string, unknown>
      expect(ready).toMatchObject({ status: 'ready', window_start: 4, window_end: 28, window_reason: 'watched' })
      // Only the reel's own costs: the candidate's download and watch are counted on the candidate.
      expect((ready.cost_refs as Array<{ provider: string }>).map((r) => r.provider)).toEqual(['openrouter', 'ffmpeg'])
    } finally {
      candidateRow.value = null
    }
  })

  it('ENG-1176 — a montage joins the lead and its other clips, credits every creator, and frees their files', async () => {
    const row = (id: string, account: string, extra: Record<string, unknown> = {}) => ({
      id, platform: 'instagram', post_url: `https://www.instagram.com/reel/${id}/`, account, caption: `caption ${id}`, source_caption: `own caption ${id}`,
      analysis: { ...okWatch.analysis, spoken_words: `words ${id}` }, window_start: 2, window_end: 32, window_reason: 'watched', trim_checked: true, trim_adjustments: [],
      source_storage_path: `owner-1/${id}.mp4`, source_storage_provider: 'supabase', source_video_url: `https://cdn/${id}.mp4`, ...extra,
    })
    candidateRow.value = row('cand-1', '@lead')
    memberRows.value = {
      'cand-2': row('cand-2', '@second', { platform: 'x', post_url: 'https://x.com/second/status/1111111111111111113' }),
      // Its file is gone: left out, the montage goes on with the rest.
      'cand-3': row('cand-3', '@gone', { source_storage_path: null }),
    }
    mocks.claim.mockResolvedValueOnce({ ...REEL, candidate_id: 'cand-1', montage_candidate_ids: ['cand-2', 'cand-3'] })
    try {
      const { svc, downloads, itemUpdates } = service()
      expect((await prepareReel(svc, 'reel-1')).status).toBe('ready')
      expect(downloads).toEqual(expect.arrayContaining(['ai_videos/owner-1/cand-1.mp4', 'ai_videos/owner-1/cand-2.mp4']))
      expect(mocks.acquire).not.toHaveBeenCalled()
      expect(mocks.watch).not.toHaveBeenCalled()
      // Two 30 s windows: each kept whole (60 s), joined once.
      expect(joinMock).toHaveBeenCalledTimes(1)
      expect((joinMock.mock.calls[0] as unknown[])[1]).toEqual([{ start: 2, end: 32 }, { start: 2, end: 32 }])
      // The joined file is drawn on as one clip, from its start.
      expect((mocks.render.mock.calls.at(-1) as unknown[])[0]).toMatchObject({ startSeconds: 0, durationSeconds: 60 })
      // Both creators are given to the caption writer, with both clips' words.
      const facts = ((mocks.copy.mock.calls.at(-1) as unknown[])[0] as { facts: Record<string, unknown> }).facts
      expect(facts).toMatchObject({ account: 'lead', alsoBy: [{ account: 'second', platform: 'x' }] })
      expect(facts.spokenWords).toMatch(/words cand-1[\s\S]*words cand-2/)
      // The joined file is the reel's own kept source; both clips' files are freed.
      expect(mocks.keep).toHaveBeenCalledTimes(1)
      const freed = itemUpdates.filter((u) => (u as { table: string }).table === 'editorial_video_candidates')
      // The lead's and the other clip's (the fake store does not remember a file already freed).
      expect(freed.length).toBeGreaterThanOrEqual(2)
      const ready = (mocks.update.mock.calls.at(-1) as unknown[])[2] as Record<string, unknown>
      expect(ready).toMatchObject({ status: 'ready', window_start: 0, window_end: 60, window_reason: 'Cut from 2 clips of the same story.' })
      expect(ready.montage_clips).toEqual([
        { account: '@lead', platform: 'instagram', post_url: 'https://www.instagram.com/reel/cand-1/', start: 2, end: 32 },
        { account: '@second', platform: 'x', post_url: 'https://x.com/second/status/1111111111111111113', start: 2, end: 32 },
      ])
      // The join's compute is recorded like a render's.
      expect((ready.cost_refs as Array<{ external_id: string }>).some((r) => r.external_id.includes(':reel-montage:'))).toBe(true)
    } finally {
      candidateRow.value = null
      memberRows.value = {}
    }
  })

  it('ENG-1176 — a montage whose join fails is the lead clip alone, not a failed video', async () => {
    candidateRow.value = {
      id: 'cand-1', platform: 'instagram', post_url: 'https://www.instagram.com/reel/x/', account: '@lead', caption: 'c', source_caption: 'c',
      analysis: okWatch.analysis, window_start: 4, window_end: 28, window_reason: 'watched', trim_checked: true, trim_adjustments: [],
      source_storage_path: 'owner-1/lead.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/lead.mp4',
    }
    memberRows.value = { 'cand-2': { ...candidateRow.value, id: 'cand-2', account: '@second', source_storage_path: 'owner-1/second.mp4' } }
    joinMock.mockRejectedValueOnce(new Error('ffmpeg exited 1'))
    mocks.claim.mockResolvedValueOnce({ ...REEL, candidate_id: 'cand-1', montage_candidate_ids: ['cand-2'] })
    try {
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      const ready = (mocks.update.mock.calls.at(-1) as unknown[])[2] as Record<string, unknown>
      expect(ready).toMatchObject({ window_start: 4, window_end: 28 })
      expect(ready.montage_clips).toBeUndefined()
      expect(((mocks.copy.mock.calls.at(-1) as unknown[])[0] as { facts: Record<string, unknown> }).facts.alsoBy).toBeUndefined()
      // Review: the other clip's kept file is not left behind.
      expect(mocks.del).toHaveBeenCalledWith('owner-1/second.mp4', 'supabase', expect.anything())
    } finally {
      candidateRow.value = null
      memberRows.value = {}
    }
  })

  it('ENG-1176 review — the same footage is never cut in twice, and a montage under the minimum is the lead alone', async () => {
    const row = (id: string, extra: Record<string, unknown> = {}) => ({
      id, platform: 'instagram', post_url: 'https://www.instagram.com/reel/same/', account: '@a', caption: 'c', source_caption: 'c',
      analysis: okWatch.analysis, window_start: 0, window_end: 30, window_reason: 'w', trim_checked: true, trim_adjustments: [],
      source_storage_path: `owner-1/${id}.mp4`, source_storage_provider: 'supabase', source_video_url: `https://cdn/${id}.mp4`, ...extra,
    })
    candidateRow.value = row('cand-1')
    memberRows.value = { 'cand-2': row('cand-2') }
    mocks.claim.mockResolvedValueOnce({ ...REEL, candidate_id: 'cand-1', montage_candidate_ids: ['cand-2'] })
    try {
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      expect(joinMock).not.toHaveBeenCalled()
      // Two 3.5 s windows would be a 7 s reel: under the minimum, so the lead is used alone.
      candidateRow.value = row('cand-1', { window_end: 3.5 })
      memberRows.value = { 'cand-2': row('cand-2', { post_url: 'https://www.instagram.com/reel/other/', window_end: 3.5 }) }
      mocks.claim.mockResolvedValueOnce({ ...REEL, candidate_id: 'cand-1', montage_candidate_ids: ['cand-2'] })
      await prepareReel(service().svc, 'reel-1')
      expect(joinMock).not.toHaveBeenCalled()
    } finally {
      candidateRow.value = null
      memberRows.value = {}
    }
  })

  it('ENG-1177 — the cover is taken at the main action, cleaned (ENG-1322: the poster\'s own logo kept), branded, and sent as the cover image', async () => {
    candidateRow.value = {
      id: 'cand-1', platform: 'instagram', post_url: 'https://www.instagram.com/reel/x/', account: '@lovindubai', caption: 'c', source_caption: 'c',
      analysis: { ...okWatch.analysis, main_action_seconds: 10.5, ownLogoCorners: ['bottom_right'], keepClear: [{ top: 0.35, bottom: 0.8, kind: 'face' }] },
      window_start: 4, window_end: 28, window_reason: 'w', trim_checked: true, trim_adjustments: [],
      source_storage_path: 'owner-1/vet-src.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/vet-src.mp4',
    }
    mocks.claim.mockResolvedValueOnce({ ...REEL, candidate_id: 'cand-1' })
    mocks.cover.mockResolvedValueOnce({ seconds: 6.4, png: Buffer.from('plain'), sharpness: 900 })
    // Cleaned on the second try: each edit is its own cost row.
    mocks.clean.mockResolvedValueOnce({ png: Buffer.from('cleaned'), note: 'Cover cleaned of text and logos.', attemptCosts: [0.016, 0.018], attempts: 2, cleared: { bands: [], corners: [] } })
    mocks.frame.mockResolvedValueOnce(Buffer.from('source-frame')).mockResolvedValueOnce(Buffer.from('branded-cover'))
    try {
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      // The main action, in reel time (10.5 s in the clip, the reel starting at 4 s).
      expect((mocks.cover.mock.calls.at(-1) as unknown[])[3]).toBe(6.5)
      // A fresh watch also hands the picker a look, for when the watch's moment is not in the reel.
      expect(typeof (mocks.cover.mock.calls.at(-1) as unknown[])[5]).toBe('function')
      // The SOURCE frame at that moment is what gets cleaned (not the branded reel).
      expect((mocks.frame.mock.calls[0] as unknown[])[2]).toBeCloseTo(4 + 6.4)
      // ENG-1322 — the poster's own logo corner is kept, never in what may be cleaned.
      expect(mocks.clean).toHaveBeenCalledWith(expect.objectContaining({ frame: Buffer.from('source-frame'), watchMask: null, ownCorners: ['bottom_right'], faces: [{ top: 0.35, bottom: 0.8, kind: 'face' }] }))
      // The brand layer is drawn on the cleaned frame by the same renderer, headline shown.
      expect(mocks.render).toHaveBeenCalledTimes(2)
      // Our logo still keeps out of the poster's corner: their logo is still there.
      expect((mocks.render.mock.calls[1] as unknown[])[0]).toMatchObject({ startSeconds: 0, durationSeconds: 8, ownLogoCorners: ['bottom_right'], keepClear: [{ top: 0.35, bottom: 0.8, kind: 'face' }] })
      expect(mocks.store).toHaveBeenCalledWith(expect.objectContaining({ stillBytes: Buffer.from('branded-cover') }))
      expect((mocks.create.mock.calls.at(-1) as unknown[])[1]).toMatchObject({ coverCleaned: true, coverSeconds: 6.4 })
      const ready = (mocks.update.mock.calls.at(-1) as unknown[])[2] as Record<string, unknown>
      expect(ready).toMatchObject({ cover_cleaned: true, cover_note: 'Cover cleaned of text and logos.', cover_source_seconds: 4 + 6.4 })
      expect(String(ready.cover_source_path)).toMatch(/^owner-1\/reel-cover-src-reel-1-/)
      // The clean-up's cost is on the reel (so it counts toward the $2 cap).
      const refs = ready.cost_refs as Array<{ external_id: string | null; cost_usd: number | null }>
      expect(refs.find((r) => r.cost_usd === 0.016)?.external_id).toBe('item-1:reel-cover:1:1')
      expect(refs.find((r) => r.cost_usd === 0.018)?.external_id).toBe('item-1:reel-cover:1:1:retry1')
    } finally {
      candidateRow.value = null
    }
  })

  it('ENG-1177 review — a headline change re-brands the KEPT cleaned frame (no second clean-up); outside a new trim, the plain frame', async () => {
    const kept = {
      ...REEL, content_output_id: 'out-1', status: 'making', headline: 'Rain', caption: 'c', window_start: 2, window_end: 30, source_seconds: 60, source_width: 1080, source_height: 1920,
      source_video_url: 'https://cdn/src.mp4', source_storage_path: 'o/src.mp4', source_storage_provider: 'supabase', template: 'headline_top', style_id: null,
      analysis: { ...okWatch.analysis, ownLogoCorners: ['bottom_right'] },
      cover_cleaned: true, cover_source_path: 'owner-1/reel-cover-src-1.png', cover_source_seconds: 12, cover_cleared: { bands: [], corners: ['bottom_right'] },
    }
    mocks.claim.mockResolvedValueOnce({ ...kept, edit: { kind: 'headline', headline: 'New words', requested_by: 'u', requested_at: 'now' } })
    mocks.frame.mockResolvedValueOnce(Buffer.from('branded-cover'))
    const { svc, downloads } = service()
    expect((await prepareReel(svc, 'reel-1')).status).toBe('ready')
    expect(mocks.clean).not.toHaveBeenCalled()
    expect(downloads).toContain('ai_videos/owner-1/reel-cover-src-1.png')
    expect((mocks.cover.mock.calls.at(-1) as unknown[])[3]).toBe(10)
    // The cover's layout may use the cleared corner.
    expect((mocks.render.mock.calls[1] as unknown[])[0]).toMatchObject({ ownLogoCorners: [] })
    // The cover's time is the kept frame's own (12 s in the source, the reel from 2 s), not a nearby pick.
    expect((mocks.update.mock.calls.at(-1) as unknown[])[2]).toMatchObject({ cover_cleaned: true, cover_seconds: 10 })

    vi.clearAllMocks()
    mocks.claim.mockResolvedValueOnce({ ...kept, edit: { kind: 'trim', start: 20, end: 40, requested_by: 'u', requested_at: 'now' } })
    mocks.probe.mockResolvedValue({ durationSeconds: 60, width: 1080, height: 1920, hasAudio: true })
    expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
    expect(mocks.clean).not.toHaveBeenCalled()
    expect((mocks.update.mock.calls.at(-1) as unknown[])[2]).toMatchObject({ cover_cleaned: false, cover_note: 'The cleaned cover is outside the new trim, so the plain frame is used.' })
  })

  it('ENG-1177 — a frame the watch saw nothing on is still looked at; nothing found = the plain frame, no note; a refused clean-up keeps the plain frame with the reason', async () => {
    mocks.acquire.mockResolvedValue(okAcquire)
    expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
    // The watch found nothing, but the frame is checked anyway (it missed "to be continued" and LED boards on 4cca57f0).
    expect(mocks.clean).toHaveBeenCalledWith(expect.objectContaining({ watchMask: null }))
    expect((mocks.update.mock.calls.at(-1) as unknown[])[2]).toMatchObject({ cover_cleaned: false, cover_note: null })

    mocks.watch.mockResolvedValueOnce({ ...okWatch, analysis: { ...okWatch.analysis, ownLogoCorners: ['top_left'] } })
    mocks.clean.mockResolvedValueOnce({ png: null, note: 'The clean-up changed a face, so the plain frame is used.', attemptCosts: [0.016], attempts: 1 })
    mocks.claim.mockResolvedValueOnce({ ...REEL })
    expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
    expect((mocks.update.mock.calls.at(-1) as unknown[])[2]).toMatchObject({ cover_cleaned: false, cover_note: 'The clean-up changed a face, so the plain frame is used.' })
  })

  it('ENG-1182 — a chat reel is made from its kept clip: no morning charge or cap, no plan item, its piece in the conversation', async () => {
    chatMocks.claim.mockResolvedValueOnce({
      ...REEL, plan_item_id: null, plan_id: null, plan_date: null, origin: 'chat', requested_by: 'user-9', conversation_id: 'conv-1',
      chat_request: { story: 'Rain' }, chat_charge: { status: 'ok' }, chat_stage: 'making',
      source_post_url: 'https://x.com/creator/status/1111111111111111112', platform: 'x', account: '@creator',
      source_storage_path: 'user-9/chat-src.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/chat-src.mp4',
      window_start: 3, window_end: 27, window_reason: 'w', trim_checked: true, trim_adjustments: [], analysis: okWatch.analysis,
    })
    const { svc, itemUpdates, downloads } = service()
    const out = await prepareReel(svc, 'reel-1', new Date(), { chat: true })
    expect(out.status).toBe('ready')
    expect(mocks.claim).not.toHaveBeenCalled()
    expect(mocks.spend).not.toHaveBeenCalled()
    expect(usage.charge).not.toHaveBeenCalled()
    expect(mocks.acquire).not.toHaveBeenCalled()
    expect(mocks.watch).not.toHaveBeenCalled()
    expect(downloads).toEqual(['ai_videos/user-9/chat-src.mp4'])
    expect((mocks.create.mock.calls.at(-1) as unknown[])[1]).toMatchObject({ conversationId: 'conv-1', ownerUserId: 'user-9', planItemId: null })
    // No plan item to link, and the cost keys name the reel.
    expect(itemUpdates.filter((u) => (u as { table: string }).table === 'daily_plan_items')).toHaveLength(0)
    const ready = (mocks.update.mock.calls.at(-1) as unknown[])[2] as Record<string, unknown>
    expect((ready.cost_refs as Array<{ external_id: string | null }>).some((r) => r.external_id?.startsWith('reel-1:reel-compose:'))).toBe(true)
    expect(chatMocks.refund).not.toHaveBeenCalled()
    // Review: the piece exists → the charge is settled at once (no later failure can refund it).
    expect(chatMocks.settle).toHaveBeenCalledWith(expect.anything(), 'reel-1', 'out-9')
  })

  it('ENG-1442 — a clip pasted into chat keeps its own captions on the cover; a searched one has them cleaned off (Andre, 19 Oct)', async () => {
    const chatReel = (analysis: Record<string, unknown>) => ({
      ...REEL, plan_item_id: null, plan_id: null, plan_date: null, origin: 'chat', requested_by: 'user-9', conversation_id: 'conv-1',
      chat_request: { story: null, postUrl: 'https://x.com/creator/status/1111111111111111112' }, chat_charge: { status: 'ok' }, chat_stage: 'making',
      source_post_url: 'https://x.com/creator/status/1111111111111111112', platform: 'x', account: '@creator',
      source_storage_path: 'user-9/chat-src.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/chat-src.mp4',
      window_start: 3, window_end: 27, window_reason: 'w', trim_checked: true, trim_adjustments: [], analysis,
    })
    const captions = { kind: 'captions', top: 0.7, bottom: 0.8, left: 0, right: 1, from_seconds: null, to_seconds: null }
    chatMocks.claim.mockResolvedValueOnce(chatReel({ ...okWatch.analysis, clutter: [captions], pasted: true }))
    mocks.clean.mockResolvedValueOnce({ png: Buffer.from('cleaned'), note: 'Cover cleaned of text and logos.', attemptCosts: [0.016], attempts: 1, cleared: { bands: [], corners: [] } })
    expect((await prepareReel(service().svc, 'reel-1', new Date(), { chat: true })).status).toBe('ready')
    // Its captions are not in what may change, and the look keeps its added words.
    const pastedCall = (mocks.clean.mock.calls[0] as unknown[])[0] as { keepOwnWords?: boolean; watchMask: { bands: Array<{ top: number }> } | null }
    expect(pastedCall.keepOwnWords).toBe(true)
    expect((pastedCall.watchMask?.bands ?? []).some((band) => band.top === 0.7)).toBe(false)
    const pastedReady = (mocks.update.mock.calls.at(-1) as unknown[])[2] as Record<string, unknown>
    expect(pastedReady).toMatchObject({ status: 'ready', cover_note: "Cover cleaned of logos and advertising; the clip's own captions are kept." })
    // The flag stays on the saved row, so a retry keeps the rule.
    expect(pastedReady.analysis).toMatchObject({ pasted: true })

    // The same clip found by a search: its captions are cleaned off the cover as before (the 15 Oct cover rule).
    mocks.clean.mockClear()
    chatMocks.claim.mockResolvedValueOnce(chatReel({ ...okWatch.analysis, clutter: [captions] }))
    expect((await prepareReel(service().svc, 'reel-1', new Date(), { chat: true })).status).toBe('ready')
    const searchedCall = (mocks.clean.mock.calls[0] as unknown[])[0] as { keepOwnWords?: boolean; watchMask: { bands: Array<{ top: number }> } | null }
    expect(searchedCall.keepOwnWords).toBe(false)
    expect((searchedCall.watchMask?.bands ?? []).some((band) => band.top === 0.7)).toBe(true)
  })

  it('ENG-1182 — a chat reel that cannot be made is refunded', async () => {
    chatMocks.claim.mockResolvedValueOnce({
      ...REEL, plan_item_id: null, plan_id: null, plan_date: null, origin: 'chat', requested_by: 'user-9', conversation_id: 'conv-1',
      chat_request: { story: 'Rain' }, chat_charge: { status: 'ok' }, chat_stage: 'making',
      source_storage_path: 'user-9/chat-src.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/chat-src.mp4',
      window_start: 3, window_end: 27, analysis: okWatch.analysis,
    })
    mocks.render.mockRejectedValueOnce(new ComposeError('That clip has no sound'))
    const out = await prepareReel(service().svc, 'reel-1', new Date(), { chat: true })
    expect(out.status).toBe('failed')
    expect(chatMocks.refund).toHaveBeenCalledTimes(1)
  })

  it('ENG-1176 review — a trim that cuts out a whole credited clip is refused', async () => {
    const clips = [{ account: '@a', platform: 'instagram' as const, post_url: 'u1', start: 0, end: 20 }, { account: '@b', platform: 'x' as const, post_url: 'u2', start: 5, end: 25 }]
    expect(montageClipsLeftOut(clips, { startSeconds: 0, endSeconds: 40 })).toBe(0)
    expect(montageClipsLeftOut(clips, { startSeconds: 10, endSeconds: 25 })).toBe(0)
    expect(montageClipsLeftOut(clips, { startSeconds: 0, endSeconds: 15 })).toBe(1)
    expect(montageClipsLeftOut(null, { startSeconds: 0, endSeconds: 5 })).toBe(0)
    mocks.claim.mockResolvedValueOnce({
      ...REEL, content_output_id: 'out-1', status: 'making', headline: 'Rain', caption: 'c', window_start: 0, window_end: 40, source_seconds: 40, source_width: 1080, source_height: 1920,
      source_video_url: 'https://cdn/src.mp4', source_storage_path: 'o/src.mp4', source_storage_provider: 'supabase', template: 'headline_top', montage_clips: clips,
      edit: { kind: 'trim', start: 0, end: 15, requested_by: 'u', requested_at: 'now' },
    })
    mocks.probe.mockResolvedValue({ durationSeconds: 40, width: 1080, height: 1920, hasAudio: true })
    expect((await prepareReel(service().svc, 'reel-1')).status).toBe('failed')
    expect(mocks.render).not.toHaveBeenCalled()
  })

  it('ENG-1176 review / ENG-1317 — a style switch never cuts a montage short: the style\'s length no longer cuts a reel at all', async () => {
    const recipe = { layout: 'full', headline: { show: true, position: 'top', timing: 'whole', seconds: 4, box: { shape: 'rounded', fill: 'accent', opacity: 0.9, bar: 'none' }, text: { colour: 'auto', case: 'as_written' } }, logo: { show: true, corner: 'auto' }, endCard: { show: false, seconds: 2 }, pacing: { maxSeconds: 30 }, seenOnScreenSourceTag: false }
    styleMock.resolve = vi.fn(async () => ({ ref: 'style-9', template: 'headline_top', recipe, styleId: 'style-9', name: 'Short' }))
    mocks.claim.mockResolvedValueOnce({
      ...REEL, content_output_id: 'out-1', status: 'making', headline: 'Rain', caption: 'c', window_start: 0, window_end: 55, source_seconds: 55, source_width: 1080, source_height: 1920,
      source_video_url: 'https://cdn/src.mp4', source_storage_path: 'o/src.mp4', source_storage_provider: 'supabase', template: 'headline_top', style_id: null,
      montage_clips: [{ account: '@a', platform: 'instagram', post_url: 'u1', start: 0, end: 30 }, { account: '@b', platform: 'x', post_url: 'u2', start: 0, end: 25 }],
      edit: { kind: 'style', ref: 'style-9', requested_by: 'u', requested_at: 'now' },
    })
    try {
      const out = await prepareReel(service().svc, 'reel-1')
      expect('reason' in out ? out.reason : '').not.toMatch(/longer than that style/)
    } finally {
      styleMock.resolve = null
    }
  })

  it('ENG-1230 — a download over the bucket\'s limit is kept after the watch, cut to its window, and the reel is made from that copy on its timeline', async () => {
    fileSizes.set('/tmp/x.mp4', 62_893_481)
    mocks.acquire.mockResolvedValue(okAcquire)
    // The download (285 s), then the kept copy (90 s).
    mocks.probe.mockResolvedValueOnce({ durationSeconds: 285, width: 960, height: 720, hasAudio: true })
      .mockResolvedValueOnce({ durationSeconds: 90, width: 960, height: 720, hasAudio: true })
    mocks.watch.mockResolvedValueOnce({
      ...okWatch,
      window: { startSeconds: 200, endSeconds: 230, reason: 'r', trimChecked: true, adjustments: [] },
      analysis: { ...okWatch.analysis, main_action_seconds: 215, sentence_end_seconds: [120, 229.5] },
    })
    try {
      const { svc, ledgerInserts } = service()
      expect((await prepareReel(svc, 'reel-1')).status).toBe('ready')
      // Nothing over the limit reached the bucket: one upload, of the copy, after the watch.
      expect(mocks.keep).toHaveBeenCalledTimes(1)
      expect(mocks.watch.mock.invocationCallOrder[0]).toBeLessThan(mocks.keep.mock.invocationCallOrder[0])
      expect(shrinkMock).toHaveBeenCalledWith('/tmp/x.mp4', '/tmp/x.mp4.kept.mp4', expect.objectContaining({ fromSeconds: 170, seconds: 90 }), expect.any(Number))
      // The reel is drawn from the copy, its window moved onto it (200 s → 30 s).
      expect((mocks.render.mock.calls.at(-1) as unknown[])[0]).toMatchObject({ clipPath: '/tmp/x.mp4.kept.mp4', startSeconds: 30, durationSeconds: 30, sentenceEnds: [29.5] })
      // The row: the copy, its length, and the window in its time — what a later trim or style switch reads.
      expect(mocks.update.mock.calls.some((call) => {
        const patch = (call as unknown[])[2] as Record<string, unknown>
        return patch.source_seconds === 90 && typeof patch.source_storage_path === 'string'
      })).toBe(true)
      const ready = (mocks.update.mock.calls.at(-1) as unknown[])[2] as Record<string, unknown>
      expect(ready).toMatchObject({ status: 'ready', window_start: 30, window_end: 60 })
      expect(ready.analysis).toMatchObject({ main_action_seconds: 45, kept_cut: { from_seconds: 170, seconds: 90, original_seconds: 285 } })
      // The copy's compute is recorded like a render's.
      expect(ledgerInserts.some((row) => String((row as { external_id: string }).external_id).includes(':reel-keep:'))).toBe(true)
    } finally {
      fileSizes.clear()
    }
  })

  it('ENG-1230 — an under-limit download is kept as it is, before the watch', async () => {
    mocks.acquire.mockResolvedValue(okAcquire)
    expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
    expect(shrinkMock).not.toHaveBeenCalled()
    expect(mocks.keep).toHaveBeenCalledTimes(1)
    expect(mocks.keep.mock.invocationCallOrder[0]).toBeLessThan(mocks.watch.mock.invocationCallOrder[0])
    expect((mocks.render.mock.calls.at(-1) as unknown[])[0]).toMatchObject({ clipPath: '/tmp/x.mp4', startSeconds: 10 })
  })

  it('ENG-1173 — a clean copy is credited to the ORIGINAL creator, and planned clutter is cropped off first', async () => {
    candidateRow.value = {
      id: 'cand-1', platform: 'instagram', post_url: 'https://www.instagram.com/reel/x/', account: '@cluttered', caption: 'c', source_caption: 'c',
      analysis: { ...okWatch.analysis, keepClear: [{ top: 0.2, bottom: 0.6, kind: 'face' }], credit: { account: '@creator', post_url: 'https://x.com/creator/status/1111111111111111112', platform: 'x' }, clean_plan: { kind: 'crop', top: 0, bottom: 0.22, note: 'n' } },
      window_start: 4, window_end: 28, window_reason: 'w', trim_checked: true, trim_adjustments: [],
      source_storage_path: 'owner-1/vet-src.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/vet-src.mp4',
    }
    mocks.claim.mockResolvedValueOnce({ ...REEL, candidate_id: 'cand-1' })
    try {
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      // Only the window (4–28 s) with 3 s either side is encoded…
      expect(cropMock).toHaveBeenCalledWith(expect.any(String), expect.stringMatching(/cropped\.mp4$/), { top: 0, bottom: 0.22 }, expect.any(Number), { startSeconds: 1, durationSeconds: 30 }, [])
      // …the window moves with it, and the cropped file is the reel's own kept source.
      expect((mocks.render.mock.calls.at(-1) as unknown[])[0]).toMatchObject({ startSeconds: 3 })
      expect(mocks.keep).toHaveBeenCalledTimes(1)
      expect((mocks.copy.mock.calls.at(-1) as unknown[])[0]).toMatchObject({ facts: { account: 'creator', platform: 'x' } })
      const render = (mocks.render.mock.calls.at(-1) as unknown[])[0] as { keepClear: Array<{ top: number }> }
      expect(render.keepClear[0].top).toBeCloseTo(0.2 / 0.78)
      expect((mocks.create.mock.calls.at(-1) as unknown[])[1]).toMatchObject({ footage: { source_post_url: 'https://x.com/creator/status/1111111111111111112', owner_handle: '@creator' } })
      // The card names whom the caption credits.
      expect((mocks.update.mock.calls.at(-1) as unknown[])[2]).toMatchObject({ account: '@creator', platform: 'x', source_post_url: 'https://x.com/creator/status/1111111111111111112' })
    } finally {
      candidateRow.value = null
    }
  })

  it('ENG-1175 — a style switch re-renders the kept clip in the chosen style, and the reel records it', async () => {
    const recipe = { layout: 'full', headline: { show: true, position: 'top', timing: 'first_seconds', seconds: 3, box: { shape: 'rounded', fill: 'accent', opacity: 0.9, bar: 'none' }, text: { colour: 'auto', case: 'upper' } }, logo: { show: true, corner: 'auto' }, endCard: { show: false, seconds: 2 }, pacing: { maxSeconds: 20 }, seenOnScreenSourceTag: false }
    const resolve = vi.fn(async () => ({ ref: 'style-9', template: 'headline_top', recipe, styleId: 'style-9', name: 'Breaking' }))
    styleMock.resolve = resolve
    mocks.claim.mockResolvedValueOnce({
      ...REEL, content_output_id: 'out-1', status: 'making', headline: 'Rain', caption: 'c', window_start: 2, window_end: 40, source_seconds: 60, source_width: 1080, source_height: 1920,
      source_video_url: 'https://cdn/src.mp4', source_storage_path: 'o/src.mp4', source_storage_provider: 'supabase', template: 'headline_top', style_id: null,
      edit: { kind: 'style', ref: 'style-9', requested_by: 'u', requested_at: 'now' },
    })
    try {
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      expect(resolve).toHaveBeenCalledWith(expect.anything(), 'ws-1', null, 'style-9')
      // No download and no watch: the kept clip. ENG-1317 (Andre, 14 Oct): the style's 20 s never
      // shortens a reel; the 38 s window is the story's length.
      expect(mocks.acquire).not.toHaveBeenCalled()
      expect((mocks.render.mock.calls.at(-1) as unknown[])[0]).toMatchObject({ recipe, startSeconds: 2, durationSeconds: 38 })
      expect((mocks.update.mock.calls.at(-1) as unknown[])[2]).toMatchObject({ status: 'ready', style_id: 'style-9', window_end: 40 })
    } finally {
      styleMock.resolve = null
    }
  })

  it('ENG-1846 — a style switch asked with a new headline and trim: one render in the new style, with both', async () => {
    const recipe = { layout: 'full', headline: { show: true, position: 'top', timing: 'whole', seconds: 3, box: { shape: 'rounded', fill: 'accent', opacity: 0.9, bar: 'none' }, text: { colour: 'auto', case: 'as_written' } }, logo: { show: true, corner: 'auto' }, endCard: { show: false, seconds: 2 }, pacing: { maxSeconds: 20 }, seenOnScreenSourceTag: false }
    const resolve = vi.fn(async () => ({ ref: 'style-9', template: 'headline_top', recipe, styleId: 'style-9', name: 'Breaking' }))
    styleMock.resolve = resolve
    mocks.claim.mockResolvedValueOnce({
      ...REEL, content_output_id: 'out-1', status: 'making', headline: 'Rain', caption: 'c', window_start: 2, window_end: 40, source_seconds: 60, source_width: 1080, source_height: 1920,
      source_video_url: 'https://cdn/src.mp4', source_storage_path: 'o/src.mp4', source_storage_provider: 'supabase', template: 'headline_top', style_id: null,
      edit: { kind: 'changes', headline: 'Heavy rain floods the souk', trim: { start: 4, end: 30 }, style: 'style-9', requested_by: 'u', requested_at: 'now' },
    })
    try {
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      expect(resolve).toHaveBeenCalledWith(expect.anything(), 'ws-1', null, 'style-9')
      expect(mocks.render).toHaveBeenCalledTimes(1)
      expect((mocks.render.mock.calls.at(-1) as unknown[])[0]).toMatchObject({ recipe, headline: 'Heavy rain floods the souk', startSeconds: 4, durationSeconds: 26 })
      expect((mocks.update.mock.calls.at(-1) as unknown[])[2]).toMatchObject({ status: 'ready', style_id: 'style-9', headline: 'Heavy rain floods the souk', window_start: 4, window_end: 30, version: 2 })
    } finally {
      styleMock.resolve = null
    }
  })

  it('ENG-1202 — a style switch on a subtitled reel reuses its kept words: no second transcription', async () => {
    const base = (await import('../reel-style-recipe')).BUILT_IN_RECIPES.headline_top
    const recipe = { ...base, subtitles: { show: true, style: 'lines' as const, box: 'none' as const, highlight: 'accent' as const, case: 'as_written' as const } }
    styleMock.resolve = vi.fn(async () => ({ ref: 'style-9', template: 'headline_top', recipe, styleId: 'style-9', name: 'Talky' }))
    subtitleMock.mockClear()
    mocks.claim.mockResolvedValueOnce({
      ...REEL, content_output_id: 'out-1', status: 'making', headline: 'Rain', caption: 'c', window_start: 2, window_end: 30, source_seconds: 60, source_width: 1080, source_height: 1920,
      source_video_url: 'https://cdn/src.mp4', source_storage_path: 'o/src.mp4', source_storage_provider: 'supabase', template: 'headline_top', style_id: null,
      analysis: okWatch.analysis,
      subtitle_words: { storage_path: 'o/src.mp4', from: 2, to: 30, words: [{ text: 'Kept', start: 3, end: 3.4 }] },
      edit: { kind: 'style', ref: 'style-9', requested_by: 'u', requested_at: 'now' },
    })
    try {
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      expect(subtitleMock).not.toHaveBeenCalled()
      expect((mocks.render.mock.calls.at(-1) as unknown[])[0]).toMatchObject({ spokenWords: [{ text: 'Kept', start: 1, end: 1.4 }] })
    } finally {
      styleMock.resolve = null
    }
  })

  it('ENG-1199 review — a change to a finished montage never decides subtitles from the lead alone: kept words or none', async () => {
    const base = (await import('../reel-style-recipe')).BUILT_IN_RECIPES.headline_top
    const recipe = { ...base, subtitles: { show: true, style: 'lines' as const, box: 'none' as const, highlight: 'accent' as const, case: 'as_written' as const } }
    styleMock.resolve = vi.fn(async () => ({ ref: 'style-9', template: 'headline_top', recipe, styleId: 'style-9', name: 'Talky' }))
    const montageReel = {
      ...REEL, content_output_id: 'out-1', status: 'making', headline: 'Rain', caption: 'c', window_start: 0, window_end: 30, source_seconds: 30, source_width: 1080, source_height: 1920,
      source_video_url: 'https://cdn/src.mp4', source_storage_path: 'o/src.mp4', source_storage_provider: 'supabase', template: 'headline_top', style_id: null,
      analysis: okWatch.analysis,
      montage_clips: [{ account: '@a', platform: 'instagram', post_url: 'u1', start: 0, end: 15 }, { account: '@b', platform: 'x', post_url: 'u2', start: 0, end: 15 }],
      edit: { kind: 'style', ref: 'style-9', requested_by: 'u', requested_at: 'now' },
    }
    try {
      subtitleMock.mockClear()
      mocks.claim.mockResolvedValueOnce({ ...montageReel })
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      expect(subtitleMock).not.toHaveBeenCalled()
      expect((mocks.render.mock.calls.at(-1) as unknown[])[0]).toMatchObject({ spokenWords: null })
      mocks.claim.mockResolvedValueOnce({ ...montageReel, subtitle_words: { storage_path: 'o/src.mp4', from: 0, to: 30, words: [{ text: 'Joined', start: 2, end: 2.5 }] } })
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      expect(subtitleMock).not.toHaveBeenCalled()
      expect((mocks.render.mock.calls.at(-1) as unknown[])[0]).toMatchObject({ spokenWords: [{ text: 'Joined', start: 2 }] })
    } finally {
      styleMock.resolve = null
    }
  })

  it('ENG-1175 review — a switch to a style that is gone is refused, not made in another look', async () => {
    styleMock.resolve = vi.fn(async () => ({ ref: 'builtin:headline_top', template: 'headline_top', recipe: null, styleId: null, name: 'Headline on top', wantedMissing: true }))
    mocks.claim.mockResolvedValueOnce({
      ...REEL, content_output_id: 'out-1', status: 'making', headline: 'Rain', caption: 'c', window_start: 2, window_end: 40, source_seconds: 60, source_width: 1080, source_height: 1920,
      source_video_url: 'https://cdn/src.mp4', source_storage_path: 'o/src.mp4', source_storage_provider: 'supabase', template: 'headline_top', style_id: null,
      edit: { kind: 'style', ref: 'style-gone', requested_by: 'u', requested_at: 'now' },
    })
    try {
      const out = await prepareReel(service().svc, 'reel-1')
      expect(out.status).toBe('failed')
      expect(mocks.render).not.toHaveBeenCalled()
    } finally {
      styleMock.resolve = null
    }
  })

  it('ENG-1175 review — a style deleted while the video was made is not recorded on it', async () => {
    const recipe = { layout: 'full', headline: { show: true, position: 'top', timing: 'whole', seconds: 4, box: { shape: 'rounded', fill: 'accent', opacity: 0.9, bar: 'none' }, text: { colour: 'auto', case: 'upper' } }, logo: { show: true, corner: 'auto' }, endCard: { show: false, seconds: 2 }, pacing: { maxSeconds: 60 }, seenOnScreenSourceTag: false }
    styleMock.resolve = vi.fn(async () => ({ ref: 'style-9', template: 'headline_top', recipe, styleId: 'style-9', name: 'Breaking' }))
    savedStyles.clear()
    mocks.acquire.mockResolvedValue(okAcquire)
    try {
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      expect((mocks.update.mock.calls.at(-1) as unknown[])[2]).toMatchObject({ style_id: null, template: null })
    } finally {
      styleMock.resolve = null
      savedStyles.add('style-9')
    }
  })

  it('ENG-1171 — a candidate whose kept download is gone falls back to downloading and watching', async () => {
    candidateRow.value = { id: 'cand-1', platform: 'instagram', analysis: null, source_storage_path: null }
    mocks.claim.mockResolvedValueOnce({ ...REEL, candidate_id: 'cand-1' })
    mocks.acquire.mockResolvedValue(okAcquire)
    try {
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      expect(mocks.acquire).toHaveBeenCalledTimes(1)
      expect(mocks.watch).toHaveBeenCalledTimes(1)
    } finally {
      candidateRow.value = null
    }
  })

  it('ENG-1229 — a watch held for times past the clip\'s end is not made from a guessed window: skipped with the reason, refunded', async () => {
    const held = 'The agent\'s timings for this clip ran past the end of the video (it named 443 s in a 285 s clip), so it is not used.'
    mocks.acquire.mockResolvedValue(okAcquire)
    mocks.watch.mockResolvedValueOnce({ ...okWatch, analysis: null, held, window: { startSeconds: 0, endSeconds: 60, reason: 'x', trimChecked: false, adjustments: [] } })
    const out = await prepareReel(service().svc, 'reel-1')
    expect(out).toMatchObject({ status: 'skipped', reason: held })
    expect(mocks.render).not.toHaveBeenCalled()
    expect(chatMocks.refund).toHaveBeenCalledTimes(1)
    expect((chatMocks.refund.mock.calls[0] as unknown[])[3]).toBe('Morning video reel')
  })

  it('a failed download is retried once, and BOTH runs are on the row', async () => {
    mocks.acquire.mockResolvedValueOnce({ ok: false, code: 'vendor_error', reason: 'fetch failed', runId: 'run-0', costUsd: 0.001 }).mockResolvedValueOnce(okAcquire)
    const out = await prepareReel(service().svc, 'reel-1')
    expect(mocks.acquire).toHaveBeenCalledTimes(2)
    expect(out.status).toBe('ready')
    const ready = (mocks.update.mock.calls.at(-1) as unknown[] | undefined)?.[2] as { cost_refs: Array<{ provider: string; external_id: string | null }> }
    expect(ready.cost_refs.filter((r) => r.provider === 'apify').map((r) => r.external_id)).toEqual(['run-0', 'run-a'])
  })

  it.each(['indeterminate', 'unavailable'])('a %s download is NOT retried: it may still be running, or cannot succeed', async (code) => {
    mocks.acquire.mockResolvedValue({ ok: false, code, reason: 'x' })
    const out = await prepareReel(service().svc, 'reel-1')
    expect(mocks.acquire).toHaveBeenCalledTimes(1)
    expect(out.status).toBe('failed')
    const failed = (mocks.update.mock.calls.at(-1) as unknown[] | undefined)?.[2] as { cost_refs: Array<{ recorded: boolean; cost_usd: number | null }> }
    // A failure with no run id is an UNKNOWN cost, never zero.
    expect(failed.cost_refs).toEqual([{ provider: 'apify', external_id: null, cost_usd: null, recorded: false }])
  })

  it('ENG-1154 — a render that times out is tried once more, and BOTH renders are on the ledger', async () => {
    mocks.acquire.mockResolvedValue(okAcquire)
    const ok = await mocks.render()
    mocks.render.mockReset()
    mocks.render.mockRejectedValueOnce(new ComposeError('Video composition timed out.')).mockResolvedValueOnce(ok)
    const { svc, ledgerInserts } = service()
    const out = await prepareReel(svc, 'reel-1')
    expect(out.status).toBe('ready')
    expect(mocks.render).toHaveBeenCalledTimes(2)
    const composes = (ledgerInserts as Array<{ operation?: string; external_id?: string }>).filter((row) => row.operation === 'reel_compose')
    expect(composes.map((row) => row.external_id)).toEqual([expect.stringMatching(/:reel-compose:\d+:\d+$/), expect.stringMatching(/:reel-compose:\d+:\d+:retry$/)])
  })

  it('a long reel gets 6 s of render a second (a 60 s chat reel timed out at 120 s, 10 Oct; ENG-1698: wide full HD at ~4.6 s on production), never past the slot', () => {
    expect(renderLimitMs(20, 270_000)).toBe(120_000)
    // ENG-1698 — 360 s for a 60 s reel in a slot of its own, inside the slot.
    expect(renderLimitMs(60, 420_000)).toBe(360_000)
    expect(renderLimitMs(60, 270_000)).toBe(230_000)
    expect(renderLimitMs(60, 150_000)).toBe(110_000)
    // ENG-1698 — production, 26 Oct: a 33.25 s reel from a 1920×1080 clip was given 133 s and timed out twice.
    expect(renderLimitMs(33.25, 420_000)).toBe(199_500)
  })

  it('ENG-1154 — each render gets an ffmpeg limit that fits the slot, never more than its reel is given (ENG-1698: 144 s for 24 s)', async () => {
    mocks.acquire.mockResolvedValue(okAcquire)
    await prepareReel(service().svc, 'reel-1')
    const limit = (mocks.render.mock.calls[0] as unknown as [{ timeoutMs: number }])[0].timeoutMs
    expect(limit).toBeGreaterThan(30_000)
    expect(limit).toBeLessThanOrEqual(144_000)
  })

  it('ENG-1154 — a render that fails still records the compute it used, and is not retried unless it timed out', async () => {
    mocks.acquire.mockResolvedValue(okAcquire)
    mocks.render.mockReset()
    mocks.render.mockRejectedValue(new ComposeError('ffmpeg exited with code 1'))
    const { svc, ledgerInserts } = service()
    const out = await prepareReel(svc, 'reel-1')
    expect(out.status).toBe('failed')
    expect(mocks.render).toHaveBeenCalledTimes(1)
    expect((ledgerInserts as Array<{ operation?: string }>).filter((row) => row.operation === 'reel_compose')).toHaveLength(1)
    const last = (mocks.update.mock.calls.at(-1) as unknown[] | undefined)?.[2] as { cost_refs: Array<{ provider: string }> }
    expect(last.cost_refs.map((r) => r.provider)).toContain('ffmpeg')
  })

  it('ENG-1154 — two timeouts in a row with all the time a reel is given: failed, with both renders recorded (ENG-1460: never queued again)', async () => {
    mocks.acquire.mockResolvedValue(okAcquire)
    mocks.render.mockReset()
    mocks.render.mockRejectedValue(new ComposeError('Video composition timed out.'))
    const { svc, ledgerInserts } = service()
    expect((await prepareReel(svc, 'reel-1')).status).toBe('failed')
    expect(mocks.render).toHaveBeenCalledTimes(2)
    expect((ledgerInserts as Array<{ operation?: string }>).filter((row) => row.operation === 'reel_compose')).toHaveLength(2)
    expect(dispatchMock).not.toHaveBeenCalled()
  })

  // ENG-1460 — a 60 s reel with 215 s left: the watch may start (210 s), and the render's limit is
  // cut by the slot (174 s, below the 180 s a 60 s reel is given).
  const squeezed = () => {
    mocks.acquire.mockResolvedValue(okAcquire)
    mocks.watch.mockResolvedValueOnce({ ...okWatch, window: { startSeconds: 0, endSeconds: 60, reason: 'r', trimChecked: true, adjustments: [] } })
    mocks.render.mockReset()
    mocks.render.mockRejectedValue(new ComposeError('The video timed out after 63 s and was stopped.'))
    return { deadlineMs: Date.now() + 215_000 }
  }

  it('ENG-1460 — a morning reel whose render the slot cut short is queued again in a slot of its own: charge given back, costs kept, the clip it kept deleted (prod, 20 Oct: A47 News lost its reel to a 63 s render)', async () => {
    const out = await prepareReel(service().svc, 'reel-1', new Date(), squeezed())
    // ENG-1698 — the render's own reason, not "could not be made".
    expect(out).toEqual({ status: 'requeued', reelId: 'reel-1', reason: 'The video timed out after 63 s and was stopped.' })
    expect(chatMocks.refund).toHaveBeenCalledWith(expect.anything(), { id: 'reel-1', chat_charge: expect.objectContaining({ usageRef: 'dd:x' }) }, 'requeued', 'Morning video reel')
    // The download it kept itself (o/src.mp4) is no one's: the next attempt keeps its own.
    expect(mocks.del).toHaveBeenCalledWith('o/src.mp4', 'supabase', expect.anything())
    const last = (mocks.update.mock.calls.at(-1) as unknown[])[2] as Record<string, unknown>
    expect(last).toMatchObject({ status: 'queued', claimed_at: null, source_storage_path: null, source_storage_provider: null, source_video_url: null })
    expect(last).not.toHaveProperty('error')
    expect((last.cost_refs as Array<{ provider: string }>).map((r) => r.provider)).toEqual(expect.arrayContaining(['apify', 'openrouter', 'ffmpeg']))
    // Never marked failed, so the card waits; and handed straight to a fresh slot.
    expect(mocks.update.mock.calls.some((call) => ((call as unknown[])[2] as { status?: string }).status === 'failed')).toBe(false)
    expect(dispatchMock).toHaveBeenCalledWith(['reel-1'])
  })

  it('ENG-1460 — a watched candidate\'s clip is only borrowed: queued again, it is never deleted, so the next attempt reuses it cleaned and trimmed (review)', async () => {
    candidateRow.value = {
      id: 'cand-1', platform: 'instagram', post_url: 'https://www.instagram.com/reel/x/', account: '@lovindubai', caption: 'c', source_caption: 'own caption',
      analysis: okWatch.analysis, window_start: 0, window_end: 60, window_reason: 'watched', trim_checked: true, trim_adjustments: [],
      source_storage_path: 'owner-1/vet-src.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/vet-src.mp4',
    }
    mocks.claim.mockResolvedValueOnce({ ...REEL, candidate_id: 'cand-1' })
    mocks.render.mockReset()
    mocks.render.mockRejectedValue(new ComposeError('Video composition timed out.'))
    try {
      // 214 s left: the render's limit (174 s) is under the 180 s a 60 s reel is given.
      const { svc, itemUpdates } = service()
      const out = await prepareReel(svc, 'reel-1', new Date(), { deadlineMs: Date.now() + 214_000 })
      expect(out.status).toBe('requeued')
      expect(mocks.del).not.toHaveBeenCalled()
      // The candidate still holds its clip for the next attempt.
      expect(itemUpdates.some((u) => (u as { table: string }).table === 'editorial_video_candidates')).toBe(false)
      expect(dispatchMock).toHaveBeenCalledWith(['reel-1'])
    } finally {
      candidateRow.value = null
    }
  })

  it('ENG-1460 — once its own cropped copy has replaced the watched clip, an attempt out of time fails as before: the next could only start from the raw post (review)', async () => {
    candidateRow.value = {
      id: 'cand-1', platform: 'instagram', post_url: 'https://www.instagram.com/reel/x/', account: '@cluttered', caption: 'c', source_caption: 'c',
      analysis: { ...okWatch.analysis, clean_plan: { kind: 'crop', top: 0, bottom: 0.22, note: 'n' } },
      window_start: 0, window_end: 60, window_reason: 'w', trim_checked: true, trim_adjustments: [],
      source_storage_path: 'owner-1/vet-src.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/vet-src.mp4',
    }
    mocks.claim.mockResolvedValueOnce({ ...REEL, candidate_id: 'cand-1' })
    mocks.render.mockReset()
    mocks.render.mockRejectedValue(new ComposeError('Video composition timed out.'))
    try {
      const out = await prepareReel(service().svc, 'reel-1', new Date(), { deadlineMs: Date.now() + 214_000 })
      expect(out.status).toBe('failed')
      expect(dispatchMock).not.toHaveBeenCalled()
    } finally {
      candidateRow.value = null
    }
  })

  // ENG-1873 — prod, 4 Nov: berita ks's morning reel failed for good when its clean-up crop was
  // killed at 60 s (ffmpeg at 0.43× on a busy instance); a plain execFile Error, not a render timeout.
  const croppedCandidate = () => ({
    id: 'cand-1', platform: 'x', post_url: 'https://x.com/a/status/1', account: '@cluttered', caption: 'c', source_caption: 'c',
    analysis: { ...okWatch.analysis, clean_plan: { kind: 'crop', top: 0, bottom: 0.22, note: 'n' } },
    window_start: 4, window_end: 28, window_reason: 'w', trim_checked: true, trim_adjustments: [],
    source_storage_path: 'owner-1/vet-src.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/vet-src.mp4',
  })
  const killedAtLimit = () => Object.assign(new Error('Command failed: ffmpeg … cropped.mp4'), { killed: true, signal: 'SIGTERM', code: null })

  it('ENG-1873 — a morning reel whose clean-up crop is killed at its limit is queued again and refunded, saying what timed out', async () => {
    candidateRow.value = croppedCandidate()
    mocks.claim.mockResolvedValueOnce({ ...REEL, candidate_id: 'cand-1' })
    cropMock.mockRejectedValueOnce(killedAtLimit())
    try {
      const out = await prepareReel(service().svc, 'reel-1')
      expect(out).toEqual({ status: 'requeued', reelId: 'reel-1', reason: "The clip's clean-up timed out after 60 s and was stopped." })
      expect(chatMocks.refund).toHaveBeenCalledWith(expect.anything(), { id: 'reel-1', chat_charge: expect.objectContaining({ usageRef: 'dd:x' }) }, 'requeued', 'Morning video reel')
      expect(mocks.render).not.toHaveBeenCalled()
      // The watched candidate's clip is only borrowed: kept for the next attempt.
      expect(mocks.del).not.toHaveBeenCalled()
      const last = (mocks.update.mock.calls.at(-1) as unknown[])[2] as Record<string, unknown>
      expect(last).toMatchObject({ status: 'queued', claimed_at: null })
      // The crop's compute is still on the row.
      expect((last.cost_refs as Array<{ provider: string }>).map((r) => r.provider)).toContain('ffmpeg')
      expect(mocks.update.mock.calls.some((call) => ((call as unknown[])[2] as { status?: string }).status === 'failed')).toBe(false)
      expect(dispatchMock).toHaveBeenCalledWith(['reel-1'])
    } finally {
      candidateRow.value = null
    }
  })

  it('ENG-1873 — a crop that fails for another reason (or on the second attempt) still fails, never queued again', async () => {
    candidateRow.value = croppedCandidate()
    try {
      mocks.claim.mockResolvedValueOnce({ ...REEL, candidate_id: 'cand-1' })
      cropMock.mockRejectedValueOnce(new Error('ffmpeg exited with code 1'))
      expect(await prepareReel(service().svc, 'reel-1')).toMatchObject({ status: 'failed', reason: 'The video could not be made.' })
      mocks.claim.mockResolvedValueOnce({ ...REEL, candidate_id: 'cand-1', attempts: 2 })
      cropMock.mockRejectedValueOnce(killedAtLimit())
      expect(await prepareReel(service().svc, 'reel-1')).toMatchObject({ status: 'failed', reason: "The clip's clean-up timed out after 60 s and was stopped." })
      expect(dispatchMock).not.toHaveBeenCalled()
    } finally {
      candidateRow.value = null
    }
  })

  it('ENG-1460 — the second attempt keeps the first one\'s costs on the row, is charged under its own key, and cut short again it fails', async () => {
    const firstCosts = [{ provider: 'openrouter', external_id: 'gen-first', cost_usd: 0.006, recorded: true }]
    mocks.claim.mockResolvedValueOnce({ ...REEL, attempts: 2, cost_refs: firstCosts })
    const out = await prepareReel(service().svc, 'reel-1', new Date(), squeezed())
    expect(out).toMatchObject({ status: 'failed', reason: 'The video timed out after 63 s and was stopped.' })
    expect(usage.charge).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ dedupeKey: 'reel:reel-1:2' }))
    const last = (mocks.update.mock.calls.at(-1) as unknown[])[2] as { status: string; cost_refs: Array<{ external_id: string | null }> }
    expect(last.status).toBe('failed')
    expect(last.cost_refs[0]).toMatchObject({ external_id: 'gen-first' })
    expect(last.cost_refs.length).toBeGreaterThan(1)
    expect(dispatchMock).not.toHaveBeenCalled()
  })

  it('ENG-1460 — a rescue (a clip swapped into a failed video) cut short is never queued again', async () => {
    const opts = squeezed()
    mocks.claim.mockResolvedValueOnce({ ...REEL, edit: { kind: 'swap', link: 'https://www.instagram.com/reel/y/' } })
    expect((await prepareReel(service().svc, 'reel-1', new Date(), opts)).status).toBe('failed')
    expect(mocks.update.mock.calls.some((call) => ((call as unknown[])[2] as { status?: string }).status === 'queued')).toBe(false)
  })

  it('ENG-1460 — a long reel keeps its render time after the watch (202 s for 24 s, 310 s for 60 s); a render is squeezed only when the slot cut its limit', () => {
    // ENG-1463 — at the measured full-HD pace (3 s a second of reel), the subtitles' transcript included.
    expect(afterWatchNeedsMs(24)).toBe(202_000)
    expect(afterWatchNeedsMs(60)).toBe(310_000)
    expect(afterWatchNeedsMs(0)).toBe(165_000)
    expect(renderNeedsMs(60)).toBe(220_000)
    expect(renderNeedsMs(10)).toBe(75_000)
    expect(renderSqueezed(60, 214_000)).toBe(true)
    // ENG-1698 — a 60 s reel is given 360 s; a 280 s slot leaves it 240 s, so it is squeezed (made again in a slot of its own).
    expect(renderSqueezed(60, 280_000)).toBe(true)
    expect(renderSqueezed(60, 420_000)).toBe(false)
    // ENG-1698 review — in a slot of its own after a ~100 s watch (280 s left for the render), a 60 s reel is not
    // squeezed: a fresh slot could give it no more, so a timeout there fails instead of spending a second slot.
    expect(renderSqueezed(60, 320_000)).toBe(false)
    expect(renderSqueezed(24, 280_000)).toBe(false)
    expect(renderSqueezed(24, 103_000)).toBe(true)
  })

  it('ENG-1463 — a reel in a slot of its own gets 420 s: after a 100 s download and watch, a 60 s reel from a full-HD clip still gets the rest of the slot, ~280 s (ENG-1698: wide full HD at ~4.6 s a second needs ~276 s)', async () => {
    const realNow = Date.now.bind(Date)
    let spent = 0
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + spent)
    try {
      mocks.acquire.mockResolvedValue(okAcquire)
      mocks.probe.mockResolvedValue({ durationSeconds: 85.73, width: 1920, height: 1080, hasAudio: true })
      // A fresh watch: an earlier test's unused one-off answer must not stand in for this slow one.
      mocks.watch.mockReset()
      mocks.watch.mockImplementationOnce(async () => {
        spent += 100_000
        return { ...okWatch, window: { startSeconds: 0, endSeconds: 60, reason: 'r', trimChecked: true, adjustments: [] } }
      })
      expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
      const limit = (mocks.render.mock.calls[0] as unknown as [{ timeoutMs: number }])[0].timeoutMs
      expect(limit).toBeGreaterThan(276_000)
      expect(limit).toBeLessThanOrEqual(280_000)
    } finally {
      clock.mockRestore()
    }
  })

  it('ENG-1463 — inside the sweep\'s shared slot (280 s from its start), after the same 100 s, the reel\'s render is cut to what is left', async () => {
    const realNow = Date.now.bind(Date)
    let spent = 0
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + spent)
    try {
      mocks.acquire.mockResolvedValue(okAcquire)
      mocks.probe.mockResolvedValue({ durationSeconds: 85.73, width: 1920, height: 1080, hasAudio: true })
      // A fresh watch: an earlier test's unused one-off answer must not stand in for this slow one.
      mocks.watch.mockReset()
      mocks.watch.mockImplementationOnce(async () => {
        spent += 100_000
        return { ...okWatch, window: { startSeconds: 0, endSeconds: 60, reason: 'r', trimChecked: true, adjustments: [] } }
      })
      await prepareReel(service().svc, 'reel-1', new Date(), { deadlineMs: Date.now() + 280_000 })
      // 180 s left, less the 40 s after the render.
      const limit = (mocks.render.mock.calls[0] as unknown as [{ timeoutMs: number }])[0].timeoutMs
      expect(limit).toBeLessThanOrEqual(140_000)
      expect(limit).toBeGreaterThan(130_000)
    } finally {
      clock.mockRestore()
    }
  })

  it('ENG-1463 review — a render that timed out with its whole limit is broken, not out of time: its shorter retry timing out too fails the reel, never queues it again', async () => {
    const realNow = Date.now.bind(Date)
    let spent = 0
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + spent)
    try {
      mocks.acquire.mockResolvedValue(okAcquire)
      mocks.probe.mockResolvedValue({ durationSeconds: 85.73, width: 1920, height: 1080, hasAudio: true })
      mocks.watch.mockReset()
      mocks.watch.mockResolvedValueOnce({ ...okWatch, window: { startSeconds: 0, endSeconds: 60, reason: 'r', trimChecked: true, adjustments: [] } })
      mocks.render.mockReset()
      // The first render uses its full 240 s; the retry starts with ~140 s left and is cut short.
      mocks.render.mockImplementationOnce(async () => { spent += 240_000; throw new ComposeError('The video timed out after 240 s and was stopped.') })
        .mockRejectedValueOnce(new ComposeError('The video timed out after 100 s and was stopped.'))
      const out = await prepareReel(service().svc, 'reel-1')
      expect(mocks.render).toHaveBeenCalledTimes(2)
      expect(out.status).toBe('failed')
      expect(dispatchMock).not.toHaveBeenCalled()
    } finally {
      clock.mockRestore()
    }
  })

  it('ENG-1463 review — keeping the reel\'s own cropped copy leaves THIS reel its render time: with 300 s left, a 60 s reel skips the optional copy', async () => {
    candidateRow.value = {
      id: 'cand-1', platform: 'instagram', post_url: 'https://www.instagram.com/reel/x/', account: '@cluttered', caption: 'c', source_caption: 'c',
      analysis: { ...okWatch.analysis, clean_plan: { kind: 'crop', top: 0, bottom: 0.22, note: 'n' } },
      window_start: 0, window_end: 60, window_reason: 'w', trim_checked: true, trim_adjustments: [],
      source_storage_path: 'owner-1/vet-src.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/vet-src.mp4',
    }
    mocks.claim.mockResolvedValueOnce({ ...REEL, candidate_id: 'cand-1' })
    mocks.probe.mockResolvedValue({ durationSeconds: 66, width: 1920, height: 1080, hasAudio: true })
    fileSizes.set('cropped.mp4', 60_000_000)
    try {
      expect((await prepareReel(service().svc, 'reel-1', new Date(), { deadlineMs: Date.now() + 300_000 })).status).toBe('ready')
      expectNoCopyBeforeRender()
    } finally {
      candidateRow.value = null
      fileSizes.clear()
    }
  })

  it('ENG-1460 — with too little time for both, the optional smaller copy is skipped and the long reel is still made', async () => {
    fileSizes.set('/tmp/x.mp4', 56_532_141)
    mocks.acquire.mockResolvedValue(okAcquire)
    mocks.probe.mockResolvedValue({ durationSeconds: 85.73, width: 1920, height: 1080, hasAudio: true })
    mocks.watch.mockResolvedValueOnce({ ...okWatch, window: { startSeconds: 20, endSeconds: 80, reason: 'r', trimChecked: true, adjustments: [] } })
    try {
      // 230 s left after the watch: the copy (~26 s) would leave the 60 s reel less than its 220 s.
      const out = await prepareReel(service().svc, 'reel-1', new Date(), { deadlineMs: Date.now() + 230_000 })
      expect(out.status).toBe('ready')
      expectNoCopyBeforeRender()
      const limit = (mocks.render.mock.calls[0] as unknown as [{ timeoutMs: number }])[0].timeoutMs
      expect(limit).toBeGreaterThan(120_000)
    } finally {
      fileSizes.clear()
    }
  })

  it('no retry when the slot has no room left for it', async () => {
    mocks.acquire.mockResolvedValue({ ok: false, code: 'vendor_error', reason: 'fetch failed' })
    await prepareReel(service().svc, 'reel-1', new Date(), { deadlineMs: Date.now() + 60_000 })
    expect(mocks.acquire).toHaveBeenCalledTimes(1)
  })

  it('saves the costs after each paid step, so a slot that dies part-way leaves them on the row', async () => {
    mocks.acquire.mockResolvedValue(okAcquire)
    mocks.copy.mockRejectedValue(new Error('killed'))
    await prepareReel(service().svc, 'reel-1')
    const saved = mocks.update.mock.calls.map((c) => (c as unknown[])[2] as { cost_refs?: unknown[]; status?: string }).filter((p) => p.cost_refs && !p.status)
    expect(saved.length).toBeGreaterThanOrEqual(2)
    expect(saved.at(-1)?.cost_refs).toHaveLength(2) // the download and the watch, before the copy died
  })

  it('a download that THROWS after a paid run is counted as an unknown cost, not lost', async () => {
    mocks.acquire.mockRejectedValue(new Error('dataset read failed'))
    const out = await prepareReel(service().svc, 'reel-1')
    expect(out.status).toBe('failed')
    expect(mocks.acquire).toHaveBeenCalledTimes(1)
    const failed = (mocks.update.mock.calls.at(-1) as unknown[] | undefined)?.[2] as { cost_refs: unknown[] }
    expect(failed.cost_refs).toEqual([{ provider: 'apify', external_id: null, cost_usd: null, recorded: false }])
  })

  it('a slot with no room left for an honest watch is stopped before it, not killed during it', async () => {
    mocks.acquire.mockResolvedValue(okAcquire)
    const out = await prepareReel(service().svc, 'reel-1', new Date(), { deadlineMs: Date.now() + 100_000 })
    // ENG-1460 — a first attempt is queued to be made again with a slot of its own.
    expect(out).toMatchObject({ status: 'requeued', reason: 'Making this video took too long, so it was stopped.' })
    expect(dispatchMock).toHaveBeenCalledWith(['reel-1'])
    expect(mocks.watch).not.toHaveBeenCalled()
  })

  it('a failure after the files were stored but before the piece was saved deletes the files', async () => {
    mocks.acquire.mockResolvedValue(okAcquire)
    mocks.create.mockResolvedValueOnce({ ok: false } as never)
    await prepareReel(service().svc, 'reel-1')
    expect(mocks.remove).toHaveBeenCalledTimes(1)
  })

  it('once the piece is saved, a later failure keeps the files the piece points at', async () => {
    mocks.acquire.mockResolvedValue(okAcquire)
    mocks.update.mockImplementation(async (...args: unknown[]) => {
      if ((args[2] as { status?: string }).status === 'ready') throw new Error('db down')
    })
    const out = await prepareReel(service().svc, 'reel-1')
    expect(out.status).toBe('failed')
    expect(mocks.remove).not.toHaveBeenCalled()
    mocks.update.mockImplementation(async () => undefined)
  })

  it('a budget read that throws still settles the video as failed, never stuck making', async () => {
    mocks.spend.mockRejectedValueOnce(new Error('db down'))
    const out = await prepareReel(service().svc, 'reel-1')
    expect(out.status).toBe('failed')
  })

  it('a story link that fails after the reel was stored leaves the reel failed, not ready', async () => {
    mocks.acquire.mockResolvedValue(okAcquire)
    const { svc } = service()
    const real = svc as unknown as { from: (t: string) => Record<string, unknown> }
    const from = real.from.bind(real)
    real.from = (table: string) => {
      const chain = from(table)
      if (table === 'daily_plan_items') chain.update = () => ({ eq: async () => ({ error: { message: 'boom' } }) })
      return chain
    }
    const out = await prepareReel(svc, 'reel-1')
    expect(out).toMatchObject({ status: 'failed', reason: 'The finished video could not be attached to its story.' })
  })

  it('a clip with no sound is skipped before any model is paid', async () => {
    mocks.acquire.mockResolvedValue(okAcquire)
    mocks.probe.mockResolvedValue({ durationSeconds: 60, width: 1080, height: 1920, hasAudio: false })
    const out = await prepareReel(service().svc, 'reel-1')
    expect(out).toMatchObject({ status: 'skipped', reason: 'This clip has no sound, so it is not used.' })
    expect(mocks.watch).not.toHaveBeenCalled()
  })

  it('over the day\'s $2.50 budget: skipped before any download', async () => {
    mocks.spend.mockResolvedValueOnce({ totalUsd: 2.51, fromLedgerUsd: 2.51, reportedUsd: 0, unknownCalls: 0 })
    const out = await prepareReel(service().svc, 'reel-1')
    expect(out).toMatchObject({ status: 'skipped' })
    expect(mocks.acquire).not.toHaveBeenCalled()
  })

  it('a story that was dropped or paused gets no video, before any download', async () => {
    storyStatus.value = 'cancelled'
    const out = await prepareReel(service().svc, 'reel-1')
    storyStatus.value = 'pending'
    expect(out).toMatchObject({ status: 'skipped', reason: 'This story was dropped, so its video is not made.' })
    expect(mocks.acquire).not.toHaveBeenCalled()
  })

  it.each(['drop', 'swap'])('a story the reviewer chose to %s gets no video', async (decision) => {
    storyStatus.decision = decision
    const out = await prepareReel(service().svc, 'reel-1')
    storyStatus.decision = null
    expect(out).toMatchObject({ status: 'skipped' })
    expect(mocks.acquire).not.toHaveBeenCalled()
  })

  it('a story that cannot be READ fails honestly — it is never called dropped', async () => {
    storyStatus.value = 'read-error'
    const out = await prepareReel(service().svc, 'reel-1')
    storyStatus.value = 'pending'
    expect(out).toMatchObject({ status: 'failed', reason: 'The video could not be made.' })
  })

  it('a reel another worker already claimed is left alone', async () => {
    mocks.claim.mockResolvedValue(null)
    expect(await prepareReel(service().svc, 'reel-1')).toEqual({ status: 'not_claimed', reelId: 'reel-1' })
  })
})


/* ───────────── ENG-1039: a reviewer's change ───────────── */

describe('prepareReel — a reviewer\'s change to a finished video', () => {
  const FINISHED = {
    ...REEL, content_output_id: 'out-1', version: 1, video_url: 'https://cdn/v1.mp4', headline: 'Old headline.',
    caption: 'caption\n\n🎥 @lovindubai on Instagram', window_start: 10, window_end: 34, source_seconds: 60,
    source_video_url: 'https://cdn/src.mp4', analysis: { keepClear: [] }, cost_refs: [{ provider: 'apify', external_id: 'run-a', cost_usd: 0.001, recorded: true }],
  }
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.probe.mockResolvedValue({ durationSeconds: 60, width: 1080, height: 1920, hasAudio: true })
    mocks.render.mockResolvedValue({ path: '/tmp/reel.mp4', durationSeconds: 24, fileSizeBytes: 1, hasAudio: true, layout: { mode: 'full', shape: 'portrait', headline: { position: 'upper' }, logo: null }, headlineFit: null, headlineLeftOut: null, overlayPng: Buffer.from('') })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(10) })))
  })

  it('a new headline re-renders the kept clip: no download, no model, the same piece updated, version 2', async () => {
    mocks.claim.mockResolvedValue({ ...FINISHED, edit: { kind: 'headline', headline: 'A rider stops to help.', requested_by: 'u', requested_at: 't' } })
    const out = await prepareReel(service().svc, 'reel-1')
    expect(out).toEqual({ status: 'ready', reelId: 'reel-1', contentOutputId: 'out-1' })
    expect(mocks.acquire).not.toHaveBeenCalled()
    expect(mocks.watch).not.toHaveBeenCalled()
    expect(mocks.copy).not.toHaveBeenCalled()
    expect((mocks.render.mock.calls[0] as unknown[])[0]).toMatchObject({ headline: 'A rider stops to help.', startSeconds: 10, durationSeconds: 24 })
    expect(mocks.create).not.toHaveBeenCalled()
    expect((mocks.updateOutput.mock.calls[0] as unknown[])[1]).toBe('out-1')
    const ready = (mocks.update.mock.calls.at(-1) as unknown[])[2] as Record<string, unknown>
    expect(ready).toMatchObject({ status: 'ready', edit: null, version: 2, headline: 'A rider stops to help.' })
    // The earlier costs stay on the row; the edit adds the compose.
    expect((ready.cost_refs as Array<{ provider: string }>).map((r) => r.provider)).toEqual(['apify', 'ffmpeg'])
  })

  it('ENG-1625 — a new line under the headline re-renders the kept clip with it, and the row keeps the line', async () => {
    mocks.claim.mockResolvedValue({ ...FINISHED, context_line: 'Old line.', edit: { kind: 'context', context: 'He says nobody else stopped.', requested_by: 'u', requested_at: 't' } })
    mocks.render.mockResolvedValueOnce({ path: '/tmp/reel.mp4', durationSeconds: 24, fileSizeBytes: 1, hasAudio: true, layout: { mode: 'full', shape: 'portrait', headline: { position: 'upper' }, logo: null }, headlineFit: { fontSize: 56, lineHeight: 66, lines: ['Old headline.'], blockHeight: 120, context: { fontSize: 31, lineHeight: 37, lines: ['He says nobody else stopped.'], gap: 17 } }, headlineLeftOut: null, overlayPng: Buffer.from('') })
    const out = await prepareReel(service().svc, 'reel-1')
    expect(out.status).toBe('ready')
    expect(mocks.copy).not.toHaveBeenCalled()
    expect((mocks.render.mock.calls[0] as unknown[])[0]).toMatchObject({ headline: 'Old headline.', contextLine: 'He says nobody else stopped.' })
    const ready = (mocks.update.mock.calls.at(-1) as unknown[])[2] as Record<string, unknown>
    expect(ready).toMatchObject({ status: 'ready', context_line: 'He says nobody else stopped.', layout: expect.objectContaining({ contextShown: true }) })
  })

  it('ENG-1625 — a reviewer\'s line that does not fit is refused; a trim keeps the line it had', async () => {
    mocks.claim.mockResolvedValue({ ...FINISHED, edit: { kind: 'context', context: 'A line too big for the box.', requested_by: 'u', requested_at: 't' } })
    const refused = await prepareReel(service().svc, 'reel-1')
    expect(refused).toMatchObject({ status: 'failed', reason: expect.stringMatching(/does not fit under the headline/) })
    vi.clearAllMocks()
    mocks.probe.mockResolvedValue({ durationSeconds: 60, width: 1080, height: 1920, hasAudio: true })
    mocks.render.mockResolvedValue({ path: '/tmp/reel.mp4', durationSeconds: 20, fileSizeBytes: 1, hasAudio: true, layout: { mode: 'full', shape: 'portrait', headline: { position: 'upper' }, logo: null }, headlineFit: null, headlineLeftOut: null, overlayPng: Buffer.from('') })
    mocks.claim.mockResolvedValue({ ...FINISHED, context_line: 'Kept line.', edit: { kind: 'trim', start: 5, end: 25, requested_by: 'u', requested_at: 't' } })
    await prepareReel(service().svc, 'reel-1')
    expect((mocks.render.mock.calls[0] as unknown[])[0]).toMatchObject({ contextLine: 'Kept line.' })
  })

  it('ENG-1846 — headline, line and trim asked for together are made in ONE render, version 2, one compose cost', async () => {
    mocks.claim.mockResolvedValue({ ...FINISHED, context_line: 'Old line.', edit: { kind: 'changes', headline: 'Shoppers packed the souk.', context: 'Sellers charged a 3% markup.', trim: { start: 5, end: 25 }, requested_by: 'u', requested_at: 't' } })
    mocks.render.mockResolvedValueOnce({ path: '/tmp/reel.mp4', durationSeconds: 20, fileSizeBytes: 1, hasAudio: true, layout: { mode: 'full', shape: 'portrait', headline: { position: 'upper' }, logo: null }, headlineFit: { fontSize: 56, lineHeight: 66, lines: ['Shoppers packed the souk.'], blockHeight: 120, context: { fontSize: 31, lineHeight: 37, lines: ['Sellers charged a 3% markup.'], gap: 17 } }, headlineLeftOut: null, overlayPng: Buffer.from('') })
    const out = await prepareReel(service().svc, 'reel-1')
    expect(out).toEqual({ status: 'ready', reelId: 'reel-1', contentOutputId: 'out-1' })
    expect(mocks.render).toHaveBeenCalledTimes(1)
    expect(mocks.copy).not.toHaveBeenCalled()
    expect((mocks.render.mock.calls[0] as unknown[])[0]).toMatchObject({ headline: 'Shoppers packed the souk.', contextLine: 'Sellers charged a 3% markup.', startSeconds: 5, durationSeconds: 20 })
    const ready = (mocks.update.mock.calls.at(-1) as unknown[])[2] as Record<string, unknown>
    expect(ready).toMatchObject({ status: 'ready', edit: null, version: 2, headline: 'Shoppers packed the souk.', context_line: 'Sellers charged a 3% markup.', window_start: 5, window_end: 25, trim_adjustments: ['set by the reviewer'] })
    expect((ready.cost_refs as Array<{ provider: string }>).map((r) => r.provider)).toEqual(['apify', 'ffmpeg'])
  })

  it('ENG-1846 — a batch whose line does not fit is refused whole; the previous video is kept', async () => {
    mocks.claim.mockResolvedValue({ ...FINISHED, edit: { kind: 'changes', headline: 'New headline.', context: 'A line too big for the box.', requested_by: 'u', requested_at: 't' } })
    const refused = await prepareReel(service().svc, 'reel-1')
    expect(refused).toMatchObject({ status: 'failed', reason: expect.stringMatching(/does not fit under the headline/) })
    const kept = (mocks.update.mock.calls.at(-1) as unknown[])[2] as Record<string, unknown>
    expect(kept).toMatchObject({ status: 'ready', edit: null })
    expect(kept.headline).toBeUndefined()
  })

  it('reads the kept clip through the storage API, never its public link (a private bucket must not break edits)', async () => {
    mocks.claim.mockResolvedValue({ ...FINISHED, source_storage_provider: 'supabase', source_storage_path: 'owner/src.mp4', edit: { kind: 'trim', start: 5, end: 25, requested_by: 'u', requested_at: 't' } })
    const { svc, downloads } = service()
    const out = await prepareReel(svc, 'reel-1')
    expect(out.status).toBe('ready')
    expect(downloads).toEqual(['ai_videos/owner/src.mp4'])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('ENG-569 — an uploaded swap is read from the video bucket: no paid download, credited to the handle given', async () => {
    mocks.claim.mockResolvedValue({ ...FINISHED, client_workspace_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', edit: { kind: 'swap', url: 'https://www.instagram.com/reel/zzz/', storage_path: 'agent-chat-video/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/11111111-1111-4111-8111-111111111111.mp4', account: '@gulfnews', requested_by: 'u', requested_at: 't' } })
    mocks.watch.mockResolvedValue(okWatch)
    mocks.copy.mockResolvedValue({ headline: 'New.', summary: 's', caption: 'c\n\n🎥 @gulfnews on Instagram', guard: null, costRefs: [], attempts: 1 })
    const { svc, downloads } = service()
    const out = await prepareReel(svc, 'reel-1')
    expect(out.status).toBe('ready')
    expect(mocks.acquire).not.toHaveBeenCalled()
    expect(downloads).toEqual(['agent-chat-video/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/11111111-1111-4111-8111-111111111111.mp4'])
    expect((mocks.copy.mock.calls[0] as unknown[])[0]).toMatchObject({ facts: { account: 'gulfnews' } })
    const ready = (mocks.update.mock.calls.at(-1) as unknown[])[2] as Record<string, unknown>
    expect(ready).toMatchObject({ source_post_url: 'https://www.instagram.com/reel/zzz/', account: '@gulfnews' })
  })

  it('ENG-1625 — a swap writes a new line with the headline: drawn when it fits, saved either way, an old line replaced', async () => {
    const swap = { ...FINISHED, client_workspace_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', context_line: 'The old clip\'s line.', edit: { kind: 'swap', url: 'https://www.instagram.com/reel/zzz/', storage_path: 'agent-chat-video/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/11111111-1111-4111-8111-111111111111.mp4', account: '@gulfnews', requested_by: 'u', requested_at: 't' } }
    mocks.claim.mockResolvedValue(swap)
    mocks.watch.mockResolvedValue(okWatch)
    mocks.copy.mockResolvedValue({ headline: 'New.', context: 'Rain fell for six hours.', summary: 's', caption: 'c\n\n🎥 @gulfnews on Instagram', guard: null, costRefs: [], attempts: 1 })
    mocks.render.mockResolvedValueOnce({ path: '/tmp/reel.mp4', durationSeconds: 24, fileSizeBytes: 1, hasAudio: true, layout: { mode: 'full', shape: 'portrait', headline: { position: 'upper' }, logo: null }, headlineFit: null, headlineLeftOut: null, overlayPng: Buffer.from('') })
    expect((await prepareReel(service().svc, 'reel-1')).status).toBe('ready')
    expect((mocks.render.mock.calls[0] as unknown[])[0]).toMatchObject({ headline: 'New.', contextLine: 'Rain fell for six hours.' })
    const ready = (mocks.update.mock.calls.at(-1) as unknown[])[2] as Record<string, unknown>
    // No room on this video: the line is kept for the card ("not on the video"), never drawn.
    expect(ready).toMatchObject({ context_line: 'Rain fell for six hours.', layout: expect.objectContaining({ contextShown: false }) })
  })

  it('ENG-1148 — a FAILED video rescued with an uploaded file: no download, charged like a first video, made and attached', async () => {
    const FAILED = { ...REEL, client_workspace_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', status: 'making', content_output_id: null, video_url: null, error: null,
      edit: { kind: 'swap', url: 'https://www.instagram.com/reel/zzz/', storage_path: 'agent-chat-video/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/11111111-1111-4111-8111-111111111111.mp4', account: '@gulfnews', requested_by: 'u', requested_at: 't' } }
    mocks.claim.mockResolvedValue(FAILED)
    mocks.watch.mockResolvedValue(okWatch)
    mocks.copy.mockResolvedValue({ headline: 'New.', summary: 's', caption: 'c\n\n🎥 @gulfnews on Instagram', guard: null, costRefs: [], attempts: 1 })
    const { svc, downloads, itemUpdates } = service()
    const out = await prepareReel(svc, 'reel-1')
    expect(out.status).toBe('ready')
    expect(mocks.acquire).not.toHaveBeenCalled()
    expect(downloads).toHaveLength(1)
    expect(usage.charge).toHaveBeenCalledTimes(1)
    expect(mocks.create).toHaveBeenCalledTimes(1)
    expect(itemUpdates).toContainEqual({ table: 'daily_plan_items', patch: { content_output_id: 'out-9' } })
    const ready = (mocks.update.mock.calls.at(-1) as unknown[])[2] as Record<string, unknown>
    expect(ready).toMatchObject({ status: 'ready', edit: null, source_post_url: 'https://www.instagram.com/reel/zzz/', account: '@gulfnews', version: FAILED.version })
  })

  it('ENG-1148 review — a rescue keeps the failed attempt\'s costs on the row (they count toward the day\'s cap)', async () => {
    mocks.claim.mockResolvedValue({ ...REEL, client_workspace_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', status: 'making', content_output_id: null, video_url: null,
      cost_refs: [{ provider: 'openrouter', external_id: 'gen-old', cost_usd: 0.01, recorded: true }],
      edit: { kind: 'swap', url: 'https://www.instagram.com/reel/zzz/', storage_path: 'agent-chat-video/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/x.mp4', account: '@gulfnews', requested_by: 'u', requested_at: 't' } })
    await prepareReel(service().svc, 'reel-1')
    const last = (mocks.update.mock.calls.at(-1) as unknown[])[2] as { cost_refs: Array<{ external_id: string | null }> }
    expect(last.cost_refs.map((r) => r.external_id)).toContain('gen-old')
  })

  it('ENG-1148 — a rescue that fails stays failed (never "ready" with no video), refunds, and can be tried again', async () => {
    mocks.claim.mockResolvedValue({ ...REEL, client_workspace_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', status: 'making', content_output_id: null, video_url: null,
      edit: { kind: 'swap', url: 'https://www.instagram.com/reel/zzz/', storage_path: 'agent-chat-video/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/x.mp4', account: '@gulfnews', requested_by: 'u', requested_at: 't' } })
    const out = await prepareReel(service().svc, 'reel-1')
    expect(out.status).toBe('failed')
    const last = (mocks.update.mock.calls.at(-1) as unknown[])[2] as Record<string, unknown>
    expect(last).toMatchObject({ status: 'failed', edit: null, edit_error: null })
    expect(chatMocks.refund).toHaveBeenCalledTimes(1)
    expect((chatMocks.refund.mock.calls[0] as unknown[])[3]).toBe('Morning video reel')
  })

  it('ENG-569 review — an upload path from another workspace is never read, even though the row says so', async () => {
    mocks.claim.mockResolvedValue({ ...FINISHED, client_workspace_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', edit: { kind: 'swap', url: 'https://www.instagram.com/reel/zzz/', storage_path: 'agent-chat-video/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/11111111-1111-4111-8111-111111111111.mp4', account: '@x', requested_by: 'u', requested_at: 't' } })
    const { svc, downloads } = service()
    const out = await prepareReel(svc, 'reel-1')
    expect(out.status).toBe('failed')
    expect(downloads).toEqual([])
  })

  it('ENG-569 review — on a link swap, the creator the platform reports beats a typed handle', async () => {
    mocks.claim.mockResolvedValue({ ...FINISHED, edit: { kind: 'swap', url: 'https://www.instagram.com/reel/zzz/', account: '@typo', requested_by: 'u', requested_at: 't' } })
    mocks.acquire.mockResolvedValue({ ...okAcquire, authorHandle: '@gulfmoments' })
    mocks.watch.mockResolvedValue(okWatch)
    mocks.copy.mockResolvedValue({ headline: 'New.', summary: 's', caption: 'c', guard: null, costRefs: [], attempts: 1 })
    await prepareReel(service().svc, 'reel-1')
    expect((mocks.copy.mock.calls[0] as unknown[])[0]).toMatchObject({ facts: { account: 'gulfmoments' } })
  })

  it('ENG-569 — an uploaded swap with no handle and a link that names nobody is refused, never credited to the old creator', async () => {
    mocks.claim.mockResolvedValue({ ...FINISHED, client_workspace_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', edit: { kind: 'swap', url: 'https://www.instagram.com/reel/zzz/', storage_path: 'agent-chat-video/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/11111111-1111-4111-8111-111111111111.mp4', requested_by: 'u', requested_at: 't' } })
    const out = await prepareReel(service().svc, 'reel-1')
    expect(out).toMatchObject({ status: 'failed', reason: expect.stringMatching(/whose video it is/) })
  })

  it('a new trim re-renders the window the reviewer chose', async () => {
    mocks.claim.mockResolvedValue({ ...FINISHED, edit: { kind: 'trim', start: 5, end: 25, requested_by: 'u', requested_at: 't' } })
    await prepareReel(service().svc, 'reel-1')
    expect((mocks.render.mock.calls[0] as unknown[])[0]).toMatchObject({ startSeconds: 5, durationSeconds: 20, headline: 'Old headline.' })
  })

  it('a change that fails keeps the previous video and says why', async () => {
    mocks.claim.mockResolvedValue({ ...FINISHED, edit: { kind: 'trim', start: 5, end: 25, requested_by: 'u', requested_at: 't' } })
    mocks.render.mockRejectedValue(new Error('ffmpeg died'))
    const out = await prepareReel(service().svc, 'reel-1')
    expect(out.status).toBe('failed')
    const last = (mocks.update.mock.calls.at(-1) as unknown[])[2] as Record<string, unknown>
    expect(last).toMatchObject({ status: 'ready', edit: null, edit_error: 'The change could not be made. The previous video is kept.' })
    expect(last).not.toHaveProperty('video_url')
  })

  it('a swapped clip is downloaded, watched and written afresh, and credited to ITS creator', async () => {
    mocks.claim.mockResolvedValue({ ...FINISHED, edit: { kind: 'swap', url: 'https://www.instagram.com/reel/zzz/', requested_by: 'u', requested_at: 't' } })
    mocks.acquire.mockResolvedValue({ ...okAcquire, authorHandle: '@gulfmoments' })
    mocks.watch.mockResolvedValue(okWatch)
    mocks.copy.mockResolvedValue({ headline: 'New.', summary: 's', caption: 'c\n\n🎥 @gulfmoments on Instagram', guard: null, costRefs: [], attempts: 1 })
    const out = await prepareReel(service().svc, 'reel-1')
    expect(out.status).toBe('ready')
    expect((mocks.copy.mock.calls[0] as unknown[])[0]).toMatchObject({ facts: { account: 'gulfmoments' } })
    const ready = (mocks.update.mock.calls.at(-1) as unknown[])[2] as Record<string, unknown>
    expect(ready).toMatchObject({ source_post_url: 'https://www.instagram.com/reel/zzz/', account: '@gulfmoments', version: 2, source_video_url: 'https://cdn/src.mp4' })
  })
})

describe('downloadFailureSentence', () => {
  it('ENG-1148 — our reader out of budget is named as itself, never blamed on the post', async () => {
    const { downloadFailureSentence } = await import('../prepare-reel')
    const sentence = downloadFailureSentence('vendor_error', 'Monthly usage hard limit exceeded')
    expect(sentence).toMatch(/our Instagram reader has used up its monthly budget/)
    expect(sentence).toMatch(/Nothing is wrong with this post/)
    expect(downloadFailureSentence('vendor_error', 'fetch failed')).toBe('The video could not be downloaded from the post.')
  })

  it('names a geo-restricted post as restricted, not private', async () => {
    const { downloadFailureSentence } = await import('../prepare-reel')
    expect(downloadFailureSentence('unavailable', 'That post is restricted in some countries, so it could not be downloaded.'))
      .toBe('Instagram would not let us download this post: it is restricted in some countries.')
    expect(downloadFailureSentence('unavailable', 'That post has no downloadable video — it may be a photo, or private.'))
      .toMatch(/private, removed, or not a video/)
    expect(downloadFailureSentence('vendor_error', 'fetch failed')).toBe('The video could not be downloaded from the post.')
  })
})

describe('wordSpans (ENG-1288 review)', () => {
  it('runs words less than a second apart together, so a style reel\'s cover is picked between them', () => {
    expect(wordSpans([{ text: 'b', start: 1.2, end: 1.5 }, { text: 'a', start: 0.4, end: 0.8 }, { text: 'c', start: 4, end: 4.3 }])).toEqual([{ from: 0.4, to: 1.5 }, { from: 4, to: 4.3 }])
  })
})
