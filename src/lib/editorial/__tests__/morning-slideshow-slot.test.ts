// @vitest-environment node
/**
 * ENG-1224 — an approved morning slideshow posts by itself in the next free video slot, through the
 * same publish sweep and publisher as the morning's own videos. Never before a person approves it,
 * and a slideshow made by hand from a carousel's button is never touched.
 */
import { describe, expect, it, vi } from 'vitest'

import { runPublishDispatch } from '../sweep/publish-dispatch'
import { CLIENT, NOW, OWNER, WS, buildContext, buildDb, eventsOfType, itemRow, planRow, routineRow, type FakeRow } from '../sweep/__tests__/world'
import { fakeClient } from './fake-supabase'
import { carouselStillToPost, freeVideoSlotOn, recentApprovedMorningSlideshows, scheduleApprovedMorningSlideshow } from '../morning-slideshow-slot'
import { postApprovedMorningSlideshows, slideshowSlotNote, startAcceptedMorningExtras } from '../morning-slideshow'
import { readSlideshowPiece } from '../morning-slideshow-state'

/** 16:00 in Dubai: the 13:45 video slot has passed; 17:45 and 21:45 are still to come. */
const AT = NOW

const ACCEPTED = { slideshow: { accepted_by: CLIENT, accepted_at: '2026-09-06T05:00:00.000Z', started_at: '2026-09-06T06:00:00.000Z' } }

function slideshow(overrides: FakeRow = {}, content: FakeRow = {}): FakeRow {
  return {
    id: 'show-1',
    run_id: 'run-show',
    client_workspace_id: WS,
    review_status: 'approved',
    reviewed_by: CLIENT,
    reviewed_at: '2026-09-06T11:30:00.000Z',
    video_url: 'https://cdn.example/show.mp4',
    video_status: 'completed',
    content_class: 'factual',
    created_at: '2026-09-06T06:05:00.000Z',
    content: { kind: 'slideshow_reel', slideshow_of: 'car-1', morning_plan_item_id: 'item-1', headline: 'Hackathon launched', ...content },
    ...overrides,
  }
}

function world(options: { piece?: FakeRow; items?: FakeRow[]; routine?: FakeRow; plan?: FakeRow; plans?: FakeRow[]; hunts?: FakeRow[]; workspaces?: FakeRow[] } = {}) {
  const db = buildDb({
    ...(options.workspaces ? { workspaces: options.workspaces } : {}),
    routines: [routineRow(options.routine ?? {})],
    plans: [planRow({ status: 'executing', confirmation_kind: 'human', confirmed_by: CLIENT, confirmed_at: '2026-09-06T06:30:00.000Z', ...(options.plan ?? {}) }), ...(options.plans ?? [])],
    items: options.items ?? [
      itemRow({ id: 'item-1', execution_status: 'published', content_output_id: 'car-1', material: ACCEPTED }),
      // A morning video already holds 17:45 (13:45 UTC).
      itemRow({ id: 'item-2', position: 2, format: 'clip_reel', slot_time: '17:45:00', slot_at: '2026-09-06T13:45:00.000Z', execution_status: 'made', content_output_id: 'reel-1' }),
    ],
    contentOutputs: [options.piece ?? slideshow(), { id: 'car-1', client_workspace_id: WS, review_status: 'published', content: 'CAROUSEL_FORMAT' }],
  })
  db.rows('editorial_video_hunts').push(...(options.hunts ?? []))
  return db
}

/** 22:00 in Dubai: all of the carousel day's video slots have passed. */
const LATE = new Date('2026-09-06T18:00:00.000Z')
const TOMORROW_PLAN = planRow({ id: 'plan-2', plan_date: '2026-09-07', status: 'confirmed', deadline_at: '2026-09-07T07:00:00.000Z' })

const slideshowItems = (db: ReturnType<typeof buildDb>) => db.rows('daily_plan_items').filter((row) => row.content_output_id === 'show-1')

