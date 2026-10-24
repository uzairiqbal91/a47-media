// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { applyPlanEdit } from '../styled-plan-edit'
import { readStyledRequest, type StyledClip, type StyledRequest } from '../styled-request'

const clip = (n: number): StyledClip => ({
  postUrl: `https://x.com/a/status/${n}`, platform: 'x', account: `@a${n}`, caption: '', storagePath: `clips/${n}.mp4`, storageProvider: 'supabase',
  width: 1920, height: 1080, hasAudio: true, window: { startSeconds: 0, endSeconds: 10 }, clean: { x: 0, y: 0, width: 1, height: 1 },
  focus: { x: 0.5, y: 0.5 }, croppedAround: [], shows: '', fitScore: 8, sourceKind: 'news', sensitive: false,
})
const alt = (n: number) => ({ postUrl: `https://x.com/b/status/${n}`, platform: 'x', account: `@b${n}`, caption: '' })

function plan(): StyledRequest {
  return readStyledRequest({
    version: 1, format: 'carousel', stories: ['one', 'two'], hold: { videoPages: 3, cents: 165 }, draftPieceId: 'p1',
    plan: {
      status: 'ready',
      pages: [
        { role: 'cover', headline: 'Cover', kind: 'video', useClipOfPage: 2 },
        { role: 'inside', story: 'one', headline: 'One', body: 'Body one', kind: 'video', clip: clip(1), alternates: [alt(1), alt(2)] },
        { role: 'inside', story: 'two', headline: 'Two', kind: 'video', clip: clip(2) },
        { role: 'end', headline: 'Follow us', kind: 'text' },
      ],
    },
  })!
}

describe('applyPlanEdit', () => {
  it('ENG-1279 — a photo cover takes a remaining story\'s checked photo, never the removed one\'s or an unchecked one', () => {
    const photo = (n: number) => ({ url: `https://news/${n}.jpg`, sourceUrl: `https://news/${n}`, shows: `Photo ${n}` })
    const photos = readStyledRequest({
      version: 1, format: 'carousel', stories: ['one', 'two', 'three'], hold: { videoPages: 1, cents: 55 }, draftPieceId: 'p1',
      plan: { status: 'ready', pages: [
        { role: 'cover', headline: 'Cover', kind: 'photo', photo: photo(1) },
        { role: 'inside', story: 'one', headline: 'One', kind: 'photo', photo: photo(1) },
        { role: 'inside', story: 'two', headline: 'Two', kind: 'text', photoNote: 'None shows it.' },
        { role: 'inside', story: 'three', headline: 'Three', kind: 'photo', photo: photo(3) },
        { role: 'end', headline: 'Follow us', kind: 'text' },
      ] },
    })!
    const done = applyPlanEdit(photos, { action: 'remove_page', index: 1 })
    if (!done.ok) throw new Error(done.error)
    expect(done.request.plan.pages[0]).toMatchObject({ role: 'cover', kind: 'photo', photo: photo(3) })
    const last = applyPlanEdit(done.request, { action: 'remove_page', index: 2 }) // "Three", now page 2
    if (!last.ok) throw new Error(last.error)
    expect(last.request.plan.pages[0]).toMatchObject({ kind: 'text', photo: undefined, photoNote: expect.stringMatching(/no story has a checked photo/i) })
  })

  it('edits a page\'s words, within the limits', () => {
    const done = applyPlanEdit(plan(), { action: 'edit_page', index: 1, headline: '  New one ', body: 'New body' })
    expect(done.ok && done.request.plan.pages[1]).toMatchObject({ headline: 'New one', body: 'New body' })
    expect(applyPlanEdit(plan(), { action: 'edit_page', index: 1, headline: '' })).toMatchObject({ ok: false })
    expect(applyPlanEdit(plan(), { action: 'edit_page', index: 1, headline: 'x'.repeat(141) })).toMatchObject({ ok: false })
    expect(applyPlanEdit(plan(), { action: 'edit_page', index: 9, headline: 'x' })).toMatchObject({ ok: false })
  })

  it('ENG-1602 — a page whose clip shows its own words may have no headline; others still need one', () => {
    const own = plan()
    own.plan.pages[2] = { ...own.plan.pages[2], clip: { ...clip(2), textBands: [{ top: 0, bottom: 0.42 }] } }
    // The cover borrows page 3's clip, so it shows that clip's own headline card too.
    own.plan.pages[0] = { ...own.plan.pages[0], useClipOfPage: 3 }
    const cover = applyPlanEdit(own, { action: 'edit_page', index: 0, headline: '  ' })
    expect(cover.ok && cover.request.plan.pages[0].headline).toBe('')
    expect(applyPlanEdit(own, { action: 'edit_page', index: 2, headline: '' })).toMatchObject({ ok: true })
    // Page 2's clip shows no words of its own: it keeps needing one.
    expect(applyPlanEdit(own, { action: 'edit_page', index: 1, headline: '' })).toMatchObject({ ok: false, error: 'A page needs a headline.' })
    const graphics = plan()
    graphics.plan.pages[1] = { ...graphics.plan.pages[1], clip: { ...clip(1), graphics: true } }
    expect(applyPlanEdit(graphics, { action: 'edit_page', index: 1, headline: '' })).toMatchObject({ ok: true })
    // A headline card shown only outside this page's part of the clip (a one-video carousel's other moment) does not count.
    const timed = plan()
    timed.plan.pages[1] = { ...timed.plan.pages[1], clip: { ...clip(1), window: { startSeconds: 20, endSeconds: 25 }, textBands: [{ top: 0, bottom: 0.4, from: 0, to: 3 }] } }
    expect(applyPlanEdit(timed, { action: 'edit_page', index: 1, headline: '' })).toMatchObject({ ok: false })
    timed.plan.pages[1] = { ...timed.plan.pages[1], clip: { ...timed.plan.pages[1].clip!, window: { startSeconds: 1, endSeconds: 6 } } }
    expect(applyPlanEdit(timed, { action: 'edit_page', index: 1, headline: '' })).toMatchObject({ ok: true })
  })

  it('removes a story page, frees its clip, and points the cover at the next page with a clip', () => {
    const done = applyPlanEdit(plan(), { action: 'remove_page', index: 1 })
    if (!done.ok) throw new Error(done.error)
    expect(done.request.plan.pages.map((p) => p.headline)).toEqual(['Cover', 'Two', 'Follow us'])
    expect(done.request.plan.pages[0].useClipOfPage).toBe(2)
    expect(done.freed.map((c) => c.storagePath)).toEqual(['clips/1.mp4'])
  })

  it('keeps at least one story, and never removes the cover or the end card', () => {
    const once = applyPlanEdit(plan(), { action: 'remove_page', index: 2 })
    if (!once.ok) throw new Error(once.error)
    expect(applyPlanEdit(once.request, { action: 'remove_page', index: 1 })).toMatchObject({ ok: false })
    expect(applyPlanEdit(plan(), { action: 'remove_page', index: 0 })).toMatchObject({ ok: false })
    expect(applyPlanEdit(plan(), { action: 'remove_page', index: 3 })).toMatchObject({ ok: false })
  })

  it('a swap takes only one of the page\'s own alternates, and sends the plan back to be checked', () => {
    const done = applyPlanEdit(plan(), { action: 'swap_clip', index: 1, postUrl: alt(2).postUrl })
    expect(done).toMatchObject({ ok: true, rehunt: true })
    expect(done.ok && done.request.plan.pages[1].swapTo?.postUrl).toBe(alt(2).postUrl)
    expect(done.ok && done.request.plan.pages[1].clip?.postUrl).toBe(clip(1).postUrl) // kept until the new one passes
    expect(applyPlanEdit(plan(), { action: 'swap_clip', index: 1, postUrl: 'https://x.com/c/status/9' })).toMatchObject({ ok: false })
    expect(applyPlanEdit(plan(), { action: 'swap_clip', index: 0, postUrl: alt(1).postUrl })).toMatchObject({ ok: false })
  })
})

