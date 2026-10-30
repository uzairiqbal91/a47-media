// @vitest-environment node
/**
 * ENG-1171 — the morning's videos are watched before they are chosen. The rules, each from the ticket
 * or the design review (9 Oct): never pad (zero is a valid morning), the choice is recorded before any
 * item so a re-run never doubles a video, a candidate still out at the deadline is left out, a
 * stopped day gets nothing, and the cap and the client's usage are checked before any watch is paid.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  hunt: null as Record<string, unknown> | null,
  candidates: [] as Array<Record<string, unknown>>,
  claim: vi.fn(),
  updateCandidate: vi.fn(async (..._a: unknown[]) => true),
  updateHunt: vi.fn(async (..._a: unknown[]) => undefined),
  recordChoice: vi.fn(async (_s: unknown, _p: string, ids: readonly string[]) => [...ids]),
  deleteHunt: vi.fn(async () => undefined),
  insertHunt: vi.fn(),
  insertCandidates: vi.fn(),
  append: vi.fn(),
  insertReels: vi.fn(),
  dispatchReels: vi.fn(async (ids: readonly string[]) => ({ started: [...ids], failed: [] })),
  dispatchVets: vi.fn(async (ids: readonly string[]) => ({ started: [...ids], failed: [] })),
  notify: vi.fn(async () => 'sent'),
  spend: vi.fn(async () => ({ totalUsd: 0, fromLedgerUsd: 0, reportedUsd: 0, unknownCalls: 0 })),
  gate: { run: true } as Record<string, unknown>,
  existingItems: [] as Array<{ id: string; material: unknown }>,
  relist: [] as Array<Array<Record<string, unknown>>>,
  neverRepost: new Set<string>(),
  topics: ['Dubai life'] as string[],
  topUp: vi.fn(),
  dispatchAdvance: vi.fn(async (ids: string) => ({ started: [ids], failed: [] })),
}))

vi.mock('@/lib/clip-reel/candidate-store', () => ({
  OPEN_CANDIDATE_STATUSES: ['queued', 'watching'],
  getHunt: async () => m.hunt,
  listCandidates: async () => (m.relist.length > 0 ? m.relist.shift()! : m.candidates).map((c) => ({ ...c })),
  claimChoice: m.claim,
  updateCandidate: m.updateCandidate,
  updateHunt: m.updateHunt,
  recordChoice: m.recordChoice,
  deleteHunt: m.deleteHunt,
  insertHunt: m.insertHunt,
  insertCandidates: m.insertCandidates,
}))
vi.mock('../plan-store', () => ({ appendVideoItems: m.append }))
vi.mock('../never-repost', async (orig) => ({ ...(await orig<typeof import('../never-repost')>()), loadNeverRepostKeys: async () => m.neverRepost }))
vi.mock('../video-topup', async (orig) => ({ ...(await orig<typeof import('../video-topup')>()), topUpHunt: m.topUp }))
vi.mock('@/lib/clip-reel/reel-store', () => ({ MONTAGE_MAX_CLIPS: 5, insertReels: m.insertReels }))
vi.mock('@/lib/clip-reel/reel-dispatch', () => ({ dispatchReelPrep: m.dispatchReels, dispatchCandidateVets: m.dispatchVets }))
vi.mock('../reel-card-notice', () => ({ notifyWhenVideosSettle: m.notify }))
vi.mock('@/lib/clip-reel/video-budget', async (orig) => ({ ...(await orig<typeof import('@/lib/clip-reel/video-budget')>()), videoSpendForDay: m.spend }))
vi.mock('@/lib/usage/workspace-billing', () => ({ backgroundWorkGate: async () => m.gate }))
vi.mock('@/lib/brand/brand-identity', () => ({ loadBrandIdentity: async () => ({ name: 'Torchlight 10', lensVoiceBrief: 'Warm, practical stories for Dubai families.' }) }))
vi.mock('@/lib/ai/openrouter-cost-ledger', () => ({ recordOpenRouterCost: async () => ({ recorded: true }) }))
vi.mock('@/lib/storage/upload-video', () => ({ deleteVideoFromStorage: vi.fn(async () => undefined) }))

import { currentCostAttribution } from '@/lib/ai/cost-attribution-context'
import { REPOST_FALLBACK_NOTE, REPOST_SKIPPED_REASON } from '@/lib/clip-reel/clean-copy'
import { HUNT_CONTENDERS, NOTHING_FOUND_NOTE, NO_FIT_NOTE, NOT_CHOSEN_REASON, OUT_OF_TIME_REASON, advanceVideoHunt, startVideoHunt } from '../video-hunt'

const NOW = new Date('2026-10-09T05:00:00.000Z')
const BRIEF = {
  brandFit: { brandName: 'Torchlight 10', beat: 'Dubai life', profile: null, audience: 'UAE residents', regionLines: [], offLimits: [], bannedBeats: [], redLines: [], thingsWeNeverDo: [] },
  recentOutput: ['Old story'],
  slotTimes: ['09:00', '13:00'],
  ownerUserId: 'owner-1',
  max: 3,
}
const HUNT = { plan_id: 'plan-1', client_workspace_id: 'ws-1', plan_date: '2026-10-09', stage: 'watching', brief: BRIEF, chosen_candidate_ids: null, tiers_done: ['x', 'wider'], outcome: null, deadline_at: '2026-10-09T05:12:00.000Z', claimed_at: null, created_at: '2026-10-09T05:00:00.000Z' }

function candidate(id: string, status: string, extra: Record<string, unknown> = {}) {
  return {
    id, plan_id: 'plan-1', client_workspace_id: 'ws-1', plan_date: '2026-10-09', tier: 'watch_list', status, platform: 'instagram',
    post_url: `https://www.instagram.com/reel/${id}/`, account: `@acct_${id}`, caption: `caption ${id}`, posted_at: null, views: 10_000, likes: 900,
    duration_seconds: 30, also_posted_by: [], headline: `Working title ${id}`, bucket: 'local_flavor', pick_reason: null,
    fit: status === 'fit' ? { fits: true, score: 8, reason: `fits ${id}`, hard_rule: null, viral_score: 7 } : null,
    reason: status === 'unfit' ? 'an advert for a gym' : null,
    analysis: { story_point: `story ${id}` }, source_seconds: 30, source_caption: `caption ${id}`,
    source_storage_path: `o/${id}.mp4`, source_storage_provider: 'supabase', source_video_url: `https://cdn/${id}.mp4`,
    ...extra,
  }
}

const service = {
  from: () => {
    const chain: Record<string, unknown> = {
      select: () => chain, eq: () => chain, neq: () => chain,
      maybeSingle: async () => ({ data: { primary_beats: m.topics }, error: null }),
      then: (resolve: (v: unknown) => unknown) => resolve({ data: m.existingItems.length > 0 ? m.existingItems : [{ id: 'car-item', headline: 'Carousel story', format: 'carousel' }], error: null }),
    }
    return chain
  },
}

const answer = (content: string) => vi.fn(async () => ({ content, finishReason: 'stop', model: 'm', usage: null, costUsd: 0.001, requestId: 'gen-1' }))

beforeEach(() => {
  vi.clearAllMocks()
  m.hunt = { ...HUNT }
  m.candidates = []
  m.existingItems = []
  m.relist = []
  m.neverRepost = new Set()
  m.topics = ['Dubai life']
  m.gate = { run: true }
  m.recordChoice.mockImplementation(async (_s: unknown, _p: string, ids: readonly string[], montage?: Record<string, string[]>) => {
    m.hunt = { ...m.hunt, chosen_candidate_ids: [...ids], montage: montage ?? null }
    return [...ids]
  })
  m.claim.mockImplementation(async () => ({ ...m.hunt, stage: 'choosing' }))
  m.append.mockImplementation(async (_s: unknown, _p: string, drafts: Array<{ material: { video: { candidate_id: string } } }>) => ({
    written: true,
    inserted: drafts.map((d, i) => ({ id: `item-${i}`, material: d.material })),
  }))
  m.insertReels.mockImplementation(async (_s: unknown, reels: Array<{ planItemId: string }>) => reels.map((r, i) => ({ id: `reel-${i}`, plan_item_id: r.planItemId })))
})

describe('advanceVideoHunt', () => {
  it('ENG-1176: other clips of the same story are recorded WITH the choice, cut into one reel, kept, and not "passed over"', async () => {
    m.candidates = [candidate('a', 'fit'), candidate('b', 'fit'), candidate('c', 'fit'), candidate('d', 'fit')]
    const callModel = answer(JSON.stringify({ picks: [{ id: 'c1', headline: 'Flood', bucket: 'local_flavor', reason: 'r', with: ['c2', 'c3'] }], passed: [{ id: 'c4', reason: 'weaker' }] }))
    await advanceVideoHunt(service as never, 'plan-1', NOW, { callModel: callModel as never })
    expect(m.recordChoice).toHaveBeenCalledWith(expect.anything(), 'plan-1', ['a'], { a: ['b', 'c'] })
    expect(m.insertReels).toHaveBeenCalledWith(expect.anything(), [expect.objectContaining({ candidateId: 'a', montageCandidateIds: ['b', 'c'] })])
    expect(m.updateCandidate).toHaveBeenCalledWith(expect.anything(), 'b', { status: 'chosen' })
    expect(m.updateCandidate).toHaveBeenCalledWith(expect.anything(), 'c', { status: 'chosen' })
    expect(m.updateCandidate).toHaveBeenCalledWith(expect.anything(), 'd', expect.objectContaining({ status: 'not_chosen' }))
    const outcome = (m.updateHunt.mock.calls.at(-1) as unknown[])[2] as { outcome: { chosen: number; passed: Array<{ account: string }> } }
    expect(outcome.outcome.chosen).toBe(1)
    expect(outcome.outcome.passed.map((p) => p.account)).toEqual(['@acct_d'])
    // The prompt offers the montage, and says it is the exception.
    expect(((callModel.mock.calls[0] as unknown[])[0] as string)).toMatch(/MONTAGE/)
  })

  it('ENG-1176 review: a slot whose choice lost to the same videos uses the STORED montage (never frees its clips)', async () => {
    m.candidates = [candidate('a', 'fit'), candidate('b', 'fit'), candidate('c', 'fit')]
    // Another slot already recorded [a] with b cut in; this slot's model picks [a] with nothing.
    m.recordChoice.mockImplementationOnce(async () => { m.hunt = { ...m.hunt, chosen_candidate_ids: ['a'], montage: { a: ['b'] } }; return ['a'] })
    await advanceVideoHunt(service as never, 'plan-1', NOW, { callModel: answer(JSON.stringify({ picks: [{ id: 'c1', headline: 'A', bucket: 'local_flavor', reason: 'r' }], passed: [] })) as never })
    expect(m.insertReels).toHaveBeenCalledWith(expect.anything(), [expect.objectContaining({ candidateId: 'a', montageCandidateIds: ['b'] })])
    expect(m.updateCandidate).not.toHaveBeenCalledWith(expect.anything(), 'b', expect.objectContaining({ status: 'not_chosen' }))
  })

  it('ENG-1176: a montage never takes another pick, an unknown id, or itself', async () => {
    m.candidates = [candidate('a', 'fit'), candidate('b', 'fit')]
    await advanceVideoHunt(service as never, 'plan-1', NOW, {
      callModel: answer(JSON.stringify({ picks: [{ id: 'c1', headline: 'A', bucket: 'local_flavor', reason: 'r', with: ['c2', 'c9', 'c1'] }, { id: 'c2', headline: 'B', bucket: 'local_flavor', reason: 'r' }], passed: [] })) as never,
    })
    expect(m.recordChoice).toHaveBeenCalledWith(expect.anything(), 'plan-1', ['a', 'b'])
    expect(m.insertReels).toHaveBeenCalledWith(expect.anything(), [expect.objectContaining({ candidateId: 'a', montageCandidateIds: [] }), expect.objectContaining({ candidateId: 'b', montageCandidateIds: [] })])
  })

  it('ENG-1176: a slot that takes over rebuilds the recorded montage; a clip since put on the never-repost list is left out', async () => {
    m.hunt = { ...HUNT, stage: 'choosing', chosen_candidate_ids: ['a'], montage: { a: ['b', 'c'] } }
    m.claim.mockImplementation(async () => ({ ...m.hunt }))
    m.candidates = [candidate('a', 'chosen'), candidate('b', 'fit'), candidate('c', 'fit')]
    m.neverRepost = new Set(['instagram:@acct_c'])
    await advanceVideoHunt(service as never, 'plan-1', NOW)
    expect(m.insertReels).toHaveBeenCalledWith(expect.anything(), [expect.objectContaining({ candidateId: 'a', montageCandidateIds: ['b'] })])
  })

  it('waits while a contender is still being watched, before the deadline', async () => {
    m.candidates = [candidate('a', 'fit'), candidate('b', 'watching')]
    expect(await advanceVideoHunt(service as never, 'plan-1', NOW)).toBe('waiting')
    expect(m.claim).not.toHaveBeenCalled()
  })

  it('review: a hunt with no contenders and no search (a half-failed start) ends quietly — never "no video fit"', async () => {
    m.hunt = { ...HUNT, tiers_done: [] }
    m.candidates = []
    const nearDeadline = new Date('2026-10-09T05:13:00.000Z')
    expect(await advanceVideoHunt(service as never, 'plan-1', nearDeadline)).toBe('done')
    expect(m.topUp).not.toHaveBeenCalled()
    expect(m.updateHunt).toHaveBeenCalledWith(expect.anything(), 'plan-1', { stage: 'done', outcome: { chosen: 0, passed: [], note: null }, claimed_at: null })
    expect(m.append).not.toHaveBeenCalled()
    // The notice is still asked for (a no-op when the morning already sent it).
    expect(m.notify).toHaveBeenCalledTimes(1)
  })

  it('ENG-1172: nothing found after searching X and wider says so on the card', async () => {
    m.candidates = []
    expect(await advanceVideoHunt(service as never, 'plan-1', NOW)).toBe('done')
    expect(m.updateHunt).toHaveBeenCalledWith(expect.anything(), 'plan-1', { stage: 'done', outcome: { chosen: 0, passed: [], note: NOTHING_FOUND_NOTE }, claimed_at: null })
    expect(m.notify).toHaveBeenCalledTimes(1)
  })

  it('ENG-1172: fewer than 3 fit and time is left: the next tier is searched before anything is chosen', async () => {
    m.hunt = { ...HUNT, tiers_done: [] }
    m.candidates = [candidate('a', 'fit'), candidate('b', 'unfit')]
    m.topUp.mockResolvedValueOnce({ kind: 'searched', tier: 'x', added: 3 })
    expect(await advanceVideoHunt(service as never, 'plan-1', NOW, { searchHere: true })).toBe('searching')
    expect(m.topUp).toHaveBeenCalledTimes(1)
    expect(m.claim).not.toHaveBeenCalled()
  })

  it('review: a search never runs in a watch slot or the sweep — it is handed to the hunt\'s own slot', async () => {
    m.hunt = { ...HUNT, tiers_done: [] }
    m.candidates = [candidate('a', 'fit')]
    expect(await advanceVideoHunt(service as never, 'plan-1', NOW, { dispatchAdvance: m.dispatchAdvance as never })).toBe('searching')
    expect(m.topUp).not.toHaveBeenCalled()
    expect(m.dispatchAdvance).toHaveBeenCalledWith('plan-1')
    // …and in its own slot, only with room for a whole search.
    expect(await advanceVideoHunt(service as never, 'plan-1', NOW, { searchHere: true, slotDeadlineMs: Date.now() + 60_000, dispatchAdvance: m.dispatchAdvance as never })).toBe('searching')
    expect(m.topUp).not.toHaveBeenCalled()
  })

  it('review: an account put on the never-repost list during the morning is not chosen', async () => {
    m.candidates = [candidate('a', 'fit'), candidate('b', 'fit')]
    m.neverRepost = new Set(['instagram:@acct_a'])
    await advanceVideoHunt(service as never, 'plan-1', NOW, { callModel: answer(JSON.stringify({ picks: [{ id: 'c1', headline: 'B', bucket: 'local_flavor', reason: 'r' }], passed: [] })) as never })
    expect(m.updateCandidate).toHaveBeenCalledWith(expect.anything(), 'a', expect.objectContaining({ status: 'not_chosen', reason: 'This account is on your never-repost list.' }))
    expect(m.recordChoice).toHaveBeenCalledWith(expect.anything(), 'plan-1', ['b'])
  })

  it('ENG-1172: a tier that adds nothing moves on (next tier, then the choice)', async () => {
    m.hunt = { ...HUNT, tiers_done: ['x'] }
    m.candidates = [candidate('a', 'fit')]
    m.topUp.mockImplementationOnce(async () => { m.hunt = { ...HUNT, tiers_done: ['x', 'wider'] }; return { kind: 'searched', tier: 'wider', added: 0 } })
    await advanceVideoHunt(service as never, 'plan-1', NOW, { searchHere: true, callModel: answer(JSON.stringify({ picks: [{ id: 'c1', headline: 'A', bucket: 'local_flavor', reason: 'r' }], passed: [] })) as never })
    expect(m.topUp).toHaveBeenCalledTimes(1)
    expect(m.recordChoice).toHaveBeenCalledWith(expect.anything(), 'plan-1', ['a'])
  })

  it('ENG-1172: three fits already — no search is paid for', async () => {
    m.hunt = { ...HUNT, tiers_done: [] }
    m.candidates = [candidate('a', 'fit'), candidate('b', 'fit'), candidate('c', 'fit')]
    await advanceVideoHunt(service as never, 'plan-1', NOW, { callModel: answer(JSON.stringify({ picks: [], passed: [] })) as never })
    expect(m.topUp).not.toHaveBeenCalled()
  })

  it('only one caller chooses: a lost claim does nothing', async () => {
    m.candidates = [candidate('a', 'fit')]
    m.claim.mockResolvedValueOnce(null)
    expect(await advanceVideoHunt(service as never, 'plan-1', NOW)).toBe('not_ours')
    expect(m.append).not.toHaveBeenCalled()
  })

  it('never pads: nothing fit, so no choice call, no item, and the card says no video fit the brand', async () => {
    m.candidates = [candidate('a', 'unfit'), candidate('b', 'failed', { reason: 'The post could not be downloaded.' })]
    const callModel = vi.fn()
    expect(await advanceVideoHunt(service as never, 'plan-1', NOW, { callModel: callModel as never })).toBe('done')
    expect(callModel).not.toHaveBeenCalled()
    expect(m.append).toHaveBeenCalledWith(expect.anything(), 'plan-1', [])
    const done = m.updateHunt.mock.calls.find((call) => (call[2] as { stage?: string }).stage === 'done')![2] as { outcome: { chosen: number; note: string; passed: Array<{ reason: string }> } }
    expect(done.outcome).toMatchObject({ chosen: 0, note: NO_FIT_NOTE })
    expect(done.outcome.passed.map((p) => p.reason)).toEqual(['an advert for a gym', 'The post could not be downloaded.'])
    // No reel will settle the plan, so the hunt announces the card itself.
    expect(m.notify).toHaveBeenCalledTimes(1)
    expect(m.dispatchReels).not.toHaveBeenCalled()
  })

  describe('ENG-1794 — a repost with no clean original is the morning\'s fallback (Andre, 30 Oct)', () => {
    const repost = (id: string) => candidate(id, 'fit', { analysis: { story_point: `story ${id}`, repost: { note: REPOST_FALLBACK_NOTE, credited: [] } } })

    it('another video fits: the repost is not used (as before), and its download is deleted', async () => {
      m.candidates = [candidate('a', 'fit'), repost('r')]
      const callModel = answer(JSON.stringify({ picks: [{ id: 'c1', headline: 'A', bucket: 'local_flavor', reason: 'r' }], passed: [] }))
      expect(await advanceVideoHunt(service as never, 'plan-1', NOW, { callModel: callModel as never })).toBe('done')
      expect(m.updateCandidate).toHaveBeenCalledWith(expect.anything(), 'r', expect.objectContaining({ status: 'unfit', reason: REPOST_SKIPPED_REASON, source_storage_path: null }))
      expect(m.recordChoice).toHaveBeenCalledWith(expect.anything(), 'plan-1', ['a'])
      // The choice is never even shown the repost.
      const prompt = JSON.stringify(callModel.mock.calls[0] as unknown[])
      expect(prompt).toContain('@acct_a')
      expect(prompt).not.toContain('@acct_r')
    })

    it('review: the choice takes none of the brand\'s own: the reposts are offered next, on their own', async () => {
      m.candidates = [candidate('a', 'fit'), repost('r')]
      const callModel = vi.fn()
        .mockResolvedValueOnce({ content: JSON.stringify({ picks: [], passed: [{ id: 'c1', reason: 'A repeat of yesterday.' }] }), finishReason: 'stop', model: 'm', usage: null, costUsd: 0.001, requestId: 'gen-1' })
        .mockResolvedValueOnce({ content: JSON.stringify({ picks: [{ id: 'c1', headline: 'R', bucket: 'local_flavor', reason: 'r' }], passed: [] }), finishReason: 'stop', model: 'm', usage: null, costUsd: 0.001, requestId: 'gen-2' })
      expect(await advanceVideoHunt(service as never, 'plan-1', NOW, { callModel: callModel as never })).toBe('done')
      expect(callModel).toHaveBeenCalledTimes(2)
      const second = JSON.stringify(callModel.mock.calls[1] as unknown[])
      expect(second).toContain('@acct_r')
      expect(second).not.toContain('@acct_a')
      expect(m.recordChoice).toHaveBeenCalledWith(expect.anything(), 'plan-1', ['r'])
      // The brand's own clip keeps the choice's reason.
      expect(m.updateCandidate).toHaveBeenCalledWith(expect.anything(), 'a', expect.objectContaining({ status: 'not_chosen', reason: 'A repeat of yesterday.' }))
    })

    it('review: reposts the fallback choice passes on are not used (unfit), so a later morning never pays to watch them again', async () => {
      m.candidates = [repost('r1'), repost('r2')]
      const callModel = answer(JSON.stringify({ picks: [{ id: 'c1', headline: 'R', bucket: 'local_flavor', reason: 'r' }], passed: [] }))
      await advanceVideoHunt(service as never, 'plan-1', NOW, { callModel: callModel as never })
      const chosenId = (m.recordChoice.mock.calls[0][2] as string[])[0]
      const other = chosenId === 'r1' ? 'r2' : 'r1'
      expect(m.updateCandidate).toHaveBeenCalledWith(expect.anything(), other, expect.objectContaining({ status: 'unfit', reason: REPOST_SKIPPED_REASON, source_storage_path: null }))
    })

    it('nothing else fits: the repost is chosen and made, credited', async () => {
      m.candidates = [repost('r'), candidate('b', 'unfit')]
      const callModel = answer(JSON.stringify({ picks: [{ id: 'c1', headline: 'R', bucket: 'local_flavor', reason: 'r' }], passed: [] }))
      expect(await advanceVideoHunt(service as never, 'plan-1', NOW, { callModel: callModel as never })).toBe('done')
      expect(m.recordChoice).toHaveBeenCalledWith(expect.anything(), 'plan-1', ['r'])
      expect(m.updateCandidate).not.toHaveBeenCalledWith(expect.anything(), 'r', expect.objectContaining({ status: 'unfit' }))
      expect(m.insertReels).toHaveBeenCalledWith(expect.anything(), [expect.objectContaining({ candidateId: 'r', account: '@acct_r' })])
    })

    it('a fallback repost does not stop the search for videos of the brand\'s own', async () => {
      m.hunt = { ...HUNT, tiers_done: [] }
      m.candidates = [repost('r1'), repost('r2'), repost('r3')]
      m.topUp.mockResolvedValueOnce({ kind: 'searched', tier: 'x', added: 2 })
      expect(await advanceVideoHunt(service as never, 'plan-1', NOW, { searchHere: true })).toBe('searching')
      expect(m.topUp).toHaveBeenCalledTimes(1)
    })

    it('review: a repost a recorded choice already took (a slot that took over) stays chosen', async () => {
      m.hunt = { ...HUNT, chosen_candidate_ids: ['r'] }
      m.candidates = [candidate('a', 'fit'), repost('r')]
      expect(await advanceVideoHunt(service as never, 'plan-1', NOW)).toBe('done')
      expect(m.updateCandidate).not.toHaveBeenCalledWith(expect.anything(), 'r', expect.objectContaining({ status: 'unfit' }))
      expect(m.updateCandidate).toHaveBeenCalledWith(expect.anything(), 'r', { status: 'chosen' })
    })
  })

  it('ENG-1503 — only the two best fitting spares keep their downloads; the rest are deleted', async () => {
    m.candidates = [candidate('a', 'fit'), candidate('b', 'fit'), candidate('d', 'fit', { fit: { fits: true, score: 9, reason: 'd', hard_rule: null, viral_score: 7 } }), candidate('e', 'fit', { fit: { fits: true, score: 5, reason: 'e', hard_rule: null, viral_score: 7 } })]
    m.recordChoice.mockImplementation(async (_s: unknown, _p: string, ids: readonly string[]) => [...ids])
    m.append.mockImplementation(async (_s: unknown, _p: string, drafts: Array<{ material: unknown }>) => ({ written: true, inserted: drafts.map((d, i) => ({ id: `item-${i}`, material: d.material })) }))
    // Offered best first: d (9) = c1, a (8) = c2, b (8) = c3, e (5) = c4. The reel takes a.
    const callModel = answer(JSON.stringify({ picks: [{ id: 'c2', headline: 'Rain', bucket: 'daily_brief', reason: 'r' }], passed: [] }))
    expect(await advanceVideoHunt(service as never, 'plan-1', NOW, { callModel: callModel as never })).toBe('done')
    const cleared = (id: string) => m.updateCandidate.mock.calls.some((call) => call[1] === id && (call[2] as { source_storage_path?: unknown }).source_storage_path === null)
    expect(cleared('d')).toBe(false)
    expect(cleared('b')).toBe(false)
    expect(cleared('e')).toBe(true)
  })

  it('chooses from the fits, records the choice BEFORE writing items, and reuses each candidate for its reel', async () => {
    m.candidates = [candidate('a', 'fit'), candidate('b', 'fit'), candidate('c', 'unfit')]
    const order: string[] = []
    m.recordChoice.mockImplementation(async (_s: unknown, _p: string, ids: readonly string[]) => { order.push('choice'); return [...ids] })
    m.append.mockImplementation(async (_s: unknown, _p: string, drafts: Array<{ material: unknown }>) => { order.push('items'); return { written: true, inserted: drafts.map((d, i) => ({ id: `item-${i}`, material: d.material })) } })
    // Candidates are offered best first as c1, c2 (both fit 8/7 here, so in list order).
    const callModel = answer(JSON.stringify({ picks: [{ id: 'c2', headline: 'Rain over the Creek', bucket: 'daily_brief', reason: 'Dubai weather is the brand\'s daily beat.' }], passed: [{ id: 'c1', reason: 'same story as a carousel today' }] }))
    expect(await advanceVideoHunt(service as never, 'plan-1', NOW, { callModel: callModel as never })).toBe('done')
    expect(order).toEqual(['choice', 'items'])
    expect(m.recordChoice).toHaveBeenCalledWith(expect.anything(), 'plan-1', ['b'])
    const drafts = (m.append.mock.calls[0] as unknown[])[2] as Array<{ headline: string; reason: string; format: string; material: { video: { candidate_id: string } } }>
    expect(drafts).toEqual([expect.objectContaining({ headline: 'Rain over the Creek', format: 'clip_reel', reason: 'Dubai weather is the brand\'s daily beat.' })])
    expect(drafts[0].material.video.candidate_id).toBe('b')
    expect((m.insertReels.mock.calls[0] as unknown[])[1]).toEqual([expect.objectContaining({ planItemId: 'item-0', candidateId: 'b', sourcePostUrl: 'https://www.instagram.com/reel/b/' })])
    expect(m.dispatchReels).toHaveBeenCalledWith(['reel-0'])
    expect(m.updateCandidate).toHaveBeenCalledWith(expect.anything(), 'b', { status: 'chosen' })
    // ENG-1503 — a fitting spare keeps its download for the day's clip picker.
    expect(m.updateCandidate).toHaveBeenCalledWith(expect.anything(), 'a', { status: 'not_chosen', reason: 'same story as a carousel today' })
    // The choice prompt carries what each video SHOWS and why it fits, plus the live day and recent output.
    const [system, user] = (callModel.mock.calls[0] as unknown as [string, string])
    expect(system).toContain('AT MOST 3')
    expect(user).toContain('Carousel story')
    expect(user).toContain('Old story')
    expect(user).toContain('What it shows: story a')
    expect(user).toContain('Why it fits: fits a')
  })

  it('ENG-1198: a same-story clip for today\'s carousel is kept as a pair (never its own reel) and offered as a video carousel', async () => {
    m.candidates = [candidate('a', 'fit'), candidate('b', 'fit')]
    m.recordChoice.mockImplementation(async (_s: unknown, _p: string, ids: readonly string[]) => [...ids])
    const callModel = answer(JSON.stringify({ picks: [{ id: 'c2', headline: 'Rain', bucket: 'daily_brief', reason: 'r' }], pairs: [{ id: 'c1', piece: 'p1' }, { id: 'c2', piece: 'p1' }], passed: [] }))
    expect(await advanceVideoHunt(service as never, 'plan-1', NOW, { callModel: callModel as never })).toBe('done')
    const [system, user] = (callModel.mock.calls[0] as unknown as [string, string])
    expect(system).toMatch(/PAIR/)
    expect(user).toContain('[p1 carousel] Carousel story')
    // The pair keeps its file and is not "passed over"; a pick is never also a pair.
    expect(m.updateCandidate).toHaveBeenCalledWith(expect.anything(), 'a', expect.objectContaining({ status: 'chosen', reason: expect.stringMatching(/open the carousel/) }))
    expect(m.updateCandidate).not.toHaveBeenCalledWith(expect.anything(), 'a', expect.objectContaining({ source_storage_path: null }))
    const outcome = (m.updateHunt.mock.calls.at(-1) as unknown[])[2] as { outcome: { video_carousel_offers?: unknown[]; passed: Array<{ post_url: string }> } }
    expect(outcome.outcome.video_carousel_offers).toEqual([{ item_id: 'car-item', candidate_id: 'a', account: expect.any(String), post_url: 'https://www.instagram.com/reel/a/' }])
    expect(outcome.outcome.passed.map((p) => p.post_url)).not.toContain('https://www.instagram.com/reel/a/')
  })

  it('ENG-1373: a chosen reel\'s own clip is offered as a video carousel of its moments, naming its story; a short clip is not', async () => {
    vi.stubEnv('CHAT_REELS_ENABLED', 'true')
    vi.stubEnv('STYLED_VIDEO_ENABLED', 'true')
    try {
      m.candidates = [candidate('a', 'fit', { source_seconds: 50 }), candidate('b', 'fit', { source_seconds: 14 })]
      const callModel = answer(JSON.stringify({ picks: [{ id: 'c1', headline: 'Rain', bucket: 'daily_brief', reason: 'r' }, { id: 'c2', headline: 'Sun', bucket: 'daily_brief', reason: 'r' }], passed: [] }))
      expect(await advanceVideoHunt(service as never, 'plan-1', NOW, { callModel: callModel as never })).toBe('done')
      // Both are still made as reels: the offer is a choice, nothing is made until a person accepts.
      expect(m.insertReels).toHaveBeenCalledWith(expect.anything(), [expect.objectContaining({ candidateId: 'a' }), expect.objectContaining({ candidateId: 'b' })])
      const outcome = (m.updateHunt.mock.calls.at(-1) as unknown[])[2] as { outcome: { video_carousel_offers?: unknown[] } }
      expect(outcome.outcome.video_carousel_offers).toEqual([{ item_id: 'item-0', candidate_id: 'a', account: '@acct_a', post_url: 'https://www.instagram.com/reel/a/', slides: 7 }])
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('ENG-1373: with the one-video maker switched off, no reel is offered as a video carousel', async () => {
    m.candidates = [candidate('a', 'fit', { source_seconds: 50 })]
    await advanceVideoHunt(service as never, 'plan-1', NOW, { callModel: answer(JSON.stringify({ picks: [{ id: 'c1', headline: 'Rain', bucket: 'daily_brief', reason: 'r' }], passed: [] })) as never })
    const outcome = (m.updateHunt.mock.calls.at(-1) as unknown[])[2] as { outcome: { video_carousel_offers?: unknown[] } }
    expect(outcome.outcome.video_carousel_offers).toBeUndefined()
  })

  it('ENG-1198 review: our pairs never stand with ANOTHER slot\'s recorded choice', async () => {
    m.candidates = [candidate('a', 'fit'), candidate('b', 'fit')]
    // Another slot recorded 'a' as the pick; ours paired 'a' with the carousel.
    m.recordChoice.mockImplementation(async () => ['a'])
    const callModel = answer(JSON.stringify({ picks: [{ id: 'c2', headline: 'B', bucket: 'daily_brief', reason: 'r' }], pairs: [{ id: 'c1', piece: 'p1' }], passed: [] }))
    await advanceVideoHunt(service as never, 'plan-1', NOW, { callModel: callModel as never })
    const outcome = (m.updateHunt.mock.calls.at(-1) as unknown[])[2] as { outcome: { video_carousel_offers?: unknown[] } }
    expect(outcome.outcome.video_carousel_offers).toBeUndefined()
  })

  it('a re-run after a crash keeps the recorded choice: no second call, and no video written twice', async () => {
    m.hunt = { ...HUNT, stage: 'choosing', chosen_candidate_ids: ['a'] }
    m.claim.mockImplementation(async () => ({ ...m.hunt }))
    m.candidates = [candidate('a', 'fit')]
    m.existingItems = [{ id: 'item-old', material: { video: { candidate_id: 'a' } } }]
    const callModel = vi.fn()
    await advanceVideoHunt(service as never, 'plan-1', NOW, { callModel: callModel as never })
    expect(callModel).not.toHaveBeenCalled()
    expect(m.append).toHaveBeenCalledWith(expect.anything(), 'plan-1', [])
    expect((m.insertReels.mock.calls[0] as unknown[])[1]).toEqual([expect.objectContaining({ planItemId: 'item-old', candidateId: 'a' })])
  })

  it('past the deadline, a contender still out is left out (and cannot be undone by a late watch)', async () => {
    m.candidates = [candidate('a', 'fit'), candidate('b', 'watching')]
    const late = new Date('2026-10-09T05:13:00.000Z')
    await advanceVideoHunt(service as never, 'plan-1', late, { callModel: answer(JSON.stringify({ picks: [{ id: 'c1', headline: 'A', bucket: 'local_flavor', reason: 'fits' }], passed: [] })) as never })
    expect(m.updateCandidate).toHaveBeenCalledWith(expect.anything(), 'b', { status: 'failed', reason: OUT_OF_TIME_REASON }, ['queued', 'watching'])
    expect(m.recordChoice).toHaveBeenCalledWith(expect.anything(), 'plan-1', ['a'])
  })

  it('a choice call that fails chooses nothing (the one-story and not-a-repeat checks are never skipped)', async () => {
    m.candidates = [candidate('a', 'fit')]
    const callModel = vi.fn(async () => { throw new Error('timeout') })
    await advanceVideoHunt(service as never, 'plan-1', NOW, { callModel: callModel as never })
    expect(m.recordChoice).toHaveBeenCalledWith(expect.anything(), 'plan-1', [])
    expect(m.updateCandidate).toHaveBeenCalledWith(expect.anything(), 'a', expect.objectContaining({ status: 'not_chosen', reason: expect.stringMatching(/final check could not run/) }))
  })

  it('an id the model invented is dropped; a fit nobody named is "a stronger video was chosen"', async () => {
    m.candidates = [candidate('a', 'fit'), candidate('b', 'fit')]
    await advanceVideoHunt(service as never, 'plan-1', NOW, { callModel: answer(JSON.stringify({ picks: [{ id: 'c9', headline: 'X', bucket: 'local_flavor', reason: 'r' }, { id: 'c1', headline: 'A', bucket: 'local_flavor', reason: 'r' }], passed: [] })) as never })
    expect(m.recordChoice).toHaveBeenCalledWith(expect.anything(), 'plan-1', ['a'])
    expect(m.updateCandidate).toHaveBeenCalledWith(expect.anything(), 'b', expect.objectContaining({ status: 'not_chosen', reason: NOT_CHOSEN_REASON }))
  })

  it('a stopped day (cancelled or paused) gets no video, and says so', async () => {
    m.candidates = [candidate('a', 'fit')]
    m.append.mockResolvedValueOnce({ written: false, reason: 'plan_stopped' })
    await advanceVideoHunt(service as never, 'plan-1', NOW, { callModel: answer(JSON.stringify({ picks: [{ id: 'c1', headline: 'A', bucket: 'local_flavor', reason: 'r' }], passed: [] })) as never })
    expect(m.insertReels).not.toHaveBeenCalled()
    const done = m.updateHunt.mock.calls.find((call) => (call[2] as { stage?: string }).stage === 'done')![2] as { outcome: { chosen: number; note: string } }
    expect(done.outcome).toMatchObject({ chosen: 0, note: expect.stringMatching(/stopped/) })
    // What was picked is let go: its download is not kept for a video that will never be made.
    expect(m.updateCandidate).toHaveBeenCalledWith(expect.anything(), 'a', expect.objectContaining({ status: 'not_chosen', source_storage_path: null }))
  })

  it('review: a slot that took over a live lease gets the first choice back — never a second set of videos', async () => {
    m.candidates = [candidate('a', 'fit'), candidate('b', 'fit')]
    m.recordChoice.mockResolvedValueOnce(['a'])
    await advanceVideoHunt(service as never, 'plan-1', NOW, { callModel: answer(JSON.stringify({ picks: [{ id: 'c2', headline: 'B', bucket: 'local_flavor', reason: 'r' }], passed: [] })) as never })
    const drafts = (m.append.mock.calls[0] as unknown[])[2] as Array<{ material: { video: { candidate_id: string } } }>
    expect(drafts.map((d) => d.material.video.candidate_id)).toEqual(['a'])
  })

  it('review: a watch that turned "fit" just before the deadline write is read again and counted, not left stale', async () => {
    m.candidates = [candidate('a', 'watching')]
    m.relist = [[candidate('a', 'watching')], [candidate('a', 'fit')]]
    m.updateCandidate.mockResolvedValueOnce(false)
    const late = new Date('2026-10-09T05:13:00.000Z')
    await advanceVideoHunt(service as never, 'plan-1', late, { callModel: answer(JSON.stringify({ picks: [{ id: 'c1', headline: 'A', bucket: 'local_flavor', reason: 'r' }], passed: [] })) as never })
    expect(m.recordChoice).toHaveBeenCalledWith(expect.anything(), 'plan-1', ['a'])
  })
})

describe('startVideoHunt', () => {
  const video = (id: string) => ({ id, postUrl: `https://www.instagram.com/reel/${id}/`, account: '@a', platform: 'instagram' as const, caption: 'c', postedAt: null, views: 1, likes: 1, engagement: 1, durationSeconds: 30, alsoPostedBy: [] })
  const input = (count: number, guardrails: Record<string, unknown> = {}) => ({
    plan: { id: 'plan-1', date: '2026-10-09' },
    routine: { client_workspace_id: 'ws-1', owner_user_id: 'owner-1', slot_times: ['09:00'] },
    pack: {
      audience: { region: 'UAE', label: 'UAE residents' },
      guardrails: { beat: null, bannedBeats: [], redLines: ['no crypto'], thingsWeNeverDo: [], offLimits: [], regulated: false, ...guardrails },
      recentOutput: [],
    },
    contenders: Array.from({ length: count }, (_, i) => ({ video: video(`v${i}`) })),
    now: NOW,
  }) as never

  beforeEach(() => {
    m.insertHunt.mockImplementation(async (_s: unknown, h: { planId: string }) => ({ ...HUNT, plan_id: h.planId }))
    m.insertCandidates.mockImplementation(async (_s: unknown, _h: unknown, rows: unknown[]) => rows.map((_, i) => ({ id: `cand-${i}` })))
  })

  it('records up to six contenders, with the brand brief (no beat → the brand profile), and hands each off', async () => {
    expect(await startVideoHunt(service as never, input(8))).toEqual({ started: true, candidates: HUNT_CONTENDERS })
    const hunt = (m.insertHunt.mock.calls[0] as unknown[])[1] as { brief: { brandFit: { brandName: string; beat: string | null; profile: string; redLines: string[] } }; deadlineAt: Date }
    expect(hunt.brief.brandFit).toMatchObject({ brandName: 'Torchlight 10', beat: null, profile: 'Warm, practical stories for Dubai families.', redLines: ['no crypto'] })
    // From the real clock, not the morning's shared `now`.
    expect(Math.abs(hunt.deadlineAt.getTime() - (Date.now() + 15 * 60_000))).toBeLessThan(5_000)
    expect(m.dispatchVets).toHaveBeenCalledWith(['cand-0', 'cand-1', 'cand-2', 'cand-3', 'cand-4', 'cand-5'])
  })

  it('review: a hunt whose contenders cannot be written is removed, so it never reports "no video fit"', async () => {
    m.insertCandidates.mockRejectedValueOnce(new Error('db down'))
    await expect(startVideoHunt(service as never, input(3))).rejects.toThrow('db down')
    expect(m.deleteHunt).toHaveBeenCalledWith(expect.anything(), 'plan-1')
  })

  it('ENG-1172: the brand\'s topics go in the brief, and the never-repost list applies to the watch list', async () => {
    m.neverRepost = new Set(['instagram:@banned'])
    const withBanned = { ...(input(2) as unknown as Record<string, unknown>) }
    ;(withBanned.contenders as Array<{ video: { account: string } }>)[0].video.account = '@banned'
    expect(await startVideoHunt(service as never, withBanned as never)).toEqual({ started: true, candidates: 1 })
    const hunt = (m.insertHunt.mock.calls[0] as unknown[])[1] as { brief: { topics: string[] } }
    expect(hunt.brief.topics).toEqual(['Dubai life'])
  })

  it('ENG-1172: no watch-list video but topics to search: the hunt starts and goes straight to the top-up', async () => {
    m.insertCandidates.mockImplementationOnce(async () => [])
    const result = await startVideoHunt(service as never, { ...(input(0) as unknown as Record<string, unknown>), dispatchAdvance: m.dispatchAdvance } as never)
    expect(result).toEqual({ started: true, candidates: 0 })
    expect(m.dispatchAdvance).toHaveBeenCalledWith('plan-1')
    expect(m.deleteHunt).not.toHaveBeenCalled()
  })

  it('ENG-1172: no watch-list video and no topics: no hunt at all', async () => {
    m.topics = []
    expect(await startVideoHunt(service as never, input(0))).toEqual({ started: false, reason: 'no_contenders' })
    expect(m.insertHunt).not.toHaveBeenCalled()
  })

  it('a client out of usage pays for no watching', async () => {
    m.gate = { run: false, message: 'out' }
    expect(await startVideoHunt(service as never, input(3))).toEqual({ started: false, reason: 'out_of_usage' })
    expect(m.insertHunt).not.toHaveBeenCalled()
  })

  it('the $2.50 cap is checked before any spend, at a conservative estimate per contender', async () => {
    m.spend.mockResolvedValueOnce({ totalUsd: 2.25, fromLedgerUsd: 2.25, reportedUsd: 0, unknownCalls: 0 })
    expect(await startVideoHunt(service as never, input(6))).toEqual({ started: true, candidates: 2 })
    m.spend.mockResolvedValueOnce({ totalUsd: 2.45, fromLedgerUsd: 2.45, reportedUsd: 0, unknownCalls: 0 })
    expect(await startVideoHunt(service as never, input(6))).toEqual({ started: false, reason: 'over_budget' })
  })
})

describe('ENG-1503 — sweepSpareClipFiles', () => {
  it('deletes the kept downloads of spares whose day is over, and only theirs', async () => {
    const { FakeSupabase, fakeClient } = await import('./fake-supabase')
    const { sweepSpareClipFiles } = await import('../video-hunt')
    const db = new FakeSupabase({
      editorial_video_candidates: [
        { id: 'old', status: 'not_chosen', plan_date: '2026-10-07', source_storage_path: 'u/old.mp4', source_storage_provider: 'supabase', source_video_url: 'x' },
        { id: 'today', status: 'not_chosen', plan_date: '2026-10-09', source_storage_path: 'u/today.mp4', source_storage_provider: 'supabase', source_video_url: 'x' },
        { id: 'picked', status: 'chosen', plan_date: '2026-10-07', source_storage_path: 'u/picked.mp4', source_storage_provider: 'supabase', source_video_url: 'x' },
      ],
    })
    expect(await sweepSpareClipFiles(fakeClient(db), new Date('2026-10-09T08:00:00Z'))).toBe(1)
    expect(db.row('editorial_video_candidates', 'old')).toMatchObject({ source_storage_path: null })
    expect(db.row('editorial_video_candidates', 'today')).toMatchObject({ source_storage_path: 'u/today.mp4' })
    expect(db.row('editorial_video_candidates', 'picked')).toMatchObject({ source_storage_path: 'u/picked.mp4' })
  })
})

describe('ENG-1627 — the hunt\'s own AI calls carry its client and the morning run', () => {
  it('the choice is made inside a scope naming the workspace, the morning run and the owner', async () => {
    m.candidates = [candidate('a', 'fit')]
    m.hunt = { ...m.hunt, brief: { ...(m.hunt as { brief: Record<string, unknown> }).brief, runId: 'routine-run-1', ownerUserId: 'owner-1' } }
    let seen: ReturnType<typeof currentCostAttribution> = null
    const reply = answer(JSON.stringify({ picks: [{ id: 'c1', headline: 'A', bucket: 'local_flavor', reason: 'r' }], passed: [] }))
    const callModel = vi.fn(async (...a: unknown[]) => { seen = currentCostAttribution(); return (reply as (...x: unknown[]) => unknown)(...a) })
    await advanceVideoHunt(service as never, 'plan-1', NOW, { callModel: callModel as never })
    expect(callModel).toHaveBeenCalled()
    expect(seen).toMatchObject({ workspaceId: (m.hunt as { client_workspace_id: string }).client_workspace_id, runId: 'routine-run-1', publisherId: 'owner-1' })
  })
})

describe('ENG-1699 — a carousel kept for a same-story clip leaves room for it', () => {
  const carItem = (extra: Record<string, unknown> = {}) => ({
    id: 'car-item', plan_id: 'plan-1', kind: 'pick', headline: 'Carousel story', format: 'carousel', execution_status: 'pending',
    slide_count: 10, material: { footage: { status: 'none' } }, content_output_id: null, updated_at: '2026-10-09T04:00:00.000Z', ...extra,
  })

  it('the hunt lowers a planned 10-slide carousel to 9 and caps what the maker builds, keeping its other material', async () => {
    const { FakeSupabase, fakeClient } = await import('./fake-supabase')
    const db = new FakeSupabase({ daily_plan_items: [carItem()] })
    m.candidates = [candidate('a', 'fit'), candidate('b', 'fit')]
    const callModel = answer(JSON.stringify({ picks: [{ id: 'c2', headline: 'Rain', bucket: 'daily_brief', reason: 'r' }], pairs: [{ id: 'c1', piece: 'p1' }], passed: [] }))
    expect(await advanceVideoHunt(fakeClient(db), 'plan-1', NOW, { callModel: callModel as never })).toBe('done')
    const outcome = (m.updateHunt.mock.calls.at(-1) as unknown[])[2] as { outcome: { video_carousel_offers?: Array<{ item_id: string }> } }
    expect(outcome.outcome.video_carousel_offers?.map((o) => o.item_id)).toEqual(['car-item'])
    expect(db.row('daily_plan_items', 'car-item')).toMatchObject({ slide_count: 9, material: { footage: { status: 'none' }, max_slides: 9 } })
  })

  it('a carousel planned at 9 or fewer keeps its count and still gets the cap', async () => {
    const { FakeSupabase, fakeClient } = await import('./fake-supabase')
    const { leaveRoomForClip } = await import('../video-hunt')
    const db = new FakeSupabase({ daily_plan_items: [carItem({ slide_count: 6 })] })
    expect(await leaveRoomForClip(fakeClient(db), 'car-item')).toBe(true)
    expect(db.row('daily_plan_items', 'car-item')).toMatchObject({ slide_count: 6, material: { max_slides: 9 } })
  })

  it('a carousel already made, or being made, is left as it is', async () => {
    const { FakeSupabase, fakeClient } = await import('./fake-supabase')
    const { leaveRoomForClip } = await import('../video-hunt')
    for (const extra of [{ content_output_id: 'made-piece', execution_status: 'made' }, { execution_status: 'making' }]) {
      const db = new FakeSupabase({ daily_plan_items: [carItem(extra)] })
      expect(await leaveRoomForClip(fakeClient(db), 'car-item')).toBe(false)
      expect(db.row('daily_plan_items', 'car-item')).toMatchObject({ slide_count: 10, material: { footage: { status: 'none' } } })
      expect((db.row('daily_plan_items', 'car-item')?.material as Record<string, unknown>).max_slides).toBeUndefined()
    }
  })
})
