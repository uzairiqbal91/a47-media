import { describe, expect, it, vi } from 'vitest'

import type { SupabaseClient } from '@supabase/supabase-js'

import { FAILURE_REASONS, HELD_REASONS, PUBLISH_REVIEW_HOLDS } from '@/lib/editorial/types'
import type { PublishHeadlessInput, PublishHeadlessResult } from '@/lib/social/publish-headless'

import { actionForRefusal, runPublishDispatch } from '../publish-dispatch'
import {
  CLIENT,
  NOW,
  OWNER,
  WS,
  buildContext,
  buildDb,
  eventsOfType,
  itemRow,
  notifications,
  planRow,
  routineRow,
} from './world'

const confirmed = (overrides: Record<string, unknown> = {}) =>
  planRow({
    status: 'executing',
    confirmation_kind: 'silence',
    confirmed_at: '2026-09-06T07:00:00.000Z',
    ...overrides,
  })

const made = (overrides: Record<string, unknown> = {}) =>
  itemRow({
    execution_status: 'made',
    decision: 'keep',
    auto_approved: true,
    content_output_id: 'out-1',
    format_delivered: 'carousel',
    made_at: '2026-09-06T09:30:00.000Z',
    ...overrides,
  } as never)

const ok: PublishHeadlessResult = {
  ok: true,
  status: 'uploading',
  postRowId: 'post-row-1',
  externalId: 'sp_abc123',
  sourcesOmitted: false,
}

const refusal = (
  code: Parameters<typeof actionForRefusal>[0],
  reason: string,
  submitted?: 'unknown',
): PublishHeadlessResult => ({
  ok: false,
  refusal: { code, reason, gate: 'connection' },
  ...(submitted ? { submitted } : {}),
})

