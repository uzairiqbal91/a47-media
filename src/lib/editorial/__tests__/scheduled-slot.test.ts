/**
 * ENG-1666 — which pieces Today still has booked, and when a hand post must be refused outright.
 * The 25 Oct sequence: a reel story with its video carousel chosen, slot 05:45 UTC (1:45 pm MYT),
 * posted by hand at 04:43 UTC.
 */
import { describe, expect, it } from 'vitest'

import { HELD_REASONS } from '../types'
import { isBooked, scheduledSlotFor, scheduledSlotMessage, slotClock } from '../scheduled-slot'

const WS = 'ws-1'
const NOW = new Date('2026-10-25T04:43:00.000Z')
const SLOT = '2026-10-25T05:45:00.000Z'
const PASSED = '2026-10-25T03:00:00.000Z'

type Row = Record<string, unknown>

function pathValue(row: Row, column: string): unknown {
  // `material->video_carousel->>styled_reel_id` → row.material.video_carousel.styled_reel_id
  const parts = column.split(/->>?/)
  let value: unknown = row
  for (const part of parts) value = value && typeof value === 'object' ? (value as Row)[part] : undefined
  return value
}

function makeClient(tables: Record<string, Row[]>, options: { failTable?: string } = {}) {
  return {
    from(table: string) {
      const tests: Array<(row: Row) => boolean> = []
      const builder: Record<string, unknown> = {}
      const result = () => {
        if (options.failTable === table) return { data: null, error: { message: 'connection reset' } }
        return { data: (tables[table] ?? []).filter((row) => tests.every((test) => test(row))), error: null }
      }
      builder.select = () => builder
      builder.eq = (column: string, value: unknown) => { tests.push((row) => pathValue(row, column) === value); return builder }
      builder.neq = (column: string, value: unknown) => { tests.push((row) => pathValue(row, column) !== value); return builder }
      builder.in = (column: string, values: unknown[]) => { tests.push((row) => values.includes(pathValue(row, column))); return builder }
      builder.not = (column: string, op: string, value: unknown) => {
        if (op !== 'is' || value !== null) throw new Error('unexpected filter')
        tests.push((row) => pathValue(row, column) != null)
        return builder
      }
      builder.limit = () => builder
      builder.maybeSingle = async () => {
        const { data, error } = result()
        return { data: data?.[0] ?? null, error }
      }
      builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve(resolve(result()))
      return builder
    },
  }
}

const reelItem = (material: Row = {}, overrides: Row = {}): Row => ({
  id: 'item-reel',
  client_workspace_id: WS,
  content_output_id: 'reel-piece',
  execution_status: 'made',
  slot_at: SLOT,
  material,
  daily_plans: { timezone: 'Asia/Kuala_Lumpur', status: 'executing', plan_date: '2026-10-25' },
  ...overrides,
})

const chosen = (extra: Row = {}) => ({ video_carousel: { accepted_by: 'u', accepted_at: NOW.toISOString(), candidate_id: 'c', started_at: NOW.toISOString(), styled_reel_id: 'req-1', slides: 8, ...extra } })
const reelPiece = { id: 'reel-piece', content: { kind: 'clip_reel' } }

