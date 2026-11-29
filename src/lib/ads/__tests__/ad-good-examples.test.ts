// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'

import {
  AD_GOOD_EXAMPLE_CAP,
  goodExampleForEnhance,
  goodExampleForPlan,
  goodExamplesFrom,
  loadAdGoodExamples,
  type AdReviewRow,
  type AdTestVideoRow,
} from '../ad-good-examples'

const NOW = new Date('2026-11-29T12:00:00.000Z')
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString()

const BRAND_A = 'ws-brand-a'
const BRAND_B = 'ws-brand-b'

const review = (over: Partial<Record<keyof AdReviewRow, unknown>>): AdReviewRow => ({
  id: 'r-1',
  ad_test_video_id: 'v-1',
  client_workspace_id: BRAND_A,
  verdict: 'keep',
  stop_scrolling: true,
  comment: '',
  created_at: daysAgo(1),
  ...over,
})
const video = (id: string, workspace = BRAND_A, over: Partial<AdTestVideoRow> = {}): AdTestVideoRow => ({
  id, client_workspace_id: workspace, template: 'motion', hook: `Hook of ${id}`, ...over,
})

describe('goodExamplesFrom', () => {
  it('a Keep with a yes is an example; a Keep with a no, a Fix and a Drop are not', () => {
    const out = goodExamplesFrom(BRAND_A, [
      review({ id: 'r-yes', ad_test_video_id: 'v-1', comment: 'The pour in the first second' }),
      review({ id: 'r-no', ad_test_video_id: 'v-2', stop_scrolling: false }),
      review({ id: 'r-fix', ad_test_video_id: 'v-3', verdict: 'fix' }),
      review({ id: 'r-drop', ad_test_video_id: 'v-4', verdict: 'drop' }),
    ], [video('v-1'), video('v-2'), video('v-3'), video('v-4')], NOW)
    expect(out.map((example) => example.id)).toEqual(['r-yes'])
    expect(out[0]).toMatchObject({ videoId: 'v-1', template: 'motion', hook: 'Hook of v-1', comment: 'The pour in the first second' })
  })

  it('ignores a Keep older than 30 days', () => {
    const out = goodExamplesFrom(BRAND_A, [
      review({ id: 'r-old', ad_test_video_id: 'v-1', created_at: daysAgo(31) }),
      review({ id: 'r-edge', ad_test_video_id: 'v-2', created_at: daysAgo(29.9) }),
    ], [video('v-1'), video('v-2')], NOW)
    expect(out.map((example) => example.id)).toEqual(['r-edge'])
  })

  it('takes a Keep back when the same video has a newer Fix, and keeps one example per video', () => {
    const out = goodExamplesFrom(BRAND_A, [
      review({ id: 'r-keep', ad_test_video_id: 'v-1', created_at: daysAgo(3) }),
      review({ id: 'r-fix', ad_test_video_id: 'v-1', verdict: 'fix', created_at: daysAgo(1) }),
      review({ id: 'r-keep-2a', ad_test_video_id: 'v-2', created_at: daysAgo(5) }),
      review({ id: 'r-keep-2b', ad_test_video_id: 'v-2', created_at: daysAgo(2) }),
    ], [video('v-1'), video('v-2')], NOW)
    expect(out.map((example) => example.id)).toEqual(['r-keep-2b'])
  })

  it('never returns another brand’s review or video, even when they are passed in', () => {
    const out = goodExamplesFrom(BRAND_A, [
      review({ id: 'r-b', ad_test_video_id: 'v-b', client_workspace_id: BRAND_B }),
      // A review of brand A pointing at a video row of brand B: the video is not used.
      review({ id: 'r-a-on-b', ad_test_video_id: 'v-b2' }),
      review({ id: 'r-a', ad_test_video_id: 'v-a' }),
    ], [video('v-b', BRAND_B), video('v-b2', BRAND_B), video('v-a')], NOW)
    expect(out.map((example) => example.id)).toEqual(['r-a'])
  })

  it('gives the newest first, at most the cap', () => {
    const reviews = Array.from({ length: AD_GOOD_EXAMPLE_CAP + 3 }, (_, i) =>
      review({ id: `r-${i}`, ad_test_video_id: `v-${i}`, created_at: daysAgo(i + 1) }))
    const videos = reviews.map((row) => video(String(row.ad_test_video_id)))
    const out = goodExamplesFrom(BRAND_A, reviews, videos, NOW)
    expect(out).toHaveLength(AD_GOOD_EXAMPLE_CAP)
    expect(out[0].id).toBe('r-0')
  })
})