describe('publish dispatch at the slot time (ENG-534)', () => {
  it('hands a due piece to the publisher with the recorded decision as its authority', async () => {
    const db = buildDb({ plans: [confirmed()], items: [made()] })
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => ok)

    const summary = await runPublishDispatch(await buildContext(db), { publish })

    expect(summary).toMatchObject({ due: 1, dispatched: 1 })
    const input = publish.mock.calls[0][1]
    expect(input).toMatchObject({
      contentOutputId: 'out-1',
      workspaceId: WS,
      platform: 'instagram',
      // Nobody answered, so the routine's owner carries the decision. `publisherUserId` is ALWAYS
      // the owner: a client who confirms someone else's plan must not become the publisher of record.
      actorUserId: OWNER,
      publisherUserId: OWNER,
      placement: 'timeline',
    })
    expect(input.reason).toMatchObject({
      kind: 'daily_routine',
      planId: 'plan-1',
      planItemId: 'item-1',
      decisionKind: 'silence',
    })

    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      execution_status: 'publishing',
      post_id: 'post-row-1',
      publish_scheduled_at: NOW.toISOString(),
    })
    expect(eventsOfType(db, 'publish_dispatched')).toHaveLength(1)
  })

  it('names the client who answered as the authority, and posts a reel to reels', async () => {
    const db = buildDb({
      plans: [confirmed({ confirmation_kind: 'human', confirmed_by: CLIENT })],
      items: [made({ decided_by: CLIENT, format: 'clip_reel', format_delivered: 'clip_reel' })],
    })
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => ok)

    await runPublishDispatch(await buildContext(db), { publish })

    const input = publish.mock.calls[0][1]
    expect(input).toMatchObject({ actorUserId: CLIENT, publisherUserId: OWNER, placement: 'reels' })
    expect(input.reason).toMatchObject({ decisionKind: 'human' })
  })

  it('does not touch a piece whose slot has not come', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [made({ slot_at: '2026-09-06T17:00:00.000Z' })],
    })
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => ok)

    const summary = await runPublishDispatch(await buildContext(db), { publish })

    expect(summary.due).toBe(0)
    expect(publish).not.toHaveBeenCalled()
  })

  it('never publishes for a paused routine, however ready the piece is', async () => {
    // The pause is a row in OUR database and Post for Me never sees it. Sweeping our own slot times
    // — rather than sending `scheduled_at` — is the only thing that makes a pause stop publishing.
    const db = buildDb({
      routines: [routineRow({ status: 'paused' })],
      plans: [confirmed()],
      items: [made()],
    })
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => ok)

    const summary = await runPublishDispatch(await buildContext(db), { publish })

    expect(summary.due).toBe(0)
    expect(publish).not.toHaveBeenCalled()
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'made' })
  })

  it('HOLDS a piece when publishing is switched off, and never calls the publisher', async () => {
    const db = buildDb({
      routines: [routineRow({ publish_enabled: false })],
      plans: [confirmed()],
      items: [made()],
    })
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => ok)

    const summary = await runPublishDispatch(await buildContext(db), { publish })

    expect(summary).toMatchObject({ held: 1, dispatched: 0 })
    expect(publish).not.toHaveBeenCalled()
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      execution_status: 'held',
      held_reason: HELD_REASONS.publishingDisabled,
    })
  })

  it('HOLDS a piece with no connected Instagram, in the publisher’s own words', async () => {
    const db = buildDb({ plans: [confirmed()], items: [made()] })
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) =>
      refusal('no_connection', 'Instagram is not connected for this client. Connect it in the client’s Connectors tab.'),
    )

    const summary = await runPublishDispatch(await buildContext(db), { publish })

    expect(summary).toMatchObject({ held: 1 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      execution_status: 'held',
      held_reason: HELD_REASONS.noConnection,
    })
    const told = notifications(db).find((row) => row.type === 'morning_card_held')
    expect(String(told?.message)).toContain('Instagram account is not connected')
  })

  it('ENG-1005 — HOLDS a painted-words mismatch under its own reason, and says so, not "we used your template"', async () => {
    // The audit case (A47 social posts, 1 Oct): the real problem was painted words that did not
    // match the copy; the card and the bell both said a slide had been drawn with the template.
    const db = buildDb({ plans: [confirmed()], items: [made()] })
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) =>
      refusal(HELD_REASONS.paintedWordsMismatch, 'The words painted on one slide do not match its copy — have a look before it publishes.'),
    )

    const summary = await runPublishDispatch(await buildContext(db), { publish })

    expect(summary).toMatchObject({ held: 1, failed: 0 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      execution_status: 'held',
      held_reason: 'painted_words_mismatch',
    })
    const told = String(notifications(db).find((row) => row.type === 'morning_card_held')?.message)
    expect(told).toContain('do not match its copy')
    expect(told).not.toContain('template')
  })

  it('HOLDS a regulated client’s piece for its independent approver', async () => {
    const db = buildDb({ plans: [confirmed()], items: [made()] })
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) =>
      refusal('compliance_blocked', 'This content requires an independent approval before publishing.'),
    )

    await runPublishDispatch(await buildContext(db), { publish })

    // Held, not failed: nothing is broken, it is waiting for a person. The compliance gate is
    // untouched by this unit and is the reason this piece stopped.
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      execution_status: 'held',
      held_reason: HELD_REASONS.complianceApprovalRequired,
    })
  })

  it('LEAVES a piece publishing when the provider response was lost', async () => {
    const db = buildDb({ plans: [confirmed()], items: [made()] })
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) =>
      refusal('provider_error', 'the post was submitted but the provider response was lost', 'unknown'),
    )

    const summary = await runPublishDispatch(await buildContext(db), { publish })

    // INDETERMINATE is not failed. Nothing here retries, refunds or marks it — that is what put two
    // posts on a client's account the last time this shape was got wrong.
    expect(summary).toMatchObject({ observing: 1, failed: 0, held: 0 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'publishing' })
    expect(publish).toHaveBeenCalledTimes(1)
  })

  it('LEAVES a piece publishing when the publisher THREW', async () => {
    const db = buildDb({ plans: [confirmed()], items: [made()] })
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => {
      throw new Error('socket hang up')
    })

    const summary = await runPublishDispatch(await buildContext(db), { publish })

    // We do not know whether `createPost` was reached. The observer decides.
    expect(summary.observing).toBe(1)
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'publishing' })
  })

  it('FAILS a piece a gate refused, with the gate’s own sentence', async () => {
    const db = buildDb({ plans: [confirmed()], items: [made()] })
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) =>
      refusal('approval_gate', 'This content requires approval before publishing.'),
    )

    const summary = await runPublishDispatch(await buildContext(db), { publish })

    expect(summary.failed).toBe(1)
    const failure = String(db.row('daily_plan_items', 'item-1')?.failure_reason)
    expect(failure).toContain(FAILURE_REASONS.publishRefused)
    expect(failure).toContain('requires approval')
    expect(eventsOfType(db, 'publish_failed')).toHaveLength(1)
  })

  it('maps every refusal code, and the three that must not become a failure', () => {
    // Mutation that kills this: adding a `default:` to `actionForRefusal`. A new code would then
    // fall into "failed" — telling a client their piece is dead when it may only be waiting.
    expect(actionForRefusal('already_in_flight')).toEqual({ kind: 'observe' })
    // ENG-987 — a figure its sources do not hold waits for a person under its own reason.
    expect(actionForRefusal('invented_numbers')).toEqual({ kind: 'held', reason: HELD_REASONS.inventedNumbers })
    expect(actionForRefusal('provider_error', 'unknown')).toEqual({ kind: 'observe' })
    expect(actionForRefusal('connection_ambiguous')).toMatchObject({
      kind: 'held',
      reason: HELD_REASONS.connectionAmbiguous,
    })
    expect(actionForRefusal('provider_error')).toMatchObject({ kind: 'failed' })
    expect(actionForRefusal('qa_gate')).toMatchObject({ kind: 'failed', code: FAILURE_REASONS.carouselQa })
    expect(actionForRefusal('not_postable')).toMatchObject({ kind: 'failed', code: FAILURE_REASONS.publishRefused })
    // ENG-615 / ENG-1005 — every slide-review hold is HELD for a person, never failed, under ITS
    // OWN reason: the publisher's code is the held reason, never one shared stand-in.
    for (const hold of PUBLISH_REVIEW_HOLDS) {
      expect(actionForRefusal(hold)).toEqual({ kind: 'held', reason: hold })
    }
    // ENG-859 — pictures still being made is WAITING, never a dead piece.
    expect(actionForRefusal('pictures_pending')).toMatchObject({
      kind: 'held',
      reason: HELD_REASONS.picturesPending,
    })
    // ENG-2344 — a blank in the caption waits for a person to finish it.
    expect(actionForRefusal('caption_has_blank')).toEqual({ kind: 'held', reason: HELD_REASONS.captionHasBlank })
    // ENG-893 — the client's own copy with a flagged claim waits for a person; it is not dead.
    expect(actionForRefusal('claims_review')).toMatchObject({
      kind: 'held',
      reason: HELD_REASONS.ownCopyClaimsNeedReview,
    })
  })

  it('records one publish run row per routine and closes it', async () => {
    const db = buildDb({ plans: [confirmed()], items: [made()] })
    const ctx = await buildContext(db)

    await runPublishDispatch(ctx, {
      publish: vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => ok),
    })
    await ctx.ledger.closeAll()

    const runs = db.rows('editorial_routine_runs')
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({ kind: 'publish', status: 'succeeded' })
    expect(runs[0].summary).toMatchObject({ dispatched: 1 })
  })
})

