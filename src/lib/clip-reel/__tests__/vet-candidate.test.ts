// @vitest-environment node
/**
 * ENG-1171 — one contender, watched against the brand in its own slot. Fails closed: a clip that
 * could not be watched, or with no brand verdict, is never a fit. A download nobody will use is not
 * kept. The cap is checked before any spend, and every cost is named on the row.
 */
import { existsSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  claim: vi.fn(),
  update: vi.fn(async (..._a: unknown[]) => true),
  hunt: { stage: 'watching', brief: { ownerUserId: 'owner-1', brandFit: { brandName: 'T10' } } } as Record<string, unknown> | null,
  spend: vi.fn(async () => ({ totalUsd: 0, fromLedgerUsd: 0, reportedUsd: 0, unknownCalls: 0 })),
  acquire: vi.fn(),
  probe: vi.fn(async () => ({ durationSeconds: 30, width: 1080, height: 1920, hasAudio: true })),
  keep: vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ kept: { source_storage_path: 'o/src.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/src.mp4' }, cut: null, path: '/tmp/x.mp4' })),
  watch: vi.fn(),
  remove: vi.fn(async () => undefined),
  findCopy: vi.fn(async (..._a: unknown[]): Promise<unknown> => null),
  thumb: vi.fn(async (..._a: unknown[]): Promise<string | null> => null),
  platform: 'instagram',
}))
vi.mock('../clean-copy', async (orig) => ({ ...(await orig<typeof import('../clean-copy')>()), findCleanCopy: m.findCopy }))
vi.mock('../candidate-store', async (orig) => ({
  ...(await orig<typeof import('../candidate-store')>()),
  claimCandidate: m.claim,
  updateCandidate: m.update,
  getHunt: async () => m.hunt,
}))
vi.mock('../video-budget', async (orig) => ({ ...(await orig<typeof import('../video-budget')>()), videoSpendForDay: m.spend }))
vi.mock('@/lib/ingest/social-post-media', () => ({ classifyReelSourceUrl: () => ({ ok: true, platform: m.platform, url: 'https://www.instagram.com/reel/x/' }), acquireSocialVideo: m.acquire }))
vi.mock('../compose-seventy-thirty', async (orig) => ({ ...(await orig<typeof import('../compose-seventy-thirty')>()), probeMedia: m.probe }))
vi.mock('../prepare-reel', async (orig) => ({ ...(await orig<typeof import('../prepare-reel')>()), keepSource: m.keep }))
vi.mock('../reel-watch', async (orig) => ({ ...(await orig<typeof import('../reel-watch')>()), watchReel: m.watch }))
vi.mock('@/lib/storage/upload-video', () => ({ deleteVideoFromStorage: m.remove, uploadVideoToStorage: vi.fn() }))
vi.mock('../clip-thumbnail', () => ({ storeClipThumbnail: m.thumb }))

import { REPOST_FALLBACK_NOTE, REPOST_SKIPPED_REASON } from '../clean-copy'
import { NOT_JUDGED_REASON, vetCandidate } from '../vet-candidate'
import { currentCostAttribution } from '@/lib/ai/cost-attribution-context'

const CANDIDATE = { id: 'cand-1', plan_id: 'plan-1', client_workspace_id: 'ws-1', plan_date: '2026-10-09', platform: 'instagram', post_url: 'https://www.instagram.com/reel/x/', account: '@lovindubai', caption: 'c', status: 'watching' }
const WATCH_OK = {
  window: { startSeconds: 2, endSeconds: 25, reason: 'r', trimChecked: true, adjustments: [] },
  analysis: { story_point: 'A rider helps a driver', keepClear: [] },
  costRefs: [{ provider: 'openrouter', externalId: 'gen-1', costUsd: 0.01, recorded: true }],
  attempts: 1,
}
const service = {} as never
const lastWrite = () => m.update.mock.calls.at(-1) as unknown as [unknown, string, Record<string, unknown>, string | undefined]

beforeEach(() => {
  vi.clearAllMocks()
  m.platform = 'instagram'
  m.hunt = { stage: 'watching', brief: { ownerUserId: 'owner-1', brandFit: { brandName: 'T10' } }, deadline_at: new Date(Date.now() + 15 * 60_000).toISOString() }
  m.claim.mockResolvedValue({ ...CANDIDATE })
  m.acquire.mockResolvedValue({ ok: true, path: '/tmp/x.mp4', bytes: 1000, caption: 'own caption', runId: 'run-1', costUsd: 0.003 })
})

