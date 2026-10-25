// @vitest-environment node
/**
 * ENG-1667 (Andre, 25 Oct) — a morning reel story's video carousel of its one clip follows the reel's
 * rule. The 25 Oct sequence on A47 social posts: the reel offered "Make it a video carousel", a person
 * approved the plan and then the carousel, and the piece was saved `factual_unverified` (its only
 * source the creator's own post), so the slot could never post it.
 */
import { describe, expect, it } from 'vitest'

import { sourcesGateReason } from '@/lib/content/publish-sources'
import { reelCarouselAtSlot } from '@/lib/editorial/video-carousel-swap'

import { morningReelCarouselClass } from '../morning-reel-carousel-class'

type Row = Record<string, unknown>

function cell(r: Row, col: string): unknown {
  const [base, key] = col.split('->>')
  if (key === undefined) return r[base]
  const v = (r[base] as Record<string, unknown> | null | undefined)?.[key]
  return v == null ? null : String(v)
}

function fakeService(tables: Record<string, Row[]>, failing: ReadonlySet<string> = new Set()) {
  const query = (table: string) => {
    const filters: Array<(r: Row) => boolean> = []
    const result = () => (failing.has(table) ? { data: null, error: { message: 'down' } } : { data: (tables[table] ?? []).filter((r) => filters.every((f) => f(r))), error: null })
    const chain: Record<string, unknown> = {
      select: () => chain,
      eq: (col: string, val: unknown) => { filters.push((r) => cell(r, col) === val); return chain },
      not: (col: string) => { filters.push((r) => r[col] != null); return chain },
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => { const { data, error } = result(); return { data: data?.[0] ?? null, error } },
      then: (resolve: (v: unknown) => unknown) => resolve(result()),
    }
    return chain
  }
  return { from: (table: string) => query(table) } as never
}

const POST = { url: 'https://www.instagram.com/p/DezkCi_scAh/', title: '', source_name: '@eusimonahapciuc' }
const row = { id: 'reel-1', client_workspace_id: 'ws-1', chat_request: { story: 'Getting lost in Dubai Mall', postUrl: POST.url, morningItemId: 'item-1' } }
const item = { id: 'item-1', client_workspace_id: 'ws-1', format: 'clip_reel', format_delivered: 'clip_reel', content_output_id: 'reel-piece', material: { video_carousel: { styled_reel_id: 'reel-1', started_at: '2026-10-25T04:42:04Z' } } }
const reelPiece = { id: 'reel-piece', client_workspace_id: 'ws-1', content_class: 'creative', review_status: 'approved' }

describe('morningReelCarouselClass', () => {
  it('creative when both ends name each other and the reel is creative', async () => {
    expect(await morningReelCarouselClass(fakeService({ daily_plan_items: [item], content_outputs: [reelPiece] }), row)).toEqual({ klass: 'creative', readFailed: false })
  })

  it('a reel piece not made yet, or one with no class recorded: creative', async () => {
    expect(await morningReelCarouselClass(fakeService({ daily_plan_items: [{ ...item, content_output_id: null }], content_outputs: [] }), row)).toEqual({ klass: 'creative', readFailed: false })
    expect(await morningReelCarouselClass(fakeService({ daily_plan_items: [item], content_outputs: [{ ...reelPiece, content_class: null }] }), row)).toEqual({ klass: 'creative', readFailed: false })
  })

  it('a reel of any other class lends nothing (review of #2042)', async () => {
    for (const content_class of ['factual', 'factual_unverified', 'pasted_video']) {
      expect(await morningReelCarouselClass(fakeService({ daily_plan_items: [item], content_outputs: [{ ...reelPiece, content_class }] }), row)).toEqual({ klass: null, readFailed: false })
    }
  })

  it('never from the request alone, and null on any read failure', async () => {
    const tables = { daily_plan_items: [item], content_outputs: [reelPiece] }
    const none = { klass: null, readFailed: false }
    expect(await morningReelCarouselClass(fakeService(tables), { ...row, chat_request: null })).toEqual(none)
    expect(await morningReelCarouselClass(fakeService(tables), { ...row, chat_request: { morningItemId: 42 } })).toEqual(none)
    expect(await morningReelCarouselClass(fakeService(tables), { ...row, id: 'reel-other' })).toEqual(none)
    expect(await morningReelCarouselClass(fakeService(tables), { ...row, client_workspace_id: 'ws-2' })).toEqual(none)
    expect(await morningReelCarouselClass(fakeService(tables, new Set(['daily_plan_items'])), row)).toEqual({ klass: null, readFailed: true })
    expect(await morningReelCarouselClass(fakeService(tables, new Set(['content_outputs'])), row)).toEqual({ klass: null, readFailed: true })
  })
})

describe('the 25 Oct sequence: approved carousel → may publish → the slot posts it instead of the reel', () => {
  it('as creative it passes the sources gate with only the creator\'s post; as factual_unverified it never did', async () => {
    const { klass } = await morningReelCarouselClass(fakeService({ daily_plan_items: [item], content_outputs: [reelPiece] }), row)
    expect(sourcesGateReason({ content_class: klass, sources: [POST] } as never)).toBeNull()
    expect(sourcesGateReason({ content_class: 'factual_unverified', sources: [POST] } as never)).toBeTruthy()
  })

  it('the slot chooses the approved carousel over the reel', async () => {
    const carousel = { id: 'carousel-piece', client_workspace_id: 'ws-1', review_status: 'approved', reviewed_by: 'person-1', video_status: 'completed', content_class: 'creative', content: { kind: 'styled_video', styled_reel_id: 'reel-1', format: 'carousel', plan_status: 'made' } }
    const slot = await reelCarouselAtSlot(fakeService({ content_outputs: [carousel, reelPiece] }), 'ws-1', item)
    expect(slot).toEqual({ replacement: 'carousel-piece', ownApproved: true })
  })
})