/**
 * ENG-1234 (Andre, 11 Oct) — an approved video carousel replaces its plain carousel at the slot: one
 * post, never both. Not approved by the slot (or stale): the plain carousel posts on time.
 */
describe('ENG-1234 — the approved video carousel replaces its carousel at the slot', () => {
  it('posts the video carousel instead, and records it as the piece posted', async () => {
    const db = buildDb({ plans: [confirmed()], items: [made()] })
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => ok)
    const videoCarouselFor = vi.fn(async () => 'vc-1')
    const summary = await runPublishDispatch(await buildContext(db), { publish, videoCarouselFor })
    expect(summary).toMatchObject({ dispatched: 1 })
    expect(videoCarouselFor).toHaveBeenCalledWith(expect.anything(), WS, 'out-1')
    expect(publish).toHaveBeenCalledTimes(1)
    expect(publish.mock.calls[0][1]).toMatchObject({ contentOutputId: 'vc-1', placement: 'timeline' })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'publishing', content_output_id: 'out-1', material: expect.objectContaining({ posted_piece: 'vc-1' }) })
  })

  it('none approved by the slot: the plain carousel posts on time', async () => {
    const db = buildDb({ plans: [confirmed()], items: [made()] })
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => ok)
    await runPublishDispatch(await buildContext(db), { publish, videoCarouselFor: vi.fn(async () => null) })
    expect(publish.mock.calls[0][1]).toMatchObject({ contentOutputId: 'out-1' })
    expect((db.row('daily_plan_items', 'item-1') as { material?: Record<string, unknown> }).material?.posted_piece).toBeUndefined()
  })

  it('the video carousel refused before anything was sent: the plain carousel posts instead, once', async () => {
    const db = buildDb({ plans: [confirmed()], items: [made()] })
    const publish = vi.fn(async (_service: SupabaseClient, input: PublishHeadlessInput) =>
      input.contentOutputId === 'vc-1' ? refusal('not_postable', 'The carousel behind this video carousel is no longer approved.') : ok)
    await runPublishDispatch(await buildContext(db), { publish, videoCarouselFor: vi.fn(async () => 'vc-1') })
    expect(publish.mock.calls.map((call) => call[1].contentOutputId)).toEqual(['vc-1', 'out-1'])
    const item = db.row('daily_plan_items', 'item-1') as { execution_status: string; material?: Record<string, unknown> }
    expect(item.execution_status).toBe('publishing')
    expect(item.material?.posted_piece).toBeUndefined()
  })

  it('a reel story is never replaced by a carousel\'s video carousel', async () => {
    const db = buildDb({ plans: [confirmed()], items: [made({ format: 'clip_reel', format_delivered: 'clip_reel' })] })
    const videoCarouselFor = vi.fn(async () => 'vc-1')
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => ok)
    await runPublishDispatch(await buildContext(db), { publish, videoCarouselFor })
    expect(videoCarouselFor).not.toHaveBeenCalled()
    expect(publish.mock.calls[0][1]).toMatchObject({ contentOutputId: 'out-1' })
  })

  it('review of #1597 — a provider error on the video carousel (it may exist) never falls back to the carousel', async () => {
    const db = buildDb({ plans: [confirmed()], items: [made()] })
    const publish = vi.fn(async (_service: SupabaseClient, input: PublishHeadlessInput) =>
      input.contentOutputId === 'vc-1' ? refusal('provider_error', 'Post for Me answered 504') : ok)
    await runPublishDispatch(await buildContext(db), { publish, videoCarouselFor: vi.fn(async () => 'vc-1') })
    expect(publish.mock.calls.map((call) => call[1].contentOutputId)).toEqual(['vc-1'])
  })

  it('review of #1597 — the video carousel already going out (posted by hand): no carousel too; the item keeps it as the piece posted', async () => {
    const db = buildDb({ plans: [confirmed()], items: [made()] })
    const publish = vi.fn(async (_service: SupabaseClient, input: PublishHeadlessInput) =>
      input.contentOutputId === 'vc-1' ? refusal('already_in_flight', 'already posting') : ok)
    const outcome = await runPublishDispatch(await buildContext(db), { publish, videoCarouselFor: vi.fn(async () => 'vc-1') })
    expect(publish.mock.calls.map((call) => call[1].contentOutputId)).toEqual(['vc-1'])
    expect(outcome).toMatchObject({ observing: 1 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'publishing', material: expect.objectContaining({ posted_piece: 'vc-1' }) })
  })

  it('review of #1597 — a stale record from an earlier claim is cleared when no video carousel replaces it now', async () => {
    const db = buildDb({ plans: [confirmed()], items: [made({ material: { posted_piece: 'vc-old', slideshow: { accepted_by: 'u' } } })] })
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => ok)
    await runPublishDispatch(await buildContext(db), { publish, videoCarouselFor: vi.fn(async () => null) })
    expect(publish.mock.calls[0][1]).toMatchObject({ contentOutputId: 'out-1' })
    const material = (db.row('daily_plan_items', 'item-1') as { material: Record<string, unknown> }).material
    expect(material.posted_piece).toBeUndefined()
    expect(material.slideshow).toEqual({ accepted_by: 'u' })
  })
})

