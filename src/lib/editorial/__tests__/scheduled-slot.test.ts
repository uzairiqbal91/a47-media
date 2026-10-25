/**
 * ENG-1666 — which pieces Today still has booked, and when a hand post must be refused outright.
 * The 25 Oct sequence: a reel story with its video carousel chosen, slot 05:45 UTC (1:45 pm MYT),
 * posted by hand at 04:43 UTC.
 */
import { describe, expect, it } from 'vitest'

import { scheduledSlotFor, scheduledSlotMessage, slotClock } from '../scheduled-slot'

const WS = 'ws-1'
const NOW = new Date('2026-10-25T04:43:00.000Z')
const SLOT = '2026-10-25T05:45:00.000Z'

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
      builder.gt = (column: string, value: string) => { tests.push((row) => String(pathValue(row, column)) > value); return builder }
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
  daily_plans: { timezone: 'Asia/Kuala_Lumpur' },
  ...overrides,
})

const chosenCarousel = { video_carousel: { accepted_by: 'u', accepted_at: NOW.toISOString(), candidate_id: 'c', started_at: NOW.toISOString(), styled_reel_id: 'req-1', slides: 8 } }

describe('scheduledSlotFor', () => {
  it('finds a booked reel with no alternative: a hand post may go ahead once confirmed', async () => {
    const client = makeClient({ daily_plan_items: [reelItem()] })

    const slot = await scheduledSlotFor(client as never, WS, { id: 'reel-piece', content: { kind: 'clip_reel' } }, NOW)

    expect(slot).toEqual({ itemId: 'item-reel', slotAt: SLOT, timezone: 'Asia/Kuala_Lumpur', alternative: false })
  })

  it('marks the 25 Oct reel as having an alternative: its video carousel was chosen and is being made', async () => {
    const client = makeClient({
      daily_plan_items: [reelItem(chosenCarousel)],
      editorial_reels: [{ id: 'req-1', client_workspace_id: WS, status: 'queued' }],
    })

    const slot = await scheduledSlotFor(client as never, WS, { id: 'reel-piece', content: { kind: 'clip_reel' } }, NOW)

    expect(slot?.alternative).toBe(true)
  })

  it('a video carousel that failed is no longer an alternative', async () => {
    const client = makeClient({
      daily_plan_items: [reelItem(chosenCarousel)],
      editorial_reels: [{ id: 'req-1', client_workspace_id: WS, status: 'failed' }],
    })

    const slot = await scheduledSlotFor(client as never, WS, { id: 'reel-piece', content: { kind: 'clip_reel' } }, NOW)

    expect(slot?.alternative).toBe(false)
  })

  it('finds the video carousel piece itself through its request, and it is always an alternative', async () => {
    const client = makeClient({ daily_plan_items: [reelItem(chosenCarousel)] })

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

  it('nothing is booked once the slot has passed, once it posted, or in another workspace', async () => {
    const client = makeClient({
      daily_plan_items: [
        reelItem({}, { slot_at: '2026-10-25T04:00:00.000Z' }),
        reelItem({}, { id: 'item-2', execution_status: 'published' }),
        reelItem({}, { id: 'item-3', client_workspace_id: 'ws-other' }),
      ],
    })

    expect(await scheduledSlotFor(client as never, WS, { id: 'reel-piece', content: {} }, NOW)).toBeNull()
  })

  it('a failed read refuses rather than risk a second post', async () => {
    const client = makeClient({ daily_plan_items: [] }, { failTable: 'daily_plan_items' })

    const slot = await scheduledSlotFor(client as never, WS, { id: 'reel-piece', content: {} }, NOW)

    expect(slot?.alternative).toBe(true)
  })
})

describe('what the person is told', () => {
  it('names the slot in the plan\'s own time zone', () => {
    expect(slotClock(SLOT, 'Asia/Kuala_Lumpur')).toBe('1:45 pm')
  })

  it('offers "post now" only without an alternative', () => {
    expect(scheduledSlotMessage({ itemId: 'i', slotAt: SLOT, timezone: 'Asia/Kuala_Lumpur', alternative: false })).toContain('Post it now instead?')
    expect(scheduledSlotMessage({ itemId: 'i', slotAt: SLOT, timezone: 'Asia/Kuala_Lumpur', alternative: true })).toContain('never both')
  })
})
