/**
 * ENG-1039 — a person approves the FINISHED video (the only way it posts), takes it back, or asks
 * for a change. Run against the editorial fake database, so the assertions are about rows.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

// ENG-1625 — a reel's video style, resolved from its stamped preset.
vi.mock('@/lib/clip-reel/video-kit-store', async () => {
  const { videoPreset } = await import('@/lib/clip-reel/video-kit-presets')
  return { resolveVideoKit: async (_s: unknown, _w: unknown, _f: unknown, ref: string) => ({ ref, kit: videoPreset(ref.slice('preset:'.length) as never), styleId: null, name: 'x' }) }
})

import { HELD_REASONS } from '../types'
import { VideoReviewRefusedError, approveFinishedVideo, requestVideoChange, videoChangeProblem, videoChangesProblem, withdrawVideoApproval } from '../video-review'
import { FakeSupabase, fakeClient } from './fake-supabase'

const WS = 'ws-1'
const USER = '22222222-2222-4222-8222-222222222222'
const NOW = new Date('2026-10-06T08:00:00.000Z')

let db: FakeSupabase

function seed(over: { item?: Record<string, unknown>; reel?: Record<string, unknown>; plan?: Record<string, unknown>; routineStatus?: string } = {}) {
  db = new FakeSupabase({
    daily_plans: [{ id: 'plan-1', client_workspace_id: WS, status: 'proposed', plan_date: '2026-10-06', timezone: 'UTC', routine_id: 'routine-1', ...over.plan }],
    editorial_routines: [{ id: 'routine-1', status: over.routineStatus ?? 'active' }],
    daily_plan_items: [{
      id: 'item-1', plan_id: 'plan-1', kind: 'pick', format: 'clip_reel', headline: 'Rider helps', execution_status: 'pending',
      held_reason: null, content_output_id: 'out-1', video_approved_at: null, video_approved_by: null, ...over.item,
    }],
    editorial_reels: [{
      id: 'reel-1', plan_item_id: 'item-1', status: 'ready', content_output_id: 'out-1', edit: null, version: 1,
      headline: 'Old headline.', source_seconds: 60, window_start: 10, window_end: 34, video_url: 'https://cdn/v1.mp4', ...over.reel,
    }],
    content_outputs: [{ id: 'out-1', client_workspace_id: WS, review_status: 'pending_review', video_url: 'https://cdn/v1.mp4' }],
    daily_plan_events: [],
  })
}

beforeEach(() => seed())

describe('approveFinishedVideo', () => {
  it('stamps the item and approves the piece as that person', async () => {
    await approveFinishedVideo(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER, now: NOW })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ video_approved_at: NOW.toISOString(), video_approved_by: USER })
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'approved', reviewed_by: USER })
    expect(db.rows('daily_plan_events').map((e) => e.event_type)).toEqual(['video_approved'])
  })

  it('releases a video already held at its slot for want of approval', async () => {
    seed({ item: { execution_status: 'held', held_reason: HELD_REASONS.videoNotWatched } })
    const out = await approveFinishedVideo(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER, now: NOW })
    expect(out.released).toBe(true)
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'queued', held_reason: null })
  })

  it.each([
    ['the video is still being made', { reel: { status: 'making' } }, 'not_ready'],
    ['a change is waiting', { reel: { edit: { kind: 'trim' } } }, 'change_waiting'],
    ['the reel names another piece', { reel: { content_output_id: 'out-9' } }, 'not_ready'],
    ['the story already posted', { item: { execution_status: 'published' } }, 'too_late'],
    ['the story is not a video', { item: { format: 'carousel' } }, 'not_a_video'],
    ['the plan is another newsroom’s', { plan: { client_workspace_id: 'ws-other' } }, 'not_found'],
    ['the day has passed (last Monday card)', { plan: { status: 'completed', plan_date: '2026-09-28' } }, 'too_late'],
    ['the piece carries a different video than the card plays', { reel: { video_url: 'https://cdn/v2.mp4' } }, 'not_ready'],
  ])('refuses when %s', async (_why, over, code) => {
    seed(over as never)
    await expect(approveFinishedVideo(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER, now: NOW }))
      .rejects.toMatchObject({ code })
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'pending_review' })
  })
})

describe('approveFinishedVideo — the review of ENG-1039', () => {
  it('a paused routine: the approval is stamped but the held video is NOT released (it would post late on resume)', async () => {
    seed({ item: { execution_status: 'held', held_reason: HELD_REASONS.videoNotWatched }, routineStatus: 'paused' })
    const out = await approveFinishedVideo(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER, now: NOW })
    expect(out.released).toBe(false)
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'held', video_approved_at: NOW.toISOString() })
  })

  it('approved while paused, then resumed: approving again finishes the release instead of doing nothing', async () => {
    seed({ item: { execution_status: 'held', held_reason: HELD_REASONS.videoNotWatched }, routineStatus: 'paused' })
    await approveFinishedVideo(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER, now: NOW })
    db.row('editorial_routines', 'routine-1')!.status = 'active'
    const out = await approveFinishedVideo(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER, now: NOW })
    expect(out.released).toBe(true)
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'queued' })
    expect(db.rows('daily_plan_events')).toHaveLength(1)
  })

  it('a double tap stamps once and records once', async () => {
    const svc = fakeClient(db)
    await approveFinishedVideo(svc, { workspaceId: WS, itemId: 'item-1', actorUserId: USER, now: NOW })
    await approveFinishedVideo(svc, { workspaceId: WS, itemId: 'item-1', actorUserId: 'someone-else', now: new Date(NOW.getTime() + 1000) })
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ reviewed_by: USER })
    expect(db.rows('daily_plan_events')).toHaveLength(1)
  })
})

describe('withdrawVideoApproval', () => {
  it('takes the approval back from the item and the piece', async () => {
    seed({ item: { video_approved_at: NOW.toISOString(), video_approved_by: USER } })
    db.row('content_outputs', 'out-1')!.review_status = 'approved'
    await withdrawVideoApproval(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ video_approved_at: null, video_approved_by: null })
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'pending_review' })
  })

  it('says so when there was nothing to take back', async () => {
    await expect(withdrawVideoApproval(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER }))
      .rejects.toBeInstanceOf(VideoReviewRefusedError)
  })
})

describe('requestVideoChange', () => {
  it('queues the change on the reel and takes back an earlier approval — the approved video is gone', async () => {
    seed({ item: { video_approved_at: NOW.toISOString(), video_approved_by: USER } })
    db.row('content_outputs', 'out-1')!.review_status = 'approved'
    const out = await requestVideoChange(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER, change: { kind: 'trim', start: 5, end: 25 }, now: NOW })
    expect(out).toEqual({ reelId: 'reel-1', approvalWithdrawn: true })
    expect(db.row('editorial_reels', 'reel-1')).toMatchObject({ status: 'queued', edit: { kind: 'trim', start: 5, end: 25, requested_by: USER } })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ video_approved_at: null })
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'pending_review' })
  })

  it('ENG-1625 — a line a video style plainly has no room for is refused before the approval is taken back', async () => {
    seed({ item: { video_approved_at: NOW.toISOString(), video_approved_by: USER }, reel: { kit_ref: 'preset:evolving_reel', headline: 'Ben Affleck says AI will never write a good film, and explains why in a long talk' } })
    await expect(requestVideoChange(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER, change: { kind: 'context', context: 'He spoke at a festival in Toronto.' }, now: NOW }))
      .rejects.toMatchObject({ code: 'bad_change', message: expect.stringMatching(/no room under its headline/) })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ video_approved_by: USER })
    // Where the style has room, it is queued.
    seed({ reel: { kit_ref: 'preset:a47_reel', headline: 'A rider stops to help a stranded driver' } })
    await requestVideoChange(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER, change: { kind: 'context', context: 'He pushed the car for ten minutes.' }, now: NOW })
    expect(db.row('editorial_reels', 'reel-1')).toMatchObject({ status: 'queued', edit: { kind: 'context', context: 'He pushed the car for ten minutes.' } })
  })

  it('ENG-569 — a swap from an uploaded file keeps the path and the handle the person named', async () => {
    await requestVideoChange(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER, change: { kind: 'swap', url: 'https://www.instagram.com/reel/zzz/', storagePath: 'agent-chat-video/ws-1/abc.mp4', account: 'gulfnews' }, now: NOW })
    expect(db.row('editorial_reels', 'reel-1')!.edit).toMatchObject({ kind: 'swap', storage_path: 'agent-chat-video/ws-1/abc.mp4', account: '@gulfnews' })
  })

  it('ENG-1148 — a FAILED video can be rescued with a different clip: queued, its old error cleared', async () => {
    seed({ item: { content_output_id: null, execution_status: 'held' }, reel: { status: 'failed', content_output_id: null, video_url: null, error: 'Our reader has used up its monthly budget.' } })
    await requestVideoChange(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER, change: { kind: 'swap', url: 'https://www.instagram.com/reel/zzz/', storagePath: 'agent-chat-video/ws-1/abc.mp4', account: 'gulfnews' }, now: NOW })
    expect(db.row('editorial_reels', 'reel-1')).toMatchObject({ status: 'queued', error: null, edit: { kind: 'swap', storage_path: 'agent-chat-video/ws-1/abc.mp4' } })
  })

  it('ENG-1148 — a failed video takes a swap only: no headline or trim change on a video that was never made', async () => {
    seed({ item: { content_output_id: null, execution_status: 'held' }, reel: { status: 'failed', content_output_id: null, video_url: null } })
    await expect(requestVideoChange(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER, change: { kind: 'headline', headline: 'New.' }, now: NOW }))
      .rejects.toMatchObject({ code: 'not_ready' })
    seed({ item: { content_output_id: null }, reel: { status: 'skipped', content_output_id: null, video_url: null } })
    await expect(requestVideoChange(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER, change: { kind: 'swap', url: 'https://www.instagram.com/reel/zzz/' }, now: NOW }))
      .rejects.toMatchObject({ code: 'not_ready' })
  })

  it('refuses a second change while one is being made', async () => {
    seed({ reel: { edit: { kind: 'headline' } } })
    await expect(requestVideoChange(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER, change: { kind: 'headline', headline: 'New.' }, now: NOW }))
      .rejects.toMatchObject({ code: 'change_waiting' })
  })
})

describe('videoChangeProblem', () => {
  const reel = { source_seconds: 60, headline: 'Old.', window_start: 10, window_end: 34 }
  it.each([
    [{ kind: 'trim' as const, start: 0, end: 5 }, /at least 8 seconds/],
    [{ kind: 'trim' as const, start: 0, end: 61 }, /inside the clip/],
    [{ kind: 'trim' as const, start: 0, end: 59 }, null],
    [{ kind: 'trim' as const, start: 10, end: 34 }, /already has/],
    [{ kind: 'headline' as const, headline: 'x'.repeat(91) }, /90 characters/],
    [{ kind: 'headline' as const, headline: '  ' }, /Write a headline/],
    [{ kind: 'swap' as const, url: 'https://www.youtube.com/watch?v=1' }, /Instagram or TikTok/],
    [{ kind: 'swap' as const, url: 'https://www.tiktok.com/@a/video/1' }, null],
    // ENG-569 review — an uploaded file is refused BEFORE any change when nobody can be credited.
    [{ kind: 'swap' as const, url: 'https://www.instagram.com/reel/zzz/', storagePath: 'agent-chat-video/ws/x.mp4' }, /whose video it is/],
    [{ kind: 'swap' as const, url: 'https://www.instagram.com/reel/zzz/', storagePath: 'agent-chat-video/ws/x.mp4', account: '@gulfnews' }, null],
    [{ kind: 'swap' as const, url: 'https://www.instagram.com/gulfnews/reel/zzz/', storagePath: 'agent-chat-video/ws/x.mp4' }, null],
  ])('%j', (change, expected) => {
    const problem = videoChangeProblem(change, reel)
    if (expected === null) expect(problem).toBeNull()
    else expect(problem).toMatch(expected)
  })
})

describe('ENG-1625 — the line under the headline', () => {
  const reel = { source_seconds: 60, headline: 'Old.', window_start: 10, window_end: 34, context_line: 'Kept line.' }
  it('a new line, or taking it off, is fine; too long, unchanged, nothing to take off, or no headline is refused', () => {
    expect(videoChangeProblem({ kind: 'context', context: 'A new line.' }, reel)).toBeNull()
    expect(videoChangeProblem({ kind: 'context', context: '  ' }, reel)).toBeNull()
    expect(videoChangeProblem({ kind: 'context', context: 'x'.repeat(81) }, reel)).toMatch(/80 characters/)
    expect(videoChangeProblem({ kind: 'context', context: ' Kept line. ' }, reel)).toMatch(/already has/)
    expect(videoChangeProblem({ kind: 'context', context: '' }, { ...reel, context_line: null })).toMatch(/no line to take off/)
    expect(videoChangeProblem({ kind: 'context', context: 'A line.' }, { ...reel, headline: null })).toMatch(/no headline on it/)
    // Review: refused before the approval goes or a render is paid for.
    expect(videoChangeProblem({ kind: 'context', context: 'A line.' }, { ...reel, headline_note: 'No headline: faces fill every spot.' })).toMatch(/no headline on it/)
    // A video style takes a line where its headline space has room (checked when it is drawn).
    expect(videoChangeProblem({ kind: 'context', context: 'A line.' }, { ...reel, kit_ref: 'preset:bold' })).toBeNull()
    expect(videoChangeProblem({ kind: 'context', context: '🔥🔥' }, reel)).toMatch(/emoji/)
    // Taking a line off is fine even where a new one could not go.
    expect(videoChangeProblem({ kind: 'context', context: '' }, { ...reel, kit_ref: 'preset:bold' })).toBeNull()
  })
})

describe('ENG-1175 — a style change', () => {
  const reel = { source_seconds: 40, headline: 'h', window_start: 0, window_end: 20, style_id: null, template: 'headline_top', source_video_url: 'https://cdn/src.mp4' }
  it('the style it already has is refused; another is fine; a reel with no kept clip cannot change', () => {
    expect(videoChangeProblem({ kind: 'style', ref: 'builtin:headline_top' }, reel as never)).toMatch(/already in that style/)
    expect(videoChangeProblem({ kind: 'style', ref: 'builtin:brand_frame' }, reel as never)).toBeNull()
    expect(videoChangeProblem({ kind: 'style', ref: '7c9e6679-7425-40de-944b-e07fc1f90ae7' }, { ...reel, style_id: '7c9e6679-7425-40de-944b-e07fc1f90ae7' } as never)).toMatch(/already/)
    expect(videoChangeProblem({ kind: 'style', ref: 'builtin:brand_frame' }, { ...reel, source_video_url: null } as never)).toMatch(/not kept/)
  })
})


describe('ENG-1503 — the reviewer picks one of the clips the day\'s hunt watched', () => {
  const candidate = (over: Record<string, unknown> = {}) => ({
    id: 'cand-2', plan_id: 'plan-1', client_workspace_id: WS, status: 'not_chosen', platform: 'instagram',
    post_url: 'https://www.instagram.com/p/DetZRFQEu67/', account: '@lovindubai', analysis: null, ...over,
  })
  const pick = (candidateId = 'cand-2') => requestVideoChange(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER, change: { kind: 'clip', candidateId }, now: NOW })
  const withCandidates = (...rows: Array<Record<string, unknown>>) => {
    seed({ reel: { candidate_id: 'cand-1' } })
    db.tables.editorial_video_candidates = rows
  }

  it('queues a swap to the clip\'s own link and credit, naming the candidate', async () => {
    withCandidates(candidate())
    await pick()
    expect(db.row('editorial_reels', 'reel-1')).toMatchObject({
      status: 'queued',
      edit: { kind: 'swap', url: 'https://www.instagram.com/p/DetZRFQEu67/', account: '@lovindubai', candidate_id: 'cand-2', requested_by: USER },
    })
  })

  it('a clean copy is credited to its ORIGINAL creator (ENG-1173)', async () => {
    withCandidates(candidate({ analysis: { credit: { post_url: 'https://www.tiktok.com/@maker/video/1', account: '@maker' } } }))
    await pick()
    expect(db.row('editorial_reels', 'reel-1')?.edit).toMatchObject({ url: 'https://www.tiktok.com/@maker/video/1', account: '@maker' })
  })

  it.each([
    ['another day\'s clip', { plan_id: 'plan-9' }],
    ['another newsroom\'s clip', { client_workspace_id: 'ws-other' }],
    ['a clip still being watched', { status: 'watching' }],
    ['an X post', { platform: 'x', post_url: 'https://x.com/a/status/1' }],
  ])('refuses %s, and changes nothing', async (_why, over) => {
    withCandidates(candidate(over))
    await expect(pick()).rejects.toMatchObject({ code: 'bad_change' })
    expect(db.row('editorial_reels', 'reel-1')).toMatchObject({ status: 'ready', edit: null })
  })

  it('a clip dropped for clutter is refused; one planned to be cropped needs its kept download', async () => {
    withCandidates(candidate({ analysis: { clean_plan: { kind: 'drop', reason: 'logo' } } }))
    await expect(pick()).rejects.toMatchObject({ code: 'bad_change' })
    withCandidates(candidate({ analysis: { clean_plan: { kind: 'crop', top: 0.1, bottom: 0, note: 'n' } }, source_storage_path: null }))
    await expect(pick()).rejects.toMatchObject({ code: 'bad_change', message: expect.stringContaining('Paste its link instead') })
    withCandidates(candidate({ analysis: { clean_plan: { kind: 'crop', top: 0.1, bottom: 0, note: 'n' } }, source_storage_path: 'u/vet-src-2.mp4' }))
    await pick()
    expect(db.row('editorial_reels', 'reel-1')).toMatchObject({ status: 'queued', edit: { candidate_id: 'cand-2' } })
  })

  it('refuses a clip that does not exist, and the clip the video already uses', async () => {
    withCandidates(candidate({ id: 'cand-1' }))
    await expect(pick('cand-missing')).rejects.toMatchObject({ code: 'bad_change' })
    await expect(pick('cand-1')).rejects.toMatchObject({ code: 'bad_change', message: 'The video already uses that clip.' })
  })
})

describe('ENG-1846 — several changes at once, made in one re-render (Amna)', () => {
  const change = (over: Record<string, unknown>) => ({ kind: 'changes' as const, ...over })

  it('queues ONE edit with the headline and the line together, and records which parts', async () => {
    seed({ item: { video_approved_at: NOW.toISOString(), video_approved_by: USER } })
    const out = await requestVideoChange(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER, change: change({ headline: '  Shoppers packed the souk.  ', context: 'Sellers charged a 3% markup.' }), now: NOW })
    expect(out).toEqual({ reelId: 'reel-1', approvalWithdrawn: true })
    expect(db.row('editorial_reels', 'reel-1')).toMatchObject({
      status: 'queued',
      edit: { kind: 'changes', headline: 'Shoppers packed the souk.', context: 'Sellers charged a 3% markup.', requested_by: USER },
    })
    expect(db.rows('daily_plan_events').find((e) => e.event_type === 'video_change_requested')?.payload).toMatchObject({ kind: 'changes', parts: ['headline', 'context'] })
  })

  it('carries all four parts, the trim rounded as a single trim is', async () => {
    seed({ reel: { template: 'headline_top', source_video_url: 'https://cdn/src.mp4' } })
    await requestVideoChange(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER, change: change({ headline: 'New.', context: 'A line.', trim: { start: 5.04, end: 25.06 }, style: 'builtin:brand_frame' }), now: NOW })
    expect(db.row('editorial_reels', 'reel-1')!.edit).toMatchObject({ kind: 'changes', headline: 'New.', context: 'A line.', trim: { start: 5, end: 25.1 }, style: 'builtin:brand_frame' })
  })

  it('a batch with one part in it is stored as that one change', async () => {
    await requestVideoChange(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER, change: change({ trim: { start: 5, end: 25 } }), now: NOW })
    expect(db.row('editorial_reels', 'reel-1')!.edit).toMatchObject({ kind: 'trim', start: 5, end: 25 })
  })

  it('one bad part refuses the whole batch before the approval is taken back; an empty batch is refused', async () => {
    seed({ item: { video_approved_at: NOW.toISOString(), video_approved_by: USER } })
    await expect(requestVideoChange(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER, change: change({ headline: 'Fine.', trim: { start: 0, end: 1 } }), now: NOW }))
      .rejects.toMatchObject({ code: 'bad_change' })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ video_approved_by: USER })
    expect(db.row('editorial_reels', 'reel-1')).toMatchObject({ status: 'ready', edit: null })
    await expect(requestVideoChange(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER, change: change({}), now: NOW }))
      .rejects.toMatchObject({ code: 'bad_change', message: 'Change something first.' })
  })

  it('the line is checked against the NEW headline when both change', () => {
    const reel = { source_seconds: 60, headline: 'Old.', headline_note: 'The headline did not fit.', window_start: 10, window_end: 34, context_line: null }
    // On its own, a line under a headline that is not on the video is refused…
    expect(videoChangeProblem({ kind: 'context', context: 'A line.' }, reel)).toMatch(/no headline on it/)
    // …but with a new headline written at the same time, it goes under that one.
    expect(videoChangesProblem({ kind: 'changes', headline: 'A new headline.', context: 'A line.' }, reel)).toBeNull()
  })

  it('the style-space check for the line uses the new headline too', async () => {
    seed({ reel: { kit_ref: 'preset:evolving_reel', headline: 'Short.' } })
    await expect(requestVideoChange(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER, change: change({ headline: 'Ben Affleck says AI will never write a good film, and explains why in a long talk', context: 'He spoke at a festival in Toronto.' }), now: NOW }))
      .rejects.toMatchObject({ code: 'bad_change', message: expect.stringMatching(/no room under its headline/) })
  })

  it('refuses a batch while another change is being made', async () => {
    seed({ reel: { edit: { kind: 'headline', headline: 'x' } } })
    await expect(requestVideoChange(fakeClient(db), { workspaceId: WS, itemId: 'item-1', actorUserId: USER, change: change({ headline: 'A.', context: 'B.' }), now: NOW }))
      .rejects.toMatchObject({ code: 'change_waiting' })
  })
})

describe('ENG-1858 — part of the video in another layout', () => {
  const reel = { source_seconds: 60, headline: 'h', window_start: 10, window_end: 34, kit_ref: '11111111-1111-4111-8111-111111111111', layout_parts: null }
  it('takes parts inside the video, at least a second each, in one of the layouts', () => {
    expect(videoChangeProblem({ kind: 'layout', parts: [{ from: 4, to: 9, layout: 'framed' }] }, reel)).toBeNull()
    expect(videoChangeProblem({ kind: 'layout', parts: [{ from: 4, to: 4.5, layout: 'framed' }] }, reel)).toMatch(/at least 1 second/)
    expect(videoChangeProblem({ kind: 'layout', parts: [{ from: 20, to: 30, layout: 'boxed' }] }, reel)).toMatch(/24 seconds long/)
    expect(videoChangeProblem({ kind: 'layout', parts: [{ from: 9, to: 4, layout: 'full' }] }, reel)).toMatch(/end after it starts/)
  })
  it('refuses a video not in a template, and the layouts it already has', () => {
    expect(videoChangeProblem({ kind: 'layout', parts: [{ from: 4, to: 9, layout: 'framed' }] }, { ...reel, kit_ref: null })).toMatch(/not in a reel template/)
    expect(videoChangeProblem({ kind: 'layout', parts: [{ from: 4, to: 9, layout: 'framed' }] }, { ...reel, layout_parts: [{ from: 4, to: 9, layout: 'framed' }] })).toMatch(/already has those/)
    expect(videoChangeProblem({ kind: 'layout', parts: [] }, reel)).toMatch(/follows its template throughout/)
    expect(videoChangeProblem({ kind: 'layout', parts: [] }, { ...reel, layout_parts: [{ from: 4, to: 9, layout: 'framed' }] })).toBeNull()
  })
  it('with a style change too, the parts are checked against the new style, not the old look', () => {
    expect(videoChangesProblem({ kind: 'changes', style: '22222222-2222-4222-8222-222222222222', layout: [{ from: 4, to: 9, layout: 'framed' }] }, { ...reel, kit_ref: null })).toBeNull()
  })
  it('with a new trim, the parts are checked against the new length', () => {
    expect(videoChangesProblem({ kind: 'changes', trim: { start: 10, end: 50 }, layout: [{ from: 30, to: 38, layout: 'headline_card' }] }, reel)).toBeNull()
    expect(videoChangesProblem({ kind: 'changes', headline: 'New one.', layout: [{ from: 30, to: 38, layout: 'headline_card' }] }, reel)).toMatch(/24 seconds long/)
  })
})