/**
 * ENG-1373 (Andre, 18 Oct) — a reel story whose clip a person chose to make a video carousel of: the
 * approved video carousel takes the reel's slot (one post, never both); with none chosen the reel
 * posts as before.
 */
describe('ENG-1373 — the approved video carousel of a reel\'s clip replaces the reel at its slot', () => {
  const reelStory = (overrides: Record<string, unknown> = {}) => made({ format: 'clip_reel', format_delivered: 'clip_reel', ...overrides })

  it('posts the video carousel instead of the reel, to the timeline, and records it as the piece posted', async () => {
    const db = buildDb({ plans: [confirmed()], items: [reelStory()] })
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => ok)
    const reelCarouselFor = vi.fn(async () => ({ replacement: 'vc-r', ownApproved: true }))
    const summary = await runPublishDispatch(await buildContext(db), { publish, reelCarouselFor })
    expect(summary).toMatchObject({ dispatched: 1 })
    expect(publish).toHaveBeenCalledTimes(1)
    expect(publish.mock.calls[0][1]).toMatchObject({ contentOutputId: 'vc-r', placement: 'timeline' })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'publishing', content_output_id: 'out-1', material: expect.objectContaining({ posted_piece: 'vc-r' }) })
    expect(eventsOfType(db, 'publish_dispatched')[0].payload).toMatchObject({ posted_piece: 'vc-r', placement: 'timeline' })
  })

  it('no video carousel chosen: the reel posts to reels exactly as before (and nothing is read for it)', async () => {
    const db = buildDb({ plans: [confirmed()], items: [reelStory()] })
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => ok)
    await runPublishDispatch(await buildContext(db), { publish })
    expect(publish).toHaveBeenCalledTimes(1)
    expect(publish.mock.calls[0][1]).toMatchObject({ contentOutputId: 'out-1', placement: 'reels' })
  })

  it('chosen but not approved by the slot, and the reel never approved: held for a person, nothing sent', async () => {
    const db = buildDb({ plans: [confirmed()], items: [reelStory()] })
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => ok)
    const summary = await runPublishDispatch(await buildContext(db), { publish, reelCarouselFor: vi.fn(async () => ({ replacement: null, ownApproved: false })) })
    expect(publish).not.toHaveBeenCalled()
    expect(summary).toMatchObject({ held: 1 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'held', held_reason: HELD_REASONS.videoNotWatched })
  })

  it('the reel rejected and its video carousel approved: the video carousel still posts (they are alternatives)', async () => {
    const db = buildDb({ plans: [confirmed()], items: [reelStory()], contentOutputs: [{ id: 'out-1', review_status: 'rejected' }] })
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => ok)
    const summary = await runPublishDispatch(await buildContext(db), { publish, reelCarouselFor: vi.fn(async () => ({ replacement: 'vc-r', ownApproved: true })) })
    expect(summary).toMatchObject({ dispatched: 1, dropped: 0 })
    expect(publish.mock.calls.map((call) => call[1].contentOutputId)).toEqual(['vc-r'])
  })

  it('the reel rejected and no video carousel approved: dropped as rejected, as before', async () => {
    const db = buildDb({ plans: [confirmed()], items: [reelStory()], contentOutputs: [{ id: 'out-1', review_status: 'rejected' }] })
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => ok)
    const summary = await runPublishDispatch(await buildContext(db), { publish, reelCarouselFor: vi.fn(async () => ({ replacement: null, ownApproved: false })) })
    expect(publish).not.toHaveBeenCalled()
    expect(summary).toMatchObject({ dropped: 1 })
  })

  it('the video carousel refused before anything was sent, and the reel never approved: its refusal stands, the reel is not sent', async () => {
    const db = buildDb({ plans: [confirmed()], items: [reelStory()] })
    const publish = vi.fn(async (_service: SupabaseClient, input: PublishHeadlessInput) =>
      input.contentOutputId === 'vc-r' ? refusal('sources_required', 'No source could be verified.') : ok)
    const summary = await runPublishDispatch(await buildContext(db), { publish, reelCarouselFor: vi.fn(async () => ({ replacement: 'vc-r', ownApproved: false })) })
    expect(publish.mock.calls.map((call) => call[1].contentOutputId)).toEqual(['vc-r'])
    expect(summary).toMatchObject({ failed: 1 })
  })

  it('the video carousel refused before anything was sent: the reel posts instead, to reels, once', async () => {
    const db = buildDb({ plans: [confirmed()], items: [reelStory()] })
    const publish = vi.fn(async (_service: SupabaseClient, input: PublishHeadlessInput) =>
      input.contentOutputId === 'vc-r' ? refusal('not_postable', 'A page of this video carousel is not made.') : ok)
    await runPublishDispatch(await buildContext(db), { publish, reelCarouselFor: vi.fn(async () => ({ replacement: 'vc-r', ownApproved: true })) })
    expect(publish.mock.calls.map((call) => [call[1].contentOutputId, call[1].placement])).toEqual([['vc-r', 'timeline'], ['out-1', 'reels']])
    expect((db.row('daily_plan_items', 'item-1') as { material?: Record<string, unknown> }).material?.posted_piece).toBeUndefined()
  })
})