describe('scheduledSlotFor', () => {
  it('ENG-2344: held for a blank in its caption, its slot never posts it, so a person can by hand', async () => {
    const held = { execution_status: 'held', slot_at: SLOT }
    const plan = { timezone: 'Asia/Kuala_Lumpur', status: 'executing', plan_date: '2026-10-25' }
    expect(isBooked({ ...held, held_reason: HELD_REASONS.paintedWordsMismatch }, plan, NOW)).toBe(true)
    expect(isBooked({ ...held, held_reason: HELD_REASONS.captionHasBlank }, plan, NOW)).toBe(false)
  })

  it('finds a booked reel with no alternative: a hand post may go ahead once confirmed', async () => {
    const client = makeClient({ daily_plan_items: [reelItem()] })

    const slot = await scheduledSlotFor(client as never, WS, reelPiece, NOW)

    expect(slot).toEqual({ itemId: 'item-reel', slotAt: SLOT, timezone: 'Asia/Kuala_Lumpur', passed: false, alternative: false })
  })

  it('marks the 25 Oct reel as having an alternative: its video carousel was chosen and is being made', async () => {
    const client = makeClient({
      daily_plan_items: [reelItem(chosen())],
      editorial_reels: [{ id: 'req-1', client_workspace_id: WS, status: 'queued' }],
    })

    expect((await scheduledSlotFor(client as never, WS, reelPiece, NOW))?.alternative).toBe(true)
  })

  it('a video carousel that failed, or a claim whose charge was given back, is no longer an alternative', async () => {
    const failed = makeClient({
      daily_plan_items: [reelItem(chosen())],
      editorial_reels: [{ id: 'req-1', client_workspace_id: WS, status: 'failed' }],
    })
    const refunded = makeClient({ daily_plan_items: [reelItem(chosen({ started_at: null, charge_refunded: true }))] })

    expect((await scheduledSlotFor(failed as never, WS, reelPiece, NOW))?.alternative).toBe(false)
    expect((await scheduledSlotFor(refunded as never, WS, reelPiece, NOW))?.alternative).toBe(false)
  })

  it('a claim not started yet, with no request row, still counts (it may start)', async () => {
    const client = makeClient({ daily_plan_items: [reelItem(chosen({ started_at: null }))] })

    expect((await scheduledSlotFor(client as never, WS, reelPiece, NOW))?.alternative).toBe(true)
  })

  it('finds the video carousel piece itself through its request, and it is always an alternative', async () => {
    const client = makeClient({ daily_plan_items: [reelItem(chosen())] })

    const slot = await scheduledSlotFor(client as never, WS, { id: 'carousel-piece', content: { kind: 'styled_video', styled_reel_id: 'req-1' } }, NOW)

    expect(slot).toMatchObject({ itemId: 'item-reel', alternative: true })
  })

  it('finds a carousel story whose video carousel exists (ENG-1234), from either piece', async () => {
    const carouselItem = reelItem({}, { id: 'item-car', content_output_id: 'car-piece' })
    const client = makeClient({
      daily_plan_items: [carouselItem],
      content_outputs: [{ id: 'vc-piece', client_workspace_id: WS, review_status: 'pending_review', content: { kind: 'video_carousel', video_carousel_of: 'car-piece' } }],
    })

    expect((await scheduledSlotFor(client as never, WS, { id: 'car-piece', content: {} }, NOW))?.alternative).toBe(true)
    expect((await scheduledSlotFor(client as never, WS, { id: 'vc-piece', content: { kind: 'video_carousel', video_carousel_of: 'car-piece' } }, NOW))?.alternative).toBe(true)
  })

  it('an approved slideshow is NOT an alternative: it has its own item, found by its own piece, and both post', async () => {
    const carousel = reelItem({ slideshow: { accepted_by: 'u', accepted_at: NOW.toISOString(), started_at: NOW.toISOString() } }, { id: 'item-car', content_output_id: 'car-piece' })
    const slideshow = reelItem({ slideshow_piece: { content_output_id: 'show-piece', carousel_item_id: 'item-car' } }, { id: 'item-show', content_output_id: 'show-piece' })
    const client = makeClient({ daily_plan_items: [carousel, slideshow] })

    expect(await scheduledSlotFor(client as never, WS, { id: 'car-piece', content: {} }, NOW)).toMatchObject({ itemId: 'item-car', alternative: false })
    expect(await scheduledSlotFor(client as never, WS, { id: 'show-piece', content: {} }, NOW)).toMatchObject({ itemId: 'item-show', alternative: false })
  })

  it('a story held past its slot on today\'s card is still booked: a person can release it, and it posts once made (25 Oct)', async () => {
    const client = makeClient({ daily_plan_items: [reelItem(chosen(), { execution_status: 'held', slot_at: PASSED })], editorial_reels: [{ id: 'req-1', client_workspace_id: WS, status: 'ready' }] })

    expect(await scheduledSlotFor(client as never, WS, reelPiece, NOW)).toMatchObject({ itemId: 'item-reel', passed: true, alternative: true })
  })

  it('a made item past its slot is booked even on an old card: the sweep posts it', async () => {
    const client = makeClient({ daily_plan_items: [reelItem({}, { slot_at: PASSED, daily_plans: { timezone: 'Asia/Kuala_Lumpur', status: 'completed', plan_date: '2026-10-11' } })] })

    expect(await scheduledSlotFor(client as never, WS, reelPiece, NOW)).toMatchObject({ passed: true })
  })

  it('a story held on last week\'s card is not booked: nothing can release it any more', async () => {
    const client = makeClient({ daily_plan_items: [reelItem({}, { execution_status: 'held', slot_at: '2026-10-11T20:45:00.000Z', daily_plans: { timezone: 'America/Los_Angeles', status: 'completed', plan_date: '2026-10-11' } })] })

    expect(await scheduledSlotFor(client as never, WS, reelPiece, NOW)).toBeNull()
  })

  it('nothing is booked once it posted, on a cancelled plan, with no slot, a pending pick past its slot, or in another workspace', async () => {
    const client = makeClient({
      daily_plan_items: [
        reelItem({}, { id: 'item-1', execution_status: 'published' }),
        reelItem({}, { id: 'item-2', daily_plans: { timezone: null, status: 'cancelled' } }),
        reelItem({}, { id: 'item-3', slot_at: null }),
        reelItem({}, { id: 'item-4', execution_status: 'pending', slot_at: PASSED }),
        reelItem({}, { id: 'item-5', client_workspace_id: 'ws-other' }),
      ],
    })

    expect(await scheduledSlotFor(client as never, WS, reelPiece, NOW)).toBeNull()
  })

  it('a failed read refuses rather than risk a second post', async () => {
    const client = makeClient({ daily_plan_items: [] }, { failTable: 'daily_plan_items' })

    expect((await scheduledSlotFor(client as never, WS, reelPiece, NOW))?.alternative).toBe(true)
  })
})

