import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import {
  buildCalendarEntries,
  clientStatusFor,
  CLIENT_CALENDAR_ROW_LIMIT,
  formatSlotTime,
  loadClientCalendar,
  type CalendarOutputRow,
  type CalendarPlanItemRow,
  type CalendarPostRow,
} from './client-calendar'

const WS = '11111111-1111-4111-8111-111111111111'
const FROM = '2026-10-05T00:00:00.000Z'
const TO = '2026-10-12T00:00:00.000Z'

// ─── A recording fake of the PostgREST builder ──────────────────────────────────────────────────

type Call = [method: string, ...args: unknown[]]
interface Query {
  table: string
  calls: Call[]
}
type Result = { data: unknown; error: { code?: string; message: string } | null }
type Handler = (query: Query) => Result

function fakeClient(handler: Handler) {
  const queries: Query[] = []
  const client = {
    from(table: string) {
      const query: Query = { table, calls: [] }
      queries.push(query)
      const builder: Record<string, unknown> = {}
      for (const method of ['select', 'eq', 'in', 'gte', 'lt', 'order', 'limit']) {
        builder[method] = (...args: unknown[]) => {
          query.calls.push([method, ...args])
          return builder
        }
      }
      builder.maybeSingle = async () => handler(query)
      builder.then = (resolve: (value: Result) => unknown, reject: (e: unknown) => unknown) =>
        Promise.resolve().then(() => handler(query)).then(resolve, reject)
      return builder
    },
  }
  return { client: client as unknown as SupabaseClient, queries }
}

function arg(query: Query, method: string, column?: string): unknown {
  const call = query.calls.find((c) => c[0] === method && (column === undefined || c[1] === column))
  return call ? (column === undefined ? call[1] : call[2]) : undefined
}

function item(overrides: Partial<CalendarPlanItemRow> = {}): CalendarPlanItemRow {
  return {
    id: 'item-1',
    kind: 'pick',
    decision: null,
    swapped_from_item_id: null,
    position: 0,
    headline: 'Cold brew, now in oat',
    slot_at: '2026-10-06T09:00:00.000Z',
    execution_status: 'made',
    content_output_id: 'out-1',
    published_at: null,
    published_url: null,
    ...overrides,
  }
}

function post(overrides: Partial<CalendarPostRow> = {}): CalendarPostRow {
  return {
    id: 'post-1',
    content_output_id: 'out-1',
    platform: 'instagram',
    status: 'completed',
    url: 'https://instagram.com/p/abc',
    updated_at: '2026-10-06T09:01:00.000Z',
    ...overrides,
  }
}

function output(overrides: Partial<CalendarOutputRow> = {}): CalendarOutputRow {
  return {
    id: 'out-1',
    review_status: 'approved',
    generated_image_urls: ['https://cdn.example/slide-1.png'],
    hero_image: null,
    carousel_copy: null,
    ...overrides,
  }
}

// ─── Status mapping ─────────────────────────────────────────────────────────────────────────────

describe('clientStatusFor', () => {
  const base = { executionStatus: 'made', contentOutputId: 'out-1', reviewStatus: 'approved', postStatus: null }

  it.each([
    ['exec published', { executionStatus: 'published' }, 'published'],
    ['a completed post', { postStatus: 'completed', executionStatus: 'failed' }, 'published'],
    ['review published', { reviewStatus: 'published' }, 'published'],
    ['exec failed', { executionStatus: 'failed' }, 'failed'],
    ['latest post failed', { postStatus: 'failed' }, 'failed'],
    ['no piece yet', { contentOutputId: null, executionStatus: 'pending' }, 'planned'],
    ['no piece, held', { contentOutputId: null, executionStatus: 'held' }, 'planned'],
    ['queued', { executionStatus: 'queued' }, 'planned'],
    ['making', { executionStatus: 'making', reviewStatus: 'pending_review' }, 'planned'],
    ['changes requested', { reviewStatus: 'rejected' }, 'changes'],
    ['pending review', { reviewStatus: 'pending_review' }, 'awaiting'],
    ['draft', { reviewStatus: 'draft' }, 'awaiting'],
    ['held with a piece', { executionStatus: 'held', reviewStatus: null }, 'awaiting'],
    ['approved', { executionStatus: null, reviewStatus: 'approved' }, 'scheduled'],
    ['exec scheduled', { executionStatus: 'scheduled', reviewStatus: null }, 'scheduled'],
    ['exec publishing', { executionStatus: 'publishing', reviewStatus: null }, 'scheduled'],
    ['unknown state', { executionStatus: null, reviewStatus: 'something-new' }, 'awaiting'],
  ] as const)('%s → %s', (_name, overrides, expected) => {
    expect(clientStatusFor({ ...base, ...overrides })).toBe(expected)
  })
})