describe('ENG-1666 — the story\'s own piece already posted by hand ("Post now anyway")', () => {
  const reelStory = (overrides: Record<string, unknown> = {}) => made({ format: 'clip_reel', format_delivered: 'clip_reel', ...overrides })
  const handPost = (status: string) => ({ id: 'post-hand', content_output_id: 'out-1', platform: 'instagram', status, publisher_id: OWNER })

  it('a reel posted by hand: its approved video carousel is NOT posted as well', async () => {
    const db = buildDb({ plans: [confirmed()], items: [reelStory()], posts: [handPost('completed')] })
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => refusal('already_in_flight', 'A post is already in progress for this platform'))
    await runPublishDispatch(await buildContext(db), { publish, reelCarouselFor: vi.fn(async () => ({ replacement: 'vc-r', ownApproved: true })) })
    expect(publish).toHaveBeenCalledTimes(1)
    expect(publish.mock.calls[0][1]).toMatchObject({ contentOutputId: 'out-1', placement: 'reels' })
    expect((db.row('daily_plan_items', 'item-1')?.material as Record<string, unknown> | null)?.posted_piece).toBeUndefined()
  })

  it('a carousel still going out by hand: its video carousel is not posted as well', async () => {
    const db = buildDb({ plans: [confirmed()], items: [made()], posts: [handPost('uploading')] })
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => refusal('already_in_flight', 'A post is already in progress for this platform'))
    await runPublishDispatch(await buildContext(db), { publish, videoCarouselFor: vi.fn(async () => 'vc-1') })
    expect(publish).toHaveBeenCalledTimes(1)
    expect(publish.mock.calls[0][1]).toMatchObject({ contentOutputId: 'out-1' })
  })

  it('an earlier hand post that FAILED does not count: the video carousel still takes the slot', async () => {
    const db = buildDb({ plans: [confirmed()], items: [reelStory()], posts: [handPost('failed')] })
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => ok)
    await runPublishDispatch(await buildContext(db), { publish, reelCarouselFor: vi.fn(async () => ({ replacement: 'vc-r', ownApproved: true })) })
    expect(publish.mock.calls[0][1]).toMatchObject({ contentOutputId: 'vc-r' })
  })
})