describe('isBooked', () => {
  const plan = { status: 'executing', timezone: 'Asia/Kuala_Lumpur', plan_date: '2026-10-25' }
  it('made, queued and making are booked whatever the slot says; held on today\'s card too; pending and scheduled only ahead', () => {
    for (const status of ['made', 'held', 'queued', 'making']) expect(isBooked({ execution_status: status, slot_at: PASSED }, plan, NOW)).toBe(true)
    expect(isBooked({ execution_status: 'held', slot_at: PASSED }, { ...plan, status: 'completed', plan_date: '2026-10-18' }, NOW)).toBe(false)
    for (const status of ['pending', 'scheduled']) {
      expect(isBooked({ execution_status: status, slot_at: PASSED }, plan, NOW)).toBe(false)
      expect(isBooked({ execution_status: status, slot_at: SLOT }, plan, NOW)).toBe(true)
    }
  })
})

describe('what the person is told', () => {
  const slot = { itemId: 'i', slotAt: SLOT, timezone: 'Asia/Kuala_Lumpur', passed: false, alternative: false }

  it('names the slot in the plan\'s own time zone, with the date when it is another day there', () => {
    expect(slotClock(SLOT, 'Asia/Kuala_Lumpur', NOW)).toBe('1:45 pm')
    expect(slotClock('2026-10-26T05:45:00.000Z', 'Asia/Kuala_Lumpur', NOW)).toBe('Mon 26 Oct, 1:45 pm')
  })

  it('offers "post now" only without an alternative, and says "booked on Today" once the slot has passed', () => {
    expect(scheduledSlotMessage(slot, NOW)).toBe('This is booked to post from Today at 1:45 pm. Post it now instead? Today will then not post it again.')
    expect(scheduledSlotMessage({ ...slot, passed: true }, NOW)).toContain('booked on Today')
    expect(scheduledSlotMessage({ ...slot, alternative: true }, NOW)).toContain('never both')
    expect(scheduledSlotMessage({ ...slot, alternative: true }, NOW)).toContain('at 1:45 pm')
    expect(scheduledSlotMessage({ ...slot, alternative: true, passed: true }, NOW)).toContain('This story is booked on Today,')
  })
})