// ── The sweep and dead plans ────────────────────────────────────────────────────────────────────

type Row = Record<string, unknown>
function fake(tables: Record<string, Row[]>) {
  const query = (table: string) => {
    const filters: Array<(r: Row) => boolean> = []
    let patch: Row | null = null
    const cell = (r: Row, col: string) => {
      const [base, key] = col.split('->>')
      if (key === undefined) return r[base]
      const v = (r[base] as Row | null | undefined)?.[key]
      return v == null ? null : String(v)
    }
    const run = () => {
      const hit = (tables[table] ?? []).filter((r) => filters.every((f) => f(r)))
      if (patch) for (const r of hit) Object.assign(r, patch)
      return hit
    }
    const chain: Record<string, unknown> = {
      select: () => chain,
      update: (p: Row) => { patch = p; return chain },
      eq: (col: string, val: unknown) => { filters.push((r) => cell(r, col) === val); return chain },
      is: (col: string, val: unknown) => { filters.push((r) => (cell(r, col) ?? null) === val); return chain },
      in: (col: string, vals: unknown[]) => { filters.push((r) => vals.includes(cell(r, col))); return chain },
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => unknown) => resolve({ data: run(), error: null }),
    }
    return chain
  }
  return { from: (t: string) => query(t) }
}