describe('ENG-1356 — a piece a person rejected leaves the schedule at its slot', () => {
  it('sends nothing, drops the item quietly and says it was rejected', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [made()],
      contentOutputs: [{ id: 'out-1', review_status: 'rejected' }],
    })
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => ok)
    const videoCarouselFor = vi.fn(async () => 'vc-1')

    const summary = await runPublishDispatch(await buildContext(db), { publish, videoCarouselFor })

    expect(publish).not.toHaveBeenCalled()
    // A video carousel never posts in place of a rejected carousel.
    expect(videoCarouselFor).not.toHaveBeenCalled()
    expect(summary).toMatchObject({ due: 1, dropped: 1, failed: 0 })
    const row = db.row('daily_plan_items', 'item-1')
    expect(row).toMatchObject({ execution_status: 'cancelled' })
    expect(String(row?.failure_reason)).toMatch(/^rejected: /)
    expect(eventsOfType(db, 'cancelled')).toHaveLength(1)
    expect(eventsOfType(db, 'publish_failed')).toHaveLength(0)
    expect(notifications(db)).toHaveLength(0)
  })

  it('dropped even when publishing is switched off — never held for a piece the client said no to', async () => {
    const db = buildDb({
      routines: [routineRow({ publish_enabled: false })],
      plans: [confirmed()],
      items: [made()],
      contentOutputs: [{ id: 'out-1', review_status: 'rejected' }],
    })
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => ok)
    const summary = await runPublishDispatch(await buildContext(db), { publish })
    expect(summary).toMatchObject({ dropped: 1, held: 0 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'cancelled' })
    expect(notifications(db)).toHaveLength(0)
  })

  it('rejected while the tick was sending: the approval refusal drops it, not fails it', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [made()],
      contentOutputs: [{ id: 'out-1', review_status: 'approved' }],
    })
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => {
      // The client rejects it after the tick's read, before the publisher's gate.
      ;(db.row('content_outputs', 'out-1') as Record<string, unknown>).review_status = 'rejected'
      return refusal('approval_gate', 'This piece must be approved in the client workspace before it can be published.')
    })
    const summary = await runPublishDispatch(await buildContext(db), { publish })
    expect(summary).toMatchObject({ dropped: 1, failed: 0 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'cancelled' })
    expect(eventsOfType(db, 'publish_failed')).toHaveLength(0)
    expect(notifications(db)).toHaveLength(0)
  })

  it('a piece approved again before its slot still posts', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [made()],
      contentOutputs: [{ id: 'out-1', review_status: 'approved' }],
    })
    const publish = vi.fn(async (_service: SupabaseClient, _input: PublishHeadlessInput) => ok)
    const summary = await runPublishDispatch(await buildContext(db), { publish })
    expect(publish).toHaveBeenCalledTimes(1)
    expect(summary).toMatchObject({ dispatched: 1, dropped: 0 })
  })
})