// ─── The pure merge ─────────────────────────────────────────────────────────────────────────────

describe('buildCalendarEntries', () => {
  it('ENG-1234 — a video carousel posted in its carousel\'s place is ONE entry: the plan item, published, with that post\'s link', () => {
    const entries = buildCalendarEntries({
      items: [item({ execution_status: 'published', posted_piece: 'vc-1' })],
      posts: [post({ content_output_id: 'vc-1', url: 'https://instagram.com/p/vc' })],
      outputs: new Map([['out-1', output()], ['vc-1', output({ id: 'vc-1' })]]),
    })
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ key: 'item:item-1', status: 'published', postUrl: 'https://instagram.com/p/vc' })
  })

  it('builds a plan item entry with only whitelisted fields', () => {
    const entries = buildCalendarEntries({
      items: [item({ execution_status: 'published' })],
      posts: [post()],
      outputs: new Map([['out-1', output()]]),
    })
    expect(entries).toEqual([
      {
        key: 'item:item-1',
        contentOutputId: 'out-1',
        at: '2026-10-06T09:00:00.000Z',
        status: 'published',
        title: 'Cold brew, now in oat',
        thumbnailUrl: 'https://cdn.example/slide-1.png',
        platform: 'instagram',
        postUrl: 'https://instagram.com/p/abc',
      },
    ])
  })

  it('drops cancelled items and items with no slot', () => {
    const entries = buildCalendarEntries({
      items: [item({ id: 'a', execution_status: 'cancelled' }), item({ id: 'b', slot_at: null })],
      posts: [],
      outputs: new Map(),
    })
    expect(entries).toEqual([])
  })

  it('turns posts with no plan item into standalone entries, one per piece and platform', () => {
    const entries = buildCalendarEntries({
      items: [],
      posts: [
        post({ id: 'p1', status: 'failed', updated_at: '2026-10-07T10:00:00.000Z' }),
        post({ id: 'p2', status: 'completed', updated_at: '2026-10-07T09:00:00.000Z' }),
        post({ id: 'p3', status: 'failed', updated_at: '2026-10-07T11:00:00.000Z', platform: 'linkedin', url: 'x' }),
        post({ id: 'p4', status: 'failed', updated_at: '2026-10-07T12:00:00.000Z', platform: 'linkedin' }),
      ],
      outputs: new Map([['out-1', output({ carousel_copy: { slides: [{ content: { headline: 'Cover line' } }] } })]]),
    })
    expect(entries.map((e) => [e.key, e.status, e.at, e.postUrl])).toEqual([
      // completed beats a later failure on the same platform
      ['post:out-1:instagram', 'published', '2026-10-07T09:00:00.000Z', 'https://instagram.com/p/abc'],
      // two failures: the latest wins, and a failed post carries no URL
      ['post:out-1:linkedin', 'failed', '2026-10-07T12:00:00.000Z', null],
    ])
    expect(entries[0].title).toBe('Cover line')
  })

  it('folds a post into its plan item instead of adding a second entry', () => {
    const entries = buildCalendarEntries({
      items: [item({ execution_status: 'publishing' })],
      posts: [post({ status: 'failed', url: null })],
      outputs: new Map([['out-1', output()]]),
    })
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ key: 'item:item-1', status: 'failed', postUrl: null })
  })

  it('skips posts whose piece belongs to a plan item outside the window', () => {
    const entries = buildCalendarEntries({
      items: [],
      posts: [post()],
      outputs: new Map(),
      plannedElsewhere: new Set(['out-1']),
    })
    expect(entries).toEqual([])
  })

  it('falls back to "Post", the hero image and the default platform', () => {
    const [entry] = buildCalendarEntries({
      items: [item({ headline: '  ', execution_status: 'made' })],
      posts: [],
      outputs: new Map([
        ['out-1', output({ generated_image_urls: [], hero_image: { status: 'completed', image_url: 'https://cdn.example/hero.png' } })],
      ]),
      defaultPlatform: 'instagram',
    })
    expect(entry).toMatchObject({ title: 'Post', thumbnailUrl: 'https://cdn.example/hero.png', platform: 'instagram', status: 'scheduled' })
  })

  it('sorts by time', () => {
    const entries = buildCalendarEntries({
      items: [item({ id: 'late', slot_at: '2026-10-08T09:00:00.000Z' }), item({ id: 'early', slot_at: '2026-10-06T09:00:00.000Z' })],
      posts: [],
      outputs: new Map(),
    })
    expect(entries.map((e) => e.key)).toEqual(['item:early', 'item:late'])
  })
})