describe('a plan that stopped', () => {
  it('a swap whose slot died shows the plan again, the pick refused with a note', async () => {
    const { recoverStalledSwap } = await import('../styled-video-planner')
    const swapping = applyPlanEdit(plan(), { action: 'swap_clip', index: 1, postUrl: alt(2).postUrl })
    if (!swapping.ok) throw new Error(swapping.error)
    const styled = { ...swapping.request, plan: { ...swapping.request.plan, status: 'hunting' } }
    const t = {
      editorial_reels: [{ id: 'r1', status: 'making', chat_stage: 'planning', updated_at: 'v1', styled }],
      content_outputs: [{ id: 'p1', review_status: 'draft', content: { kind: 'styled_video', plan_status: 'swapping' } }],
    }
    expect(await recoverStalledSwap(fake(t) as never, t.editorial_reels[0])).toBe(true)
    const row = t.editorial_reels[0] as Row & { styled: StyledRequest }
    expect(row).toMatchObject({ status: 'queued', chat_stage: 'plan_ready' })
    expect(row.styled.plan.status).toBe('ready')
    expect(row.styled.plan.pages[1].swapTo).toBeUndefined()
    expect(row.styled.plan.pages[1].swapNote).toMatch(/took too long/)
    expect(row.styled.plan.pages[1].clip?.postUrl).toBe(clip(1).postUrl)
    expect(t.content_outputs[0].content).toMatchObject({ plan_status: 'awaiting_approval' })
  })

  it('a plan that was never shown is not recovered (the sweep fails it)', async () => {
    const { recoverStalledSwap } = await import('../styled-video-planner')
    const fresh = { ...plan(), draftPieceId: undefined, plan: { ...plan().plan, status: 'hunting' as const } }
    expect(await recoverStalledSwap(fake({ editorial_reels: [] }) as never, { id: 'r1', status: 'making', updated_at: 'v1', styled: fresh })).toBe(false)
  })

  it('an ended plan leaves the review queue with its reason', async () => {
    const { closeDraftPiece } = await import('../styled-video-planner')
    const t = { content_outputs: [{ id: 'p1', review_status: 'draft', content: { kind: 'styled_video', plan_status: 'awaiting_approval' } }] }
    await closeDraftPiece(fake(t) as never, 'p1', 'expired', 'It expired.')
    expect(t.content_outputs[0]).toMatchObject({ review_status: 'rejected', rejection_reason: 'It expired.', content: { plan_status: 'expired', plan_error: 'It expired.', plan_rev: 1 } })
  })

  it('ENG-1360 — an ended plan stops reading "processing"; a finished video is left alone', async () => {
    const { closeDraftPiece } = await import('../styled-video-planner')
    const t = { content_outputs: [
      { id: 'p1', review_status: 'draft', video_status: 'processing', content: { kind: 'styled_video', plan_status: 'awaiting_approval' } },
      { id: 'p2', review_status: 'draft', video_status: 'completed', content: { kind: 'styled_video', plan_status: 'made' } },
    ] }
    await closeDraftPiece(fake(t) as never, 'p1', 'expired', 'It expired.')
    await closeDraftPiece(fake(t) as never, 'p2', 'failed', 'It failed.')
    expect(t.content_outputs[0]).toMatchObject({ video_status: 'failed' })
    expect(t.content_outputs[1]).toMatchObject({ video_status: 'completed' })
  })

  it('ENG-1360 — the sweep heals drafts closed before that, and only those', async () => {
    const { healClosedDraftPieces } = await import('../styled-video-planner')
    const t = { content_outputs: [
      { id: 'stuck', review_status: 'rejected', video_status: 'processing', content: { plan_status: 'expired' } },
      { id: 'waiting', review_status: 'draft', video_status: 'processing', content: { plan_status: 'awaiting_approval' } },
      { id: 'making', review_status: 'rejected', video_status: 'processing', content: { plan_status: 'approved' } },
    ] }
    expect(await healClosedDraftPieces(fake(t) as never)).toBe(1)
    expect(t.content_outputs.map((r) => r.video_status)).toEqual(['failed', 'processing', 'processing'])
  })
})

describe('ENG-1297 — a slide removed from a one-video carousel (review of #1686)', () => {
  it('never frees the video file the other slides (and the whole-video record) still use', () => {
    const shared = (start: number) => ({ ...clip(1), window: { startSeconds: start, endSeconds: start + 8 } })
    const request = readStyledRequest({
      version: 1, format: 'carousel', stories: [], hold: { videoPages: 3, cents: 165 }, draftPieceId: 'p1',
      moments: { url: 'https://x.com/a/status/1', slides: 3, base: shared(0), subtitles: [] },
      plan: { status: 'ready', pages: [
        { role: 'cover', headline: 'Hook', kind: 'video', clip: shared(2) },
        { role: 'inside', headline: 'Two', kind: 'video', clip: shared(10) },
        { role: 'inside', headline: 'Three', kind: 'video', clip: shared(20) },
      ] },
    })!
    const done = applyPlanEdit(request, { action: 'remove_page', index: 2 })
    expect(done.ok && done.freed).toEqual([])
    expect(done.ok && done.request.plan.pages).toHaveLength(2)
    // A page with a file of its own still frees it.
    const own = applyPlanEdit(plan(), { action: 'remove_page', index: 1 })
    expect(own.ok && own.freed.map((c) => c.storagePath)).toEqual(['clips/1.mp4'])
  })
})