describe('ENG-1862 — a story whose approval was taken back', () => {
  it('is held at its slot, unsent, nobody messaged, and a plan stamp that raced it is undone', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [made({ approval_taken_back_at: '2026-09-06T09:40:00.000Z', approval_taken_back_by: CLIENT })],
      contentOutputs: [{ id: 'out-1', client_workspace_id: WS, review_status: 'approved', reviewed_by: null, reviewed_at: '2026-09-06T09:41:00.000Z' }],
    })
    const publish = vi.fn(async () => ok)

    const summary = await runPublishDispatch(await buildContext(db), { publish })

    expect(summary).toMatchObject({ due: 1, dispatched: 0, held: 1 })
    expect(publish).not.toHaveBeenCalled()
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'held', held_reason: HELD_REASONS.approvalTakenBack })
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'pending_review' })
    expect(notifications(db)).toHaveLength(0)
  })

  it('a person’s own approval is never undone by that hold', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [made({ approval_taken_back_at: '2026-09-06T09:40:00.000Z', approval_taken_back_by: CLIENT })],
      contentOutputs: [{ id: 'out-1', client_workspace_id: WS, review_status: 'approved', reviewed_by: CLIENT, reviewed_at: '2026-09-06T09:45:00.000Z' }],
    })
    await runPublishDispatch(await buildContext(db), { publish: vi.fn(async () => ok) })
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'approved', reviewed_by: CLIENT })
  })
})
