// @vitest-environment node
/**
 * ENG-1171 — one contender, watched against the brand in its own slot. Fails closed: a clip that
 * could not be watched, or with no brand verdict, is never a fit. A download nobody will use is not
 * kept. The cap is checked before any spend, and every cost is named on the row.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  claim: vi.fn(),
  update: vi.fn(async (..._a: unknown[]) => true),
  hunt: { stage: 'watching', brief: { ownerUserId: 'owner-1', brandFit: { brandName: 'T10' } } } as Record<string, unknown> | null,
  spend: vi.fn(async () => ({ totalUsd: 0, fromLedgerUsd: 0, reportedUsd: 0, unknownCalls: 0 })),
  acquire: vi.fn(),
  probe: vi.fn(async () => ({ durationSeconds: 30, width: 1080, height: 1920, hasAudio: true })),
  keep: vi.fn(async () => ({ source_storage_path: 'o/src.mp4', source_storage_provider: 'supabase', source_video_url: 'https://cdn/src.mp4' })),
  watch: vi.fn(),
  remove: vi.fn(async () => undefined),
}))
vi.mock('../candidate-store', async (orig) => ({
  ...(await orig<typeof import('../candidate-store')>()),
  claimCandidate: m.claim,
  updateCandidate: m.update,
  getHunt: async () => m.hunt,
}))
vi.mock('../video-budget', async (orig) => ({ ...(await orig<typeof import('../video-budget')>()), videoSpendForDay: m.spend }))
vi.mock('@/lib/ingest/social-post-media', () => ({ classifyReelSourceUrl: () => ({ ok: true, platform: 'instagram', url: 'https://www.instagram.com/reel/x/' }), acquireSocialVideo: m.acquire }))
vi.mock('../compose-seventy-thirty', async (orig) => ({ ...(await orig<typeof import('../compose-seventy-thirty')>()), probeMedia: m.probe }))
vi.mock('../prepare-reel', async (orig) => ({ ...(await orig<typeof import('../prepare-reel')>()), keepSource: m.keep }))
vi.mock('../reel-watch', async (orig) => ({ ...(await orig<typeof import('../reel-watch')>()), watchReel: m.watch }))
vi.mock('@/lib/storage/upload-video', () => ({ deleteVideoFromStorage: m.remove, uploadVideoToStorage: vi.fn() }))

import { NOT_JUDGED_REASON, vetCandidate } from '../vet-candidate'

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
  m.hunt = { stage: 'watching', brief: { ownerUserId: 'owner-1', brandFit: { brandName: 'T10' } } }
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

  it('fails closed: no brand verdict, or no watch at all, is never a fit', async () => {
    m.watch.mockResolvedValueOnce({ ...WATCH_OK, fit: null })
    expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'failed', reason: NOT_JUDGED_REASON })
    m.watch.mockResolvedValueOnce({ ...WATCH_OK, analysis: null, fit: null })
    expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'failed' })
  })

  it('the cap is checked before any spend', async () => {
    m.spend.mockResolvedValueOnce({ totalUsd: 2.01, fromLedgerUsd: 2.01, reportedUsd: 0, unknownCalls: 0 })
    expect(await vetCandidate(service, 'cand-1')).toMatchObject({ status: 'skipped', reason: expect.stringMatching(/budget/) })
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

  it('a candidate another slot has is left alone', async () => {
    m.claim.mockResolvedValueOnce(null)
    expect(await vetCandidate(service, 'cand-1')).toEqual({ status: 'not_claimed', candidateId: 'cand-1' })
  })
})