describe('freeVideoSlotOn', () => {
  const base = { slotTimes: ['13:00:00', '17:00:00', '21:00:00'], timezone: 'Asia/Dubai', date: '2026-09-06' }

  it('the first video slot (slot + 45 min) still to come that no video holds', () => {
    expect(freeVideoSlotOn({ ...base, taken: [], now: AT })).toMatchObject({ date: '2026-09-06', slotTime: '17:45' })
    expect(freeVideoSlotOn({ ...base, taken: ['2026-09-06T13:45:00+00:00'], now: AT })).toMatchObject({ date: '2026-09-06', slotTime: '21:45' })
  })

  it('all of the day\'s slots past or taken, or no slots at all: none', () => {
    expect(freeVideoSlotOn({ ...base, taken: [], now: new Date('2026-09-06T18:00:00.000Z') })).toBeNull()
    expect(freeVideoSlotOn({ ...base, slotTimes: [], taken: [], now: AT })).toBeNull()
  })
})

describe('ENG-1235 — a morning slideshow posts after its own carousel (Andre, 11 Oct)', () => {
  const base = { slotTimes: ['13:00:00', '17:00:00', '21:00:00'], timezone: 'Asia/Dubai', date: '2026-09-06' }

  it('freeVideoSlotOn: only a slot after the carousel\'s', () => {
    // Its carousel at 21:00 Dubai (17:00 UTC): 17:45 is free but before it, so 21:45.
    expect(freeVideoSlotOn({ ...base, taken: [], now: AT, notBefore: new Date('2026-09-06T17:00:00.000Z') })).toMatchObject({ slotTime: '21:45' })
    expect(freeVideoSlotOn({ ...base, taken: [], now: AT, notBefore: null })).toMatchObject({ slotTime: '17:45' })
  })

  it('carouselStillToPost — PURE: waited for only while it is still to post at a known slot', () => {
    expect(carouselStillToPost({ slot_at: '2026-09-06T17:00:00.000Z', execution_status: 'made' })).toBe(true)
    expect(carouselStillToPost({ slot_at: '2026-09-06T17:00:00.000Z', execution_status: 'pending' })).toBe(true)
    for (const status of ['cancelled', 'failed', 'held', 'published']) expect(carouselStillToPost({ slot_at: '2026-09-06T17:00:00.000Z', execution_status: status })).toBe(false)
    expect(carouselStillToPost({ slot_at: '2026-09-06T17:00:00.000Z', execution_status: 'made', published_at: '2026-09-06T17:01:00.000Z' })).toBe(false)
    expect(carouselStillToPost({ slot_at: null, execution_status: 'made' })).toBe(false)
  })

  it('the Phantom case: carousel still to post at 21:00 Dubai → the slideshow takes 21:45, not the free 17:45', async () => {
    const db = world({ items: [itemRow({ id: 'item-1', execution_status: 'made', slot_time: '21:00:00', slot_at: '2026-09-06T17:00:00.000Z', content_output_id: 'car-1', material: ACCEPTED })] })
    const out = await scheduleApprovedMorningSlideshow(fakeClient(db), 'show-1', AT)
    expect(out).toMatchObject({ scheduled: true, created: true, slotTime: '21:45' })
  })

  it('a cancelled carousel is not waited for: the first free slot', async () => {
    const db = world({ items: [itemRow({ id: 'item-1', execution_status: 'cancelled', slot_time: '21:00:00', slot_at: '2026-09-06T17:00:00.000Z', content_output_id: 'car-1', material: ACCEPTED })] })
    const out = await scheduleApprovedMorningSlideshow(fakeClient(db), 'show-1', AT)
    expect(out).toMatchObject({ scheduled: true, slotTime: '17:45' })
  })
})

