/**
 * ENG-1032 — the morning's reposted videos: chosen after the carousels, under the same gates, failing
 * closed, every call's cost in the ledger.
 */
import { describe, expect, it, vi } from 'vitest'

import type { OpenRouterCompletion } from '@/lib/ai/openrouter'

import type { MorningPack } from '../morning-pack'
import {
  VIDEO_DAILY_MAX,
  addMinutes,
  chooseMorningVideos,
  videoPickSystemPrompt,
  videoPlanDrafts,
  videoSlotTimes,
} from '../morning-videos'
import { planItemDraftSchema } from '../types'
import type { MorningVideoCandidate } from '../video-candidates'

function video(id: string, over: Partial<MorningVideoCandidate> = {}): MorningVideoCandidate {
  return {
    id,
    postUrl: `https://www.instagram.com/reel/${id}/`,
    account: '@lovindubai',
    platform: 'instagram',
    caption: `A rider helps a stranded driver on Sheikh Zayed Road ${id}`,
    postedAt: '2026-10-06T05:00:00.000Z',
    views: 120_000,
    likes: 9_000,
    engagement: 9_400,
    durationSeconds: 42,
    alsoPostedBy: ['@gulfmoments'],
    ...over,
  }
}

const PACK: Pick<MorningPack, 'audience' | 'guardrails' | 'videoCandidates' | 'recentOutput'> = {
  audience: { region: 'UAE', label: 'UAE residents', source: 'lens' },
  guardrails: { beat: 'UAE life', bannedBeats: ['celebrity gossip'], redLines: [], thingsWeNeverDo: [], offLimits: ['No politics'], regulated: false },
  videoCandidates: [video('v1'), video('v2'), video('v3'), video('v4')],
  recentOutput: ['Fuel prices change on Monday'],
}

function completion(content: string, finishReason = 'stop'): OpenRouterCompletion {
  return { content, finishReason, model: 'm', usage: null, costUsd: 0.0012, requestId: 'gen-pick' } as OpenRouterCompletion
}

function deps(callModel: ReturnType<typeof vi.fn>) {
  const inserts: unknown[] = []
  const service = { from: () => ({ insert: async (row: unknown) => { inserts.push(row); return { error: null } } }) }
  return { inserts, deps: { service: service as never, workspaceId: 'ws-1', actorUserId: 'owner-1', callModel: callModel as never } }
}

describe('chooseMorningVideos', () => {
  it('keeps only ids it offered, once each, up to the day\'s three', async () => {
    const call = vi.fn(async () => completion(JSON.stringify({
      picks: [
        { id: 'v2', headline: 'Rider helps driver', bucket: 'local_flavor', reason: 'Kindness on the road everyone shares.' },
        { id: 'v9', headline: 'Invented', bucket: 'local_flavor', reason: 'x' },
        { id: 'v2', headline: 'Again', bucket: 'local_flavor', reason: 'x' },
        { id: 'v1', headline: 'One', bucket: 'nonsense', reason: 'y' },
        { id: 'v3', headline: 'Three', bucket: 'daily_brief', reason: 'z' },
        { id: 'v4', headline: 'Four', bucket: 'daily_brief', reason: 'w' },
      ],
      passed: [{ id: 'v4', reason: 'already covered' }],
    })))
    const { deps: d, inserts } = deps(call)
    const out = await chooseMorningVideos(PACK, ['Fuel prices change on Monday'], d)
    expect(out.checked).toBe(true)
    expect(out.chosen.map((c) => c.video.id)).toEqual(['v2', 'v1', 'v3'])
    expect(out.chosen).toHaveLength(VIDEO_DAILY_MAX)
    // An unknown bucket is not a reason to drop a safe pick.
    expect(out.chosen[1].bucket).toBe('local_flavor')
    expect(out.passed.map((p) => p.video.id)).toEqual(['v4'])
    // The call's cost is in the ledger under its own operation.
    expect(inserts).toHaveLength(1)
    expect(inserts[0]).toMatchObject({ provider: 'openrouter', operation: 'reel_pick', client_workspace_id: 'ws-1', external_id: 'gen-pick' })
  })

  it.each([
    ['the call throws', () => { throw new Error('timeout') }],
    ['the answer was cut short', async () => completion('{"picks": [{"id": "v1"', 'length')],
    ['the answer is not JSON', async () => completion('sorry')],
  ])('fails CLOSED when %s: no video today', async (_why, impl) => {
    const { deps: d } = deps(vi.fn(impl))
    const out = await chooseMorningVideos(PACK, [], d)
    expect(out).toMatchObject({ chosen: [], checked: false })
  })

  it('makes no call when there is nothing to choose from', async () => {
    const call = vi.fn()
    const { deps: d } = deps(call)
    expect(await chooseMorningVideos({ ...PACK, videoCandidates: [] }, [], d)).toEqual({ chosen: [], passed: [], checked: true })
    expect(call).not.toHaveBeenCalled()
  })

  it('reads the region\'s G4 gate, the off-limits list and the banned beats, word for word', () => {
    const system = videoPickSystemPrompt(PACK, 3)
    expect(system).toContain('never as the video')
    expect(system).toContain('Plainly off limits: No politics')
    expect(system).toContain('Never covered: celebrity gossip')
    expect(system).toContain('the beat is: UAE life')
    // ENG-1171 — a shortlist for watching, never a brand-fit verdict from the caption.
    expect(system).toContain('do NOT judge brand fit from the caption')
    expect(system).toContain('when unsure, KEEP it')
  })
})

describe('slots and drafts', () => {
  it('posts each video 45 minutes after the matching slot, the extras after the last', () => {
    expect(videoSlotTimes(['17:00', '13:00'], 3)).toEqual(['13:45', '17:45', '18:30'])
    expect(videoSlotTimes([], 2)).toEqual([null, null])
    expect(addMinutes('23:10', 45)).toBe('23:55')
    expect(addMinutes('23:30', 45)).toBe('23:59')
  })

  it('writes a clip_reel with no news source and no on-screen credit, that the plan schema accepts', () => {
    const [draft] = videoPlanDrafts([{ video: video('v1'), headline: 'Rider helps driver', bucket: 'local_flavor', reason: 'Kindness.' }], ['13:00'])
    expect(planItemDraftSchema.safeParse(draft).success).toBe(true)
    expect(draft).toMatchObject({ format: 'clip_reel', sources: [], slot_time: '13:45' })
    expect(draft.material).toMatchObject({
      video: { post_url: 'https://www.instagram.com/reel/v1/', account: '@lovindubai', platform: 'instagram' },
      footage: { status: 'candidate', credit_line: null },
    })
  })
})