describe('formatSlotTime', () => {
  it('reads Postgres time values', () => {
    expect(formatSlotTime('13:00:00')).toBe('13:00')
    expect(formatSlotTime('9:30')).toBe('09:30')
    expect(formatSlotTime('25:00')).toBeNull()
    expect(formatSlotTime(42)).toBeNull()
  })
})

// ─── The loader ─────────────────────────────────────────────────────────────────────────────────

describe('loadClientCalendar', () => {
  it('scopes every read to the workspace and the window, and reduces to effective picks', async () => {
    const { client, queries } = fakeClient((query) => {
      if (query.table === 'daily_plan_items' && arg(query, 'select') !== 'content_output_id') {
        return {
          data: [
            item({ id: 'kept', decision: 'keep', content_output_id: 'out-1' }),
            item({ id: 'dropped', decision: 'drop', content_output_id: 'out-2' }),
            item({ id: 'spare', kind: 'backup', swapped_from_item_id: null, content_output_id: null }),
            item({ id: 'cancelled', execution_status: 'cancelled', content_output_id: null }),
          ],
          error: null,
        }
      }
      if (query.table === 'daily_plan_items') return { data: [], error: null }
      if (query.table === 'content_output_posts') return { data: [], error: null }
      if (query.table === 'content_outputs') return { data: [output()], error: null }
      if (query.table === 'editorial_routines') {
        return {
          data: { timezone: 'Asia/Dubai', slot_times: ['13:00:00', '09:00:00'], paused_at: null, status: 'active', platforms: ['instagram'] },
          error: null,
        }
      }
      throw new Error(`unexpected table ${query.table}`)
    })

    const result = await loadClientCalendar(client, WS, FROM, TO)

    expect(result.entries.map((e) => e.key)).toEqual(['item:kept'])
    expect(result.postingTimes).toEqual({ timezone: 'Asia/Dubai', slotTimes: ['09:00', '13:00'], paused: false })
    expect(result.truncated).toBe(false)
    expect(result.range).toEqual({ from: FROM, to: TO })

    const items = queries.find((q) => q.table === 'daily_plan_items')!
    expect(arg(items, 'eq', 'client_workspace_id')).toBe(WS)
    expect(arg(items, 'in', 'kind')).toEqual(['pick', 'backup'])
    expect(arg(items, 'gte', 'slot_at')).toBe(FROM)
    expect(arg(items, 'lt', 'slot_at')).toBe(TO)
    expect(arg(items, 'limit')).toBe(CLIENT_CALENDAR_ROW_LIMIT)

    const posts = queries.find((q) => q.table === 'content_output_posts')!
    expect(arg(posts, 'eq', 'content_outputs.client_workspace_id')).toBe(WS)
    expect(arg(posts, 'in', 'status')).toEqual(['completed', 'failed'])
    expect(arg(posts, 'gte', 'updated_at')).toBe(FROM)
    expect(arg(posts, 'lt', 'updated_at')).toBe(TO)
    expect(arg(posts, 'limit')).toBe(CLIENT_CALENDAR_ROW_LIMIT)

    const outputs = queries.find((q) => q.table === 'content_outputs')!
    expect(arg(outputs, 'eq', 'client_workspace_id')).toBe(WS)
    expect(arg(outputs, 'in', 'id')).toEqual(['out-1'])

    expect(arg(queries.find((q) => q.table === 'editorial_routines')!, 'eq', 'client_workspace_id')).toBe(WS)
  })

  it('reads a paused routine as paused', async () => {
    const { client } = fakeClient((query) => {
      if (query.table === 'editorial_routines') {
        return { data: { timezone: 'Asia/Dubai', slot_times: ['13:00:00'], paused_at: '2026-10-01T00:00:00Z', status: 'active', platforms: null }, error: null }
      }
      return { data: [], error: null }
    })
    const result = await loadClientCalendar(client, WS, FROM, TO)
    expect(result.postingTimes?.paused).toBe(true)
  })

  it('degrades to empty when the plan and routine tables are missing', async () => {
    const missing = { code: '42P01', message: 'relation "daily_plan_items" does not exist' }
    const { client } = fakeClient((query) => {
      if (query.table === 'daily_plan_items' || query.table === 'editorial_routines') return { data: null, error: missing }
      return { data: [], error: null }
    })
    await expect(loadClientCalendar(client, WS, FROM, TO)).resolves.toEqual({
      range: { from: FROM, to: TO },
      postingTimes: null,
      entries: [],
      truncated: false,
    })
  })

  it('throws on any other store failure', async () => {
    const { client } = fakeClient((query) =>
      query.table === 'content_output_posts'
        ? { data: null, error: { code: '57014', message: 'statement timeout' } }
        : { data: [], error: null },
    )
    await expect(loadClientCalendar(client, WS, FROM, TO)).rejects.toThrow('content_output_posts read failed')
  })

  it('reads pieces in chunks of 100 and flags a capped window as truncated', async () => {
    const posts = Array.from({ length: CLIENT_CALENDAR_ROW_LIMIT }, (_, i) =>
      post({ id: `p${i}`, content_output_id: `out-${i}`, updated_at: `2026-10-06T09:${String(i % 60).padStart(2, '0')}:00.000Z` }),
    )
    const { client, queries } = fakeClient((query) => {
      if (query.table === 'content_output_posts') return { data: posts, error: null }
      if (query.table === 'content_outputs') {
        const ids = arg(query, 'in', 'id') as string[]
        return { data: ids.map((id) => output({ id })), error: null }
      }
      if (query.table === 'daily_plan_items' && arg(query, 'select') === 'content_output_id') {
        // out-0 belongs to a plan item in another week.
        const ids = arg(query, 'in', 'content_output_id') as string[]
        return { data: ids.includes('out-0') ? [{ content_output_id: 'out-0' }] : [], error: null }
      }
      if (query.table === 'editorial_routines') return { data: null, error: null }
      return { data: [], error: null }
    })

    const result = await loadClientCalendar(client, WS, FROM, TO)

    const outputReads = queries.filter((q) => q.table === 'content_outputs')
    expect(outputReads.map((q) => (arg(q, 'in', 'id') as string[]).length)).toEqual([100, 20])
    for (const q of outputReads) expect(arg(q, 'eq', 'client_workspace_id')).toBe(WS)

    const elsewhereReads = queries.filter((q) => q.table === 'daily_plan_items' && arg(q, 'select') === 'content_output_id')
    expect(elsewhereReads.map((q) => (arg(q, 'in', 'content_output_id') as string[]).length)).toEqual([100, 20])
    for (const q of elsewhereReads) expect(arg(q, 'eq', 'client_workspace_id')).toBe(WS)

    expect(result.entries).toHaveLength(CLIENT_CALENDAR_ROW_LIMIT - 1)
    expect(result.entries.some((e) => e.contentOutputId === 'out-0')).toBe(false)
    expect(result.truncated).toBe(true)
  })

  describe('ENG-588 (1a) — thumbnails go out signed', () => {
    const ORIGIN = 'https://proj.supabase.co'
    const pub = (bucket: string, path: string) => `${ORIGIN}/storage/v1/object/public/${bucket}/${path}`
    const sig = (bucket: string, path: string) => `${ORIGIN}/storage/v1/object/sign/${bucket}/${path}?token=t`

    beforeEach(() => vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', ORIGIN))
    afterEach(() => vi.unstubAllEnvs())

    it('signs a slide, a hero and a clip reel poster, one storage call per bucket', async () => {
      const calls: string[] = []
      const { client } = fakeClient((query) => {
        if (query.table === 'daily_plan_items' && arg(query, 'select') !== 'content_output_id') {
          return {
            data: [
              item({ id: 'a', content_output_id: 'out-1' }),
              item({ id: 'b', position: 1, content_output_id: 'out-2', slot_at: '2026-10-06T10:00:00.000Z' }),
              item({ id: 'c', position: 2, content_output_id: 'out-3', slot_at: '2026-10-06T11:00:00.000Z' }),
            ],
            error: null,
          }
        }
        if (query.table === 'content_outputs') {
          return {
            data: [
              output({ id: 'out-1', run_id: 'r', generated_image_urls: [pub('A47', 'CarouselVariants/r/v/slide-1.png')] }),
              output({ id: 'out-2', run_id: 'r', generated_image_urls: [], hero_image: { status: 'completed', image_url: pub('hero-images', 'r/hero-v1.png') } }),
              output({ id: 'out-3', run_id: 'r', generated_image_urls: [], content_kind: 'clip_reel', content_thumbnail_url: pub('ai_videos', 'u/poster.jpg') }),
            ],
            error: null,
          }
        }
        // ENG-2367: the poster is signed only from its maker's folder.
        if (query.table === 'runs') return { data: [{ id: 'r', publisher_id: 'u' }], error: null }
        return { data: [], error: null }
      })
      Object.assign(client, {
        storage: {
          from: (bucket: string) => ({
            createSignedUrls: async (paths: string[]) => {
              calls.push(bucket)
              return { data: paths.map((path) => ({ path, signedUrl: sig(bucket, path), error: null })), error: null }
            },
          }),
        },
      })

      const result = await loadClientCalendar(client, WS, FROM, TO)
      const thumbs = Object.fromEntries(result.entries.map((e) => [e.contentOutputId, e.thumbnailUrl]))
      expect(thumbs['out-1']).toBe(sig('A47', 'CarouselVariants/r/v/slide-1.png'))
      expect(thumbs['out-2']).toBe(sig('hero-images', 'r/hero-v1.png'))
      expect(thumbs['out-3']).toBe(sig('ai_videos', 'u/poster.jpg'))
      expect(JSON.stringify(result)).not.toMatch(/\/object\/public\//)
      expect(calls.sort()).toEqual(['A47', 'ai_videos', 'hero-images'])
    })

    it("signs a video carousel's slide from its carousel's run, read in this workspace only", async () => {
      const CAROUSEL = '44444444-4444-4444-4444-444444444444'
      const { client, queries } = fakeClient((query) => {
        if (query.table === 'daily_plan_items' && arg(query, 'select') !== 'content_output_id') {
          return { data: [item({ id: 'a', content_output_id: 'out-1' })], error: null }
        }
        if (query.table === 'content_outputs' && arg(query, 'select') === 'run_id') {
          return { data: [{ run_id: 'src' }], error: null }
        }
        if (query.table === 'content_outputs') {
          return {
            data: [output({ id: 'out-1', run_id: 'vc', video_carousel_of: CAROUSEL, generated_image_urls: [pub('A47', 'CarouselVariants/src/v/slide-2.png')] })],
            error: null,
          }
        }
        return { data: [], error: null }
      })
      Object.assign(client, {
        storage: {
          from: (bucket: string) => ({
            createSignedUrls: async (paths: string[]) => ({ data: paths.map((path) => ({ path, signedUrl: sig(bucket, path), error: null })), error: null }),
          }),
        },
      })

      const result = await loadClientCalendar(client, WS, FROM, TO)
      expect(result.entries[0].thumbnailUrl).toBe(sig('A47', 'CarouselVariants/src/v/slide-2.png'))
      const sourceRead = queries.find((q) => q.table === 'content_outputs' && arg(q, 'select') === 'run_id')
      expect(arg(sourceRead!, 'in', 'id')).toEqual([CAROUSEL])
      expect(arg(sourceRead!, 'eq', 'client_workspace_id')).toBe(WS)
    })
  })
})