describe('vetCandidate', () => {
  it('a clear fit keeps its download, its watch and its trim for the reel, with every cost named', async () => {
    m.watch.mockResolvedValue({ ...WATCH_OK, fit: { fits: true, score: 8, reason: 'On the brand\'s roads beat.', hardRule: null, viralScore: 7 } })
    const outcome = await vetCandidate(service, 'cand-1')
    expect(outcome).toMatchObject({ status: 'fit', planId: 'plan-1' })
    // The watch carried the brand brief.
    expect((m.watch.mock.calls[0] as unknown[])[0]).toMatchObject({ brandFit: { brandName: 'T10' } })
    const [, id, patch, whileStatus] = lastWrite()
    expect(id).toBe('cand-1')
    expect(whileStatus).toBe('watching')
    expect(patch).toMatchObject({
      status: 'fit',
      fit: { fits: true, score: 8, reason: 'On the brand\'s roads beat.', hard_rule: null, viral_score: 7 },
      window_start: 2,
      window_end: 25,
      source_storage_path: 'o/src.mp4',
      source_caption: 'own caption',
    })
    expect(patch.cost_refs).toEqual([
      { provider: 'apify', external_id: 'run-1', cost_usd: 0.003, recorded: true },
      { provider: 'openrouter', external_id: 'gen-1', cost_usd: 0.01, recorded: true },
    ])
    expect(m.remove).not.toHaveBeenCalled()
    // The kept file is on the row as soon as it exists, so a slot that dies after can be cleaned up.
    expect(m.update).toHaveBeenCalledWith(service, 'cand-1', { source_storage_path: 'o/src.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/src.mp4' }, 'watching')
  })

  it('an off-brand clip is unfit with the model\'s reason, and its download is deleted', async () => {
    m.watch.mockResolvedValue({ ...WATCH_OK, fit: { fits: false, score: 2, reason: 'A gym advert, not news.', hardRule: 'advert', viralScore: 6 } })
    expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'unfit', reason: 'A gym advert, not news.' })
    expect(lastWrite()[2]).toMatchObject({ status: 'unfit', reason: 'A gym advert, not news.', source_storage_path: null })
    expect(m.remove).toHaveBeenCalledWith('o/src.mp4', 'supabase', service)
  })

  it('ENG-1582 — an unfit clip keeps its still: the work folder outlives the still being cut', async () => {
    let folderThere: boolean | null = null
    m.thumb.mockImplementationOnce(async (_s: unknown, opts: unknown) => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      folderThere = existsSync((opts as { workDir: string }).workDir)
      return 'https://cdn/thumb.jpg'
    })
    m.watch.mockResolvedValue({ ...WATCH_OK, fit: { fits: false, score: 2, reason: 'A gym advert, not news.', hardRule: 'advert', viralScore: 6 } })
    expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'unfit' })
    expect(folderThere).toBe(true)
    expect(lastWrite()[2]).toMatchObject({ status: 'unfit', thumbnail_url: 'https://cdn/thumb.jpg' })
  })

  it('fails closed: no brand verdict, or no watch at all, is never a fit', async () => {
    m.watch.mockResolvedValueOnce({ ...WATCH_OK, fit: null })
    expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'failed', reason: NOT_JUDGED_REASON })
    m.watch.mockResolvedValueOnce({ ...WATCH_OK, analysis: null, fit: null })
    expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'failed' })
  })

  it('ENG-1229: a watch held for times past the clip\'s end is skipped with that reason, never a fit', async () => {
    const held = 'The agent\'s timings for this clip ran past the end of the video (it named 443 s in a 285 s clip), so it is not used.'
    m.watch.mockResolvedValueOnce({ ...WATCH_OK, analysis: null, fit: null, held, window: { ...WATCH_OK.window, trimChecked: false } })
    expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'skipped', reason: held })
    expect(lastWrite()[2]).toMatchObject({ status: 'skipped', reason: held, source_storage_path: null })
    expect(m.remove).toHaveBeenCalledWith('o/src.mp4', 'supabase', service)
  })

  it('ENG-1617 — a YouTube contender is downloaded (paid), its slot stretched so the run\'s wait leaves room to watch it', async () => {
    m.platform = 'youtube'
    m.watch.mockResolvedValue({ ...WATCH_OK, fit: { fits: true, score: 8, reason: 'fits', hardRule: null, viralScore: 7 } })
    expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'fit' })
    const options = (m.acquire.mock.calls[0] as unknown[])[1] as { allowYouTube?: boolean; youtubeWaitMs?: number }
    expect(options.allowYouTube).toBe(true)
    // 420 s slot − the watch (140 s) − the file fetch (60 s): well over the 280 s slot's 80 s.
    expect(options.youtubeWaitMs).toBeGreaterThan(200_000)
  })

  it('review: a YouTube contender with too little of the morning left is not paid for', async () => {
    m.platform = 'youtube'
    expect(await vetCandidate(service, 'cand-1', new Date(), { deadlineMs: Date.now() + 150_000 })).toMatchObject({ status: 'skipped', reason: expect.stringMatching(/not enough time/) })
    expect(m.acquire).not.toHaveBeenCalled()
  })

  it('the cap is checked before any spend', async () => {
    m.spend.mockResolvedValueOnce({ totalUsd: 2.51, fromLedgerUsd: 2.51, reportedUsd: 0, unknownCalls: 0 })
    expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'skipped', reason: expect.stringMatching(/budget \(\$2\.50\)/) })
    expect(m.acquire).not.toHaveBeenCalled()
  })

  it('a hunt that already chose is not paid for', async () => {
    m.hunt = { stage: 'done', brief: {} }
    expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'skipped' })
    expect(m.acquire).not.toHaveBeenCalled()
  })

  it('a silent clip is skipped before it is watched; a failed download keeps its cost', async () => {
    m.probe.mockResolvedValueOnce({ durationSeconds: 30, width: 1, height: 1, hasAudio: false })
    expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'skipped', reason: expect.stringMatching(/no sound/) })
    expect(m.watch).not.toHaveBeenCalled()

    m.acquire.mockResolvedValue({ ok: false, code: 'unavailable', reason: 'private', runId: 'run-2', costUsd: 0.002 })
    expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'failed' })
    expect(lastWrite()[2].cost_refs).toEqual([{ provider: 'apify', external_id: 'run-2', cost_usd: 0.002, recorded: true }])
  })

  it('ENG-1230 — a download too large for the bucket is kept once its window is known, cut to it, with every time moved onto the copy', async () => {
    m.probe.mockResolvedValueOnce({ durationSeconds: 285, width: 960, height: 720, hasAudio: true })
    m.watch.mockResolvedValueOnce({
      ...WATCH_OK,
      window: { startSeconds: 200, endSeconds: 230, reason: 'r', trimChecked: true, adjustments: [] },
      analysis: { story_point: 's', keepClear: [], main_action_seconds: 215, sentence_end_seconds: [150, 229.5], clutter: [] },
      fit: { fits: true, score: 8, reason: 'fits', hardRule: null, viralScore: 7 },
    })
    m.keep
      .mockResolvedValueOnce({ kept: null, why: 'too_large' })
      .mockResolvedValueOnce({ kept: { source_storage_path: 'o/cut.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/cut.mp4' }, cut: { fromSeconds: 170, seconds: 90, originalSeconds: 285 }, path: '/tmp/x.mp4.kept.mp4' })
    expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'fit' })
    // The first try (no window yet) is not kept; the second is given the chosen window.
    expect(m.keep).toHaveBeenCalledTimes(2)
    expect((m.keep.mock.calls[0] as unknown[])[4]).toBeUndefined()
    expect((m.keep.mock.calls[1] as unknown[])[3]).toBe('/tmp/x.mp4')
    expect((m.keep.mock.calls[1] as unknown[])[4]).toMatchObject({ durationSeconds: 285, window: { startSeconds: 200, endSeconds: 230 } })
    const patch = lastWrite()[2]
    expect(patch).toMatchObject({ window_start: 30, window_end: 60, source_seconds: 90, source_storage_path: 'o/cut.mp4' })
    expect(patch.analysis).toMatchObject({ main_action_seconds: 45, sentence_end_seconds: [59.5], kept_cut: { from_seconds: 170, seconds: 90, original_seconds: 285 } })
    expect(m.remove).not.toHaveBeenCalled()
  })

  it('ENG-1230 — a large download that cannot be kept even cut is still a fit, with no file on the row', async () => {
    m.watch.mockResolvedValueOnce({ ...WATCH_OK, fit: { fits: true, score: 8, reason: 'fits', hardRule: null, viralScore: 7 } })
    m.keep.mockResolvedValueOnce({ kept: null, why: 'too_large' }).mockResolvedValueOnce({ kept: null, why: 'too_large' })
    expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'fit' })
    const patch = lastWrite()[2]
    expect(patch).toMatchObject({ window_start: 2, window_end: 25 })
    expect(patch).not.toHaveProperty('source_storage_path')
  })

  it('a candidate another slot has is left alone', async () => {
    m.claim.mockResolvedValueOnce(null)
    expect(await vetCandidate(service, 'cand-1')).toEqual({ status: 'not_claimed', candidateId: 'cand-1' })
  })

  describe('ENG-1173 — the cleanest copy', () => {
    const fitWith = (clutter: unknown[], extra: Record<string, unknown> = {}) => ({
      ...WATCH_OK,
      analysis: { ...WATCH_OK.analysis, clutter, ...extra },
      fit: { fits: true, score: 8, reason: 'fits', hardRule: null, viralScore: 7 },
    })
    // A wide bar of another outlet's branding (ENG-1442: burned-in captions no longer count as clutter).
    const bar = { kind: 'outlet_logo', top: 0.8, bottom: 0.9, from_seconds: null, to_seconds: null }

    it('ENG-1442 — a clip with captions burned in stays a fit, used as it is: no crop, no drop (Andre, 19 Oct); ENG-1617 — a copy without them is looked for first', async () => {
      // Production, 10–19 Oct: A47 social posts' @lovindubai clips were dropped "captions burned in,
      // and no clean copy was found". Mid-frame (never croppable) and at the bottom alike.
      const captions = [{ kind: 'captions', top: 0.45, bottom: 0.55, from_seconds: null, to_seconds: null }, { kind: 'captions', top: 0.8, bottom: 0.9, from_seconds: null, to_seconds: null }]
      m.watch.mockResolvedValueOnce(fitWith(captions))
      expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'fit', reason: 'fits' })
      // Andre, 23 Oct: a reposter's captions are clutter a clean copy would be free of; none was found here.
      expect(m.findCopy).toHaveBeenCalledTimes(1)
      const patch = lastWrite()[2]
      expect(patch).toMatchObject({ status: 'fit', reason: null, window_start: 2, window_end: 25, source_storage_path: 'o/src.mp4' })
      expect(patch.analysis).not.toHaveProperty('clean_plan')
      // The captions stay on the row: the reel reads them to keep our subtitles off (`subtitleSkipReason`).
      expect(patch.analysis).toMatchObject({ clutter: captions })
    })

    it('ENG-1617 — captions beside another outlet\'s logo mid-frame: a repost that cannot be cleaned, not used; ENG-1794 — what the hunt searched stays on the row', async () => {
      m.watch.mockResolvedValueOnce(fitWith([{ kind: 'captions', top: 0.8, bottom: 0.9, from_seconds: null, to_seconds: null }, { ...bar, top: 0.45, bottom: 0.55 }]))
      expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'unfit', reason: REPOST_SKIPPED_REASON })
      expect(lastWrite()[2]).toMatchObject({ status: 'unfit', reason: REPOST_SKIPPED_REASON, analysis: { copy_hunt: { checked: [] } } })
      expect(lastWrite()[2].analysis).not.toHaveProperty('repost')
    })

    it('a clean clip is not searched for', async () => {
      m.watch.mockResolvedValueOnce(fitWith([]))
      expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'fit' })
      expect(m.findCopy).not.toHaveBeenCalled()
    })

    // ENG-1794 (Andre, 30 Oct: the skip cost 4 of 18 client mornings) — a repost with no clean original is
    // kept as the morning's fallback: a fit marked `repost`, its clean-up planned, used only when nothing
    // else fits (`advanceVideoHunt`).
    const fallback = (credited: string[] = []) => ({ repost: { note: REPOST_FALLBACK_NOTE, credited } })

    it('ENG-1794 — no clean original of a repost whose logo bar can be cropped off: kept as the fallback, its download kept', async () => {
      m.watch.mockResolvedValueOnce(fitWith([bar]))
      expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'fit' })
      expect(m.findCopy).toHaveBeenCalledTimes(1)
      const patch = lastWrite()[2]
      expect(patch).toMatchObject({ status: 'fit', source_storage_path: 'o/src.mp4', analysis: { ...fallback(), clean_plan: { kind: 'crop' }, copy_hunt: { checked: [] } } })
    })

    it('ENG-1617 — a caption crediting another creator ("via @x") is a repost: its original is looked for even on a clean-looking clip; ENG-1794 — the fallback credits that creator', async () => {
      m.claim.mockResolvedValueOnce({ ...CANDIDATE, caption: 'Stunned 🤯 via @georgebxckley #lovindubai' })
      m.acquire.mockResolvedValueOnce({ ok: true, path: '/tmp/x.mp4', bytes: 1000, caption: 'Stunned 🤯 via @georgebxckley #lovindubai', runId: 'run-1', costUsd: 0.003 })
      m.watch.mockResolvedValueOnce(fitWith([]))
      expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'fit' })
      expect(m.findCopy).toHaveBeenCalledTimes(1)
      expect(lastWrite()[2].analysis).toMatchObject(fallback(['@georgebxckley']))
    })

    it('review: a fallback whose download could not be kept is not used (made from a fresh download it would lose its credit and its note)', async () => {
      m.claim.mockResolvedValueOnce({ ...CANDIDATE, caption: 'Stunned 🤯 via @georgebxckley #lovindubai' })
      m.acquire.mockResolvedValueOnce({ ok: true, path: '/tmp/x.mp4', bytes: 1000, caption: 'Stunned 🤯 via @georgebxckley #lovindubai', runId: 'run-1', costUsd: 0.003 })
      m.keep.mockResolvedValueOnce({ kept: null, why: 'upload_failed' })
      m.watch.mockResolvedValueOnce(fitWith([]))
      expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'unfit', reason: REPOST_SKIPPED_REASON })
      expect(lastWrite()[2]).toMatchObject({ analysis: { copy_hunt: { checked: [] } } })
    })

    it('review: a clip whose clutter cannot be cut off for want of a stored file keeps what the hunt searched', async () => {
      m.keep.mockResolvedValueOnce({ kept: null, why: 'upload_failed' })
      m.watch.mockResolvedValueOnce(fitWith([bar]))
      expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'skipped' })
      expect(lastWrite()[2]).toMatchObject({ status: 'skipped', analysis: { copy_hunt: { checked: [] } } })
    })

    it('ENG-1794 — a newsroom\'s own clip is not a repost: used as an original (its logo still blurred or cropped), no fallback mark', async () => {
      m.watch.mockResolvedValueOnce(fitWith([bar], { poster_kind: 'newsroom' }))
      expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'fit' })
      // Its cleanest copy is still looked for first.
      expect(m.findCopy).toHaveBeenCalledTimes(1)
      const patch = lastWrite()[2]
      expect(patch.analysis).toMatchObject({ poster_kind: 'newsroom', clean_plan: { kind: 'crop' } })
      expect(patch.analysis).not.toHaveProperty('repost')
    })

    it('ENG-1794 — an aggregator\'s clip is still a repost', async () => {
      m.watch.mockResolvedValueOnce(fitWith([bar], { poster_kind: 'aggregator' }))
      expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'fit' })
      expect(lastWrite()[2].analysis).toMatchObject(fallback())
    })

    it('review: a copy whose own plan is a drop is NOT adopted (the repost is then the fallback)', async () => {
      m.watch.mockResolvedValueOnce(fitWith([bar])).mockResolvedValueOnce({ ...WATCH_OK, analysis: { story_point: 'copy', keepClear: [], clutter: [{ kind: 'outlet_logo', top: 0.4, bottom: 0.6, from_seconds: null, to_seconds: null }] } })
      m.findCopy.mockResolvedValueOnce({ postUrl: 'https://x.com/clean/status/1111111111111111111', account: '@clean', path: '/tmp/copy.mp4', bytes: 5, caption: 'copy', creditAccount: '@creator', creditPostUrl: 'u', creditPlatform: 'x' })
      expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'fit' })
      expect(lastWrite()[2].analysis).toMatchObject(fallback())
      expect(lastWrite()[2].analysis).not.toHaveProperty('clean_copy')
    })

    it('review: no budget left: no copy search, and the repost is the fallback', async () => {
      m.spend.mockResolvedValueOnce({ totalUsd: 0, fromLedgerUsd: 0, reportedUsd: 0, unknownCalls: 0 }).mockResolvedValueOnce({ totalUsd: 2.5, fromLedgerUsd: 2.5, reportedUsd: 0, unknownCalls: 0 })
      m.watch.mockResolvedValueOnce(fitWith([bar]))
      expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'fit' })
      expect(m.findCopy).not.toHaveBeenCalled()
      expect(lastWrite()[2].analysis).toMatchObject(fallback())
    })

    it('a clean copy replaces it: its own download and trim, credited to the ORIGINAL creator', async () => {
      m.watch.mockResolvedValueOnce(fitWith([bar])).mockResolvedValueOnce({ ...WATCH_OK, window: { ...WATCH_OK.window, startSeconds: 1, endSeconds: 20 }, analysis: { story_point: 'clean', keepClear: [], clutter: [] } })
      m.findCopy.mockResolvedValueOnce({ postUrl: 'https://x.com/clean/status/1111111111111111111', account: '@clean', platform: 'x', path: '/tmp/copy.mp4', bytes: 5, caption: 'copy', creditAccount: '@creator', creditPostUrl: 'https://x.com/creator/status/1111111111111111112', creditPlatform: 'x' })
      m.keep.mockResolvedValueOnce({ kept: { source_storage_path: 'o/src.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/src.mp4' }, cut: null, path: '/tmp/x.mp4' })
        .mockResolvedValueOnce({ kept: { source_storage_path: 'o/copy.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/copy.mp4' }, cut: null, path: '/tmp/copy.mp4' })
      expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'fit' })
      const patch = lastWrite()[2]
      expect(patch).toMatchObject({ window_start: 1, window_end: 20, source_storage_path: 'o/copy.mp4' })
      // ENG-1617 — the card's one line says where it came from; the copy's own watch knows its platform.
      expect(patch.analysis).toMatchObject({
        credit: { account: '@creator', platform: 'x' },
        clean_copy: { account: '@clean', platform: 'x', note: "Using a clean copy from X (@clean, credited to @creator). The first copy found had another outlet's logo on it." },
      })
      expect(m.watch.mock.calls[1][0]).toMatchObject({ platform: 'x' })
      // The hunt was given more than the watch slot's 280 s (ENG-1617: up to 420 s from the slot's start).
      const huntTime = (m.findCopy.mock.calls[0][0] as { timeLeft: () => number }).timeLeft()
      expect(huntTime).toBeGreaterThan(300_000)
      // The cluttered download is not kept.
      expect(m.remove).toHaveBeenCalledWith('o/src.mp4', 'supabase', service)
    })

    it('review: a stretched slot never runs past the morning hunt\'s own deadline', async () => {
      m.hunt = { ...m.hunt!, deadline_at: new Date(Date.now() + 200_000).toISOString() }
      m.watch.mockResolvedValueOnce(fitWith([bar]))
      await vetCandidate(service, 'cand-1')
      const huntTime = (m.findCopy.mock.calls[0][0] as { timeLeft: () => number }).timeLeft()
      expect(huntTime).toBeLessThanOrEqual(280_000)
    })

    it('review: a copy whose own clean-up costs more than the original\'s is not used (a captions-only clip stays whole)', async () => {
      const captions = { kind: 'captions', top: 0.8, bottom: 0.9, from_seconds: null, to_seconds: null }
      // The copy's own watch finds another outlet's bar at the bottom: it would be cropped.
      m.watch.mockResolvedValueOnce(fitWith([captions])).mockResolvedValueOnce({ ...WATCH_OK, analysis: { story_point: 'copy', keepClear: [], clutter: [bar] } })
      m.findCopy.mockResolvedValueOnce({ postUrl: 'https://x.com/clean/status/1111111111111111111', account: '@clean', platform: 'x', path: '/tmp/copy.mp4', bytes: 5, caption: 'copy', creditAccount: '@clean', creditPostUrl: 'https://x.com/clean/status/1111111111111111111', creditPlatform: 'x' })
      expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'fit' })
      const patch = lastWrite()[2]
      expect(patch).toMatchObject({ source_storage_path: 'o/src.mp4' })
      expect(patch.analysis).not.toHaveProperty('clean_copy')
      expect(patch.analysis).not.toHaveProperty('clean_plan')
    })

    const largeCopy = () => {
      m.probe.mockResolvedValueOnce({ durationSeconds: 30, width: 1080, height: 1920, hasAudio: true })
        .mockResolvedValueOnce({ durationSeconds: 200, width: 1080, height: 1920, hasAudio: true })
      m.watch.mockResolvedValueOnce(fitWith([bar])).mockResolvedValueOnce({ ...WATCH_OK, window: { ...WATCH_OK.window, startSeconds: 100, endSeconds: 120 }, analysis: { story_point: 'clean', keepClear: [], clutter: [], main_action_seconds: 110 } })
      m.findCopy.mockResolvedValueOnce({ postUrl: 'https://x.com/clean/status/1111111111111111111', account: '@clean', path: '/tmp/copy.mp4', bytes: 5, caption: 'copy', creditAccount: '@creator', creditPostUrl: 'https://x.com/creator/status/1111111111111111112', creditPlatform: 'x' })
    }

    it('ENG-1230 — a clean copy too large to keep whole is kept cut to its window, its times moved onto the cut', async () => {
      largeCopy()
      m.keep.mockResolvedValueOnce({ kept: { source_storage_path: 'o/src.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/src.mp4' }, cut: null, path: '/tmp/x.mp4' })
        .mockResolvedValueOnce({ kept: { source_storage_path: 'o/copy-cut.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/copy-cut.mp4' }, cut: { fromSeconds: 70, seconds: 80, originalSeconds: 200 }, path: '/tmp/copy.mp4.kept.mp4' })
      expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'fit' })
      // The copy's keep is given its window, so it can cut to it.
      expect((m.keep.mock.calls[1] as unknown[])[3]).toBe('/tmp/copy.mp4')
      expect((m.keep.mock.calls[1] as unknown[])[4]).toMatchObject({ durationSeconds: 200, window: { startSeconds: 100, endSeconds: 120 } })
      const patch = lastWrite()[2]
      expect(patch).toMatchObject({ window_start: 30, window_end: 50, source_seconds: 80, source_storage_path: 'o/copy-cut.mp4' })
      expect(patch.analysis).toMatchObject({ main_action_seconds: 40, credit: { account: '@creator' }, kept_cut: { from_seconds: 70 } })
      // The row pointed at the original until it pointed at the copy's file; only then is it deleted.
      expect(m.remove).toHaveBeenCalledWith('o/src.mp4', 'supabase', service)
      const pointedAtCopy = m.update.mock.calls.findIndex((call) => (call as unknown[])[2] && ((call as unknown[])[2] as Record<string, unknown>).source_storage_path === 'o/copy-cut.mp4')
      expect(m.remove.mock.invocationCallOrder[0]).toBeGreaterThan(m.update.mock.invocationCallOrder[pointedAtCopy])
    })

    it('review: a clean copy that cannot be kept at all is NOT adopted; the repost is the fallback, its own kept file kept', async () => {
      largeCopy()
      m.keep.mockResolvedValueOnce({ kept: { source_storage_path: 'o/src.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/src.mp4' }, cut: null, path: '/tmp/x.mp4' })
        .mockResolvedValueOnce({ kept: null, why: 'too_large' })
      expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'fit' })
      const patch = lastWrite()[2]
      expect(patch).toMatchObject({ source_storage_path: 'o/src.mp4', analysis: { repost: { note: REPOST_FALLBACK_NOTE }, copy_hunt: { not_used: { reason: 'its file could not be stored' } } } })
      expect(patch.analysis).not.toHaveProperty('credit')
      expect(m.remove).not.toHaveBeenCalledWith('o/src.mp4', 'supabase', service)
    })
  })
})

describe('ENG-1627 — the contender\'s AI calls carry its client and the morning run', () => {
  it('the watch runs inside a scope naming the workspace, the morning run and the owner', async () => {
    m.hunt = { ...m.hunt!, brief: { ownerUserId: 'owner-1', runId: 'routine-run-1', brandFit: { brandName: 'T10' } } }
    let seen: ReturnType<typeof currentCostAttribution> = null
    m.watch.mockImplementation(async () => {
      seen = currentCostAttribution()
      return { ...WATCH_OK, fit: { fits: false, score: 2, reason: 'A gym advert, not news.', hardRule: 'advert', viralScore: 6 } }
    })
    await vetCandidate(service, 'cand-1')
    expect(seen).toMatchObject({ workspaceId: 'ws-1', runId: 'routine-run-1', publisherId: 'owner-1' })
    expect(currentCostAttribution()).toBeNull()
  })
})