describe('example text', () => {
  const example = { id: 'r', videoId: 'v', template: 'motion', hook: 'Cold brew that "hits different"', comment: 'Love the "pour"', reviewedAt: daysAgo(1) }

  it('the plan line names the template, the hook and the reviewer, with no double quotes', () => {
    expect(goodExampleForPlan(example)).toBe("motion template, hook: Cold brew that 'hits different'. Reviewer: Love the 'pour'.")
  })

  it('the Enhance line never carries the hook (no new speech), only the template and the reviewer', () => {
    const line = goodExampleForEnhance(example)
    expect(line).toBe("A motion ad. Reviewer: Love the 'pour'.")
    expect(line).not.toMatch(/hits different/)
    expect(goodExampleForEnhance({ ...example, comment: '' })).toBe('A motion ad.')
  })
})

/** A fake Supabase client: each table returns only rows matching every `.eq` / `.in` filter it was given. */
function fakeClient(tables: Record<string, Array<Record<string, unknown>>>, failOn?: string) {
  const calls: Array<{ table: string; eq: Array<[string, unknown]>; in: Array<[string, unknown[]]> }> = []
  const client = {
    from(table: string) {
      const call = { table, eq: [] as Array<[string, unknown]>, in: [] as Array<[string, unknown[]]> }
      calls.push(call)
      const run = () => {
        if (failOn === table) return { data: null, error: { message: 'boom' } }
        const rows = (tables[table] ?? []).filter((row) =>
          call.eq.every(([key, value]) => row[key] === value) && call.in.every(([key, values]) => values.includes(row[key])))
        return { data: rows, error: null }
      }
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (key: string, value: unknown) => { call.eq.push([key, value]); return builder },
        in: (key: string, values: unknown[]) => { call.in.push([key, values]); return builder },
        gte: () => builder,
        order: () => builder,
        limit: () => builder,
        then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(run()).then(resolve, reject),
      }
      return builder
    },
  }
  return { client: client as unknown as SupabaseClient, calls }
}

describe('loadAdGoodExamples', () => {
  const tables = {
    ad_reviews: [
      review({ id: 'r-a', ad_test_video_id: 'v-a', client_workspace_id: BRAND_A }),
      review({ id: 'r-b', ad_test_video_id: 'v-b', client_workspace_id: BRAND_B }),
    ] as Array<Record<string, unknown>>,
    ad_test_videos: [video('v-a', BRAND_A), video('v-b', BRAND_B)] as Array<Record<string, unknown>>,
  }

  it('no brand ever sees another brand’s examples: both reads are filtered on the brand', async () => {
    const a = fakeClient(tables)
    expect((await loadAdGoodExamples(a.client, BRAND_A, () => NOW)).map((example) => example.id)).toEqual(['r-a'])
    expect(a.calls.map((call) => [call.table, call.eq])).toEqual([
      ['ad_reviews', [['client_workspace_id', BRAND_A]]],
      ['ad_test_videos', [['client_workspace_id', BRAND_A]]],
    ])
    const b = fakeClient(tables)
    expect((await loadAdGoodExamples(b.client, BRAND_B, () => NOW)).map((example) => example.id)).toEqual(['r-b'])
    const none = fakeClient(tables)
    expect(await loadAdGoodExamples(none.client, 'ws-brand-c', () => NOW)).toEqual([])
  })

  it('a failed or thrown read gives no examples, and reads no videos when nothing was kept with a yes', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await loadAdGoodExamples(fakeClient(tables, 'ad_reviews').client, BRAND_A, () => NOW)).toEqual([])
    expect(await loadAdGoodExamples(fakeClient(tables, 'ad_test_videos').client, BRAND_A, () => NOW)).toEqual([])
    expect(await loadAdGoodExamples({} as SupabaseClient, BRAND_A, () => NOW)).toEqual([])
    const noKeep = fakeClient({ ...tables, ad_reviews: [review({ stop_scrolling: false })] as Array<Record<string, unknown>> })
    expect(await loadAdGoodExamples(noKeep.client, BRAND_A, () => NOW)).toEqual([])
    expect(noKeep.calls.map((call) => call.table)).toEqual(['ad_reviews'])
    log.mockRestore()
  })
})