describe('an approved morning slideshow (a)', () => {
  it('takes the next free video slot as a made, person-approved video, once', async () => {
    const db = world()
    const out = await scheduleApprovedMorningSlideshow(fakeClient(db), 'show-1', AT)
    expect(out).toMatchObject({ scheduled: true, created: true, carouselItemId: 'item-1' })
    const [item] = slideshowItems(db)
    expect(item).toMatchObject({
      plan_id: 'plan-1',
      kind: 'pick',
      format: 'clip_reel',
      format_delivered: 'clip_reel',
      execution_status: 'made',
      slot_time: '21:45',
      // 21:45 in Dubai: 17:45 was held by the morning's own video.
      slot_at: '2026-09-06T17:45:00.000Z',
      video_approved_by: CLIENT,
      video_approved_at: '2026-09-06T11:30:00.000Z',
      decided_by: null,
    })
    // The card reads it as a slideshow's slot (no clip to add, nothing to cite).
    expect(readSlideshowPiece(item.material)).toMatchObject({ content_output_id: 'show-1', carousel_item_id: 'item-1' })
    expect(readSlideshowPiece({})).toBeNull()

    // A second approval, or the per-minute catch-up: the same item, never a second post.
    expect(await scheduleApprovedMorningSlideshow(fakeClient(db), 'show-1', AT)).toMatchObject({ scheduled: true, created: false, itemId: item.id })
    expect(slideshowItems(db)).toHaveLength(1)
  })

  it('is posted at its slot by the ordinary publish sweep, through the publisher, as a reel, as the day\'s human approver', async () => {
    const db = world()
    await scheduleApprovedMorningSlideshow(fakeClient(db), 'show-1', AT)
    const publish = vi.fn(async () => ({ ok: true as const, postRowId: 'post-1', externalId: 'show-1', sourcesOmitted: false }))

    // Before its slot: nothing.
    await runPublishDispatch(await buildContext(db, new Date('2026-09-06T17:44:00.000Z')), { publish: publish as never })
    expect(publish).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ contentOutputId: 'show-1' }))

    await runPublishDispatch(await buildContext(db, new Date('2026-09-06T17:46:00.000Z')), { publish: publish as never })
    const [item] = slideshowItems(db)
    expect(publish).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      contentOutputId: 'show-1',
      workspaceId: WS,
      platform: 'instagram',
      placement: 'reels',
      // The human whose decision authorises the day (as for every morning video), never the service.
      actorUserId: CLIENT,
      publisherUserId: OWNER,
      reason: expect.objectContaining({ kind: 'daily_routine', planItemId: item.id }),
    }))
    expect(item.execution_status).toBe('publishing')
  })

  it('on approval (the review routes\' hook) it gets its slot, and the carousel story\'s card says when', async () => {
    vi.useFakeTimers({ now: AT, toFake: ['Date'] })
    try {
      const db = world()
      await startAcceptedMorningExtras(fakeClient(db), 'show-1')
      expect(slideshowItems(db)).toHaveLength(1)
      const carousel = db.rows('daily_plan_items').find((row) => row.id === 'item-1')!
      expect((carousel.material as { slideshow: Record<string, unknown> }).slideshow).toMatchObject({
        accepted_by: CLIENT,
        started_at: '2026-09-06T06:00:00.000Z',
        note: 'Approved. The photo slideshow posts by itself at 21:45.',
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('the per-minute catch-up schedules one the hook missed, once', async () => {
    const db = world()
    expect(await postApprovedMorningSlideshows(fakeClient(db), AT)).toBe(1)
    expect(await postApprovedMorningSlideshows(fakeClient(db), AT)).toBe(0)
    expect(slideshowItems(db)).toHaveLength(1)
  })

  it('no slot left on its day: the next day\'s first free one, on THAT day\'s plan, after that day\'s own videos', async () => {
    const db = world({
      plans: [TOMORROW_PLAN],
      hunts: [{ id: 'hunt-2', plan_id: 'plan-2', stage: 'done' }],
      items: [
        itemRow({ id: 'item-1', execution_status: 'published', content_output_id: 'car-1', material: ACCEPTED }),
        // Tomorrow's own morning video holds 13:45.
        itemRow({ id: 'item-3', plan_id: 'plan-2', format: 'clip_reel', slot_time: '13:45:00', slot_at: '2026-09-07T09:45:00.000Z', execution_status: 'held' }),
      ],
    })
    expect(await scheduleApprovedMorningSlideshow(fakeClient(db), 'show-1', LATE)).toMatchObject({ scheduled: true, slotDate: '2026-09-07', planDate: '2026-09-06' })
    expect(slideshowItems(db)[0]).toMatchObject({ plan_id: 'plan-2', slot_time: '17:45', slot_at: '2026-09-07T13:45:00.000Z', execution_status: 'made' })
  })

  it('the next day\'s plan not made yet, or its videos not chosen yet: it waits (and the catch-up tries again)', async () => {
    const none = world({ items: [itemRow({ id: 'item-1', execution_status: 'published', content_output_id: 'car-1', material: ACCEPTED })] })
    expect(await scheduleApprovedMorningSlideshow(fakeClient(none), 'show-1', LATE)).toMatchObject({ scheduled: false, reason: 'waiting_for_next_day' })
    const hunting = world({ plans: [TOMORROW_PLAN], hunts: [{ id: 'hunt-2', plan_id: 'plan-2', stage: 'watching' }], items: [itemRow({ id: 'item-1', execution_status: 'published', content_output_id: 'car-1', material: ACCEPTED })] })
    expect(await scheduleApprovedMorningSlideshow(fakeClient(hunting), 'show-1', LATE)).toMatchObject({ scheduled: false, reason: 'waiting_for_next_day' })
    expect(slideshowItems(none)).toHaveLength(0)
    expect(slideshowItems(hunting)).toHaveLength(0)
    expect(await recentApprovedMorningSlideshows(fakeClient(hunting), LATE)).toEqual(['show-1'])
  })

  it('a slot whose video was cancelled or failed is free again', async () => {
    const db = world({ items: [
      itemRow({ id: 'item-1', execution_status: 'published', content_output_id: 'car-1', material: ACCEPTED }),
      itemRow({ id: 'item-2', position: 2, format: 'clip_reel', slot_time: '17:45:00', slot_at: '2026-09-06T13:45:00.000Z', execution_status: 'cancelled' }),
    ] })
    await scheduleApprovedMorningSlideshow(fakeClient(db), 'show-1', AT)
    expect(slideshowItems(db)[0]).toMatchObject({ slot_time: '17:45', slot_at: '2026-09-06T13:45:00.000Z' })
  })

  it('a lost insert race lands on the winner\'s item, with no second record', async () => {
    const db = world()
    const client = fakeClient(db) as unknown as { from: (table: string) => Record<string, unknown> }
    const racing = {
      from(table: string) {
        const query = client.from(table)
        if (table !== 'daily_plan_items') return query
        const insert = query.insert as (payload: unknown) => unknown
        return Object.assign(query, {
          insert: () => {
            // The other writer's row lands first; ours is refused by the unique index.
            db.rows('daily_plan_items').push(itemRow({ id: 'winner', format: 'clip_reel', execution_status: 'made', content_output_id: 'show-1', slot_time: '21:45:00', slot_at: '2026-09-06T17:45:00.000Z' }))
            void insert
            return { select: () => ({ maybeSingle: async () => ({ data: null, error: { code: '23505', message: 'duplicate key' } }) }) }
          },
        })
      },
    }
    expect(await scheduleApprovedMorningSlideshow(racing as never, 'show-1', AT)).toMatchObject({ scheduled: true, created: false, itemId: 'winner' })
    expect(eventsOfType(db, 'made')).toHaveLength(0)
  })

  it('the catch-up finds an approved morning slideshow with no slot yet, and only that', async () => {
    const db = world()
    expect(await recentApprovedMorningSlideshows(fakeClient(db), AT)).toEqual(['show-1'])
    await scheduleApprovedMorningSlideshow(fakeClient(db), 'show-1', AT)
    expect(await recentApprovedMorningSlideshows(fakeClient(db), AT)).toEqual([])
  })
})

describe('never before a person approves it (b)', () => {
  it.each([
    ['waiting for review', { review_status: 'pending_review', reviewed_by: null }],
    ['approved by the plan, not a person', { review_status: 'approved', reviewed_by: null }],
    ['rejected', { review_status: 'rejected' }],
  ])('%s: no slot, and nothing is posted', async (_label, overrides) => {
    const db = world({ piece: slideshow(overrides) })
    expect(await scheduleApprovedMorningSlideshow(fakeClient(db), 'show-1', AT)).toEqual({ scheduled: false, reason: 'not_approved' })
    expect(slideshowItems(db)).toHaveLength(0)
    expect(await recentApprovedMorningSlideshows(fakeClient(db), AT)).toEqual([])

    const publish = vi.fn(async () => ({ ok: true as const, postRowId: 'p', externalId: 'x', sourcesOmitted: false }))
    await runPublishDispatch(await buildContext(db, new Date('2026-09-07T12:00:00.000Z')), { publish: publish as never })
    expect(publish).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ contentOutputId: 'show-1' }))
  })

  it('a paused routine: not given a slot (a person posts it from the feed)', async () => {
    const db = world({ routine: { status: 'paused' } })
    expect(await scheduleApprovedMorningSlideshow(fakeClient(db), 'show-1', AT)).toMatchObject({ scheduled: false, reason: 'routine_not_active' })
    expect(slideshowItems(db)).toHaveLength(0)
  })
})

describe('never posted when its day or client stopped', () => {
  it('an archived client, a stopped day, or a day long past: no slot', async () => {
    const archived = world({ workspaces: [{ id: WS, archived_at: '2026-09-06T10:00:00.000Z', created_by: OWNER }] })
    expect(await scheduleApprovedMorningSlideshow(fakeClient(archived), 'show-1', AT)).toMatchObject({ scheduled: false, reason: 'routine_not_active' })
    const stopped = world({ plan: { status: 'cancelled' } })
    expect(await scheduleApprovedMorningSlideshow(fakeClient(stopped), 'show-1', AT)).toMatchObject({ scheduled: false, reason: 'day_stopped' })
    const old = world()
    expect(await scheduleApprovedMorningSlideshow(fakeClient(old), 'show-1', new Date('2026-09-09T12:00:00.000Z'))).toMatchObject({ scheduled: false, reason: 'too_late' })
    for (const db of [archived, stopped, old]) expect(slideshowItems(db)).toHaveLength(0)
  })
})

describe('a slideshow made by hand (c)', () => {
  it('from a carousel\'s button (no morning offer) is left alone, approved or not', async () => {
    const db = world({ piece: slideshow({}, { morning_plan_item_id: undefined }) })
    expect(await scheduleApprovedMorningSlideshow(fakeClient(db), 'show-1', AT)).toEqual({ scheduled: false, reason: 'not_morning_slideshow' })
    expect(slideshowItems(db)).toHaveLength(0)
    expect(await recentApprovedMorningSlideshows(fakeClient(db), AT)).toEqual([])
  })

  it('a morning marker pointing at a story whose offer nobody accepted is not trusted', async () => {
    const db = world({ items: [itemRow({ id: 'item-1', execution_status: 'published', content_output_id: 'car-1', material: {} })] })
    expect(await scheduleApprovedMorningSlideshow(fakeClient(db), 'show-1', AT)).toMatchObject({ scheduled: false, reason: 'no_carousel_item' })
  })
})

describe('what the carousel story\'s card says', () => {
  it('when it posts, or why it does not post by itself', () => {
    const at = { scheduled: true as const, itemId: 'i', slotAt: null, created: true, carouselItemId: 'item-1' }
    expect(slideshowSlotNote({ ...at, slotTime: '21:45', slotDate: '2026-09-06' }, '2026-09-06')).toBe('Approved. The photo slideshow posts by itself at 21:45.')
    expect(slideshowSlotNote({ ...at, slotTime: '17:45:00', slotDate: '2026-09-07' }, '2026-09-06')).toBe('Approved. The photo slideshow posts by itself at 17:45 tomorrow.')
    expect(slideshowSlotNote({ scheduled: false, reason: 'waiting_for_next_day' }, null)).toMatch(/tomorrow's first free video slot/)
    expect(slideshowSlotNote({ scheduled: false, reason: 'routine_not_active' }, null)).toMatch(/once the routine is resumed/)
    expect(slideshowSlotNote({ scheduled: false, reason: 'not_approved' }, null)).toBeNull()
  })
})
