// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

const deleted = vi.hoisted(() => [] as string[])
vi.mock('@/lib/storage/upload-video', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/storage/upload-video')>()),
  deleteVideoFromStorage: async (path: string) => { deleted.push(path) },
}))

import { readStyledRequest, type StyledClip, type StyledRequest } from '../styled-request'
import { restoreMadeVideo } from '../styled-video-maker'
import { applyMadeEdit, editMadeVideo } from '../styled-video-remake'
import { styledVideoNotPostable } from '@/lib/content/styled-video'

const clip = (n: number): StyledClip => ({
  postUrl: `https://x.com/a/status/${n}`, platform: 'x', account: `@a${n}`, caption: '', storagePath: `clips/${n}.mp4`, storageProvider: 'supabase',
  width: 1920, height: 1080, hasAudio: true, window: { startSeconds: 0, endSeconds: 10 }, clean: { x: 0, y: 0, width: 1, height: 1 },
  focus: { x: 0.5, y: 0.5 }, croppedAround: [], shows: '', fitScore: 8, sourceKind: 'news', sensitive: false,
})
const made = (index: number, kind: 'video' | 'photo' | 'text') => ({ index, kind, url: `https://s/p${index}`, storagePath: `o/p${index}`, storageProvider: 'supabase', warnings: [] })

function request(): StyledRequest {
  return readStyledRequest({
    version: 1, format: 'carousel', stories: ['one', 'two'], hold: { videoPages: 3, cents: 165 }, draftPieceId: 'piece-1', approvedBy: 'person-1', subtitles: true,
    plan: {
      status: 'approved',
      pages: [
        { role: 'cover', headline: 'Cover', kind: 'video', useClipOfPage: 2 },
        { role: 'inside', story: 'one', headline: 'One', kind: 'video', clip: clip(1), alternates: [{ postUrl: 'https://x.com/b/status/9', platform: 'x', account: '@b9', caption: '' }] },
        { role: 'inside', story: 'two', headline: 'Two', kind: 'photo' },
        { role: 'end', headline: 'Follow us', kind: 'text' },
      ],
    },
    made: [made(0, 'video'), made(1, 'video'), made(2, 'photo'), made(3, 'text')],
  })!
}

describe('applyMadeEdit', () => {
  it("a page's words: that page alone is made again", () => {
    const done = applyMadeEdit(request(), { action: 'edit_made_page', index: 2, headline: 'Two, sharper' })
    if (!done.ok) throw new Error(done.error)
    expect(done.stage).toBe('making')
    expect(done.request.plan.pages[2].headline).toBe('Two, sharper')
    expect(done.request.made.map((m) => m.index)).toEqual([0, 1, 3])
  })

  it('no subtitles: every video page is made again, the others are kept', () => {
    const done = applyMadeEdit(request(), { action: 'remove_subtitles' })
    if (!done.ok) throw new Error(done.error)
    expect(done.request.subtitles).toBe(false)
    expect(done.request.made.map((m) => m.index)).toEqual([2, 3])
    const again = applyMadeEdit(done.request, { action: 'remove_subtitles' })
    expect(again).toMatchObject({ ok: false })
  })

  it("a clip: only one of the page's alternates, watched first (the hunt), the plan still approved", () => {
    const done = applyMadeEdit(request(), { action: 'swap_made_clip', index: 1, postUrl: 'https://x.com/b/status/9' })
    if (!done.ok) throw new Error(done.error)
    expect(done.stage).toBe('planning')
    expect(done.request.plan.status).toBe('approved')
    expect(done.request.plan.pages[1].swapTo?.postUrl).toBe('https://x.com/b/status/9')
    expect(done.request.made).toHaveLength(4) // dropped only once the new clip passes
    expect(applyMadeEdit(request(), { action: 'swap_made_clip', index: 1, postUrl: 'https://x.com/z/status/1' })).toMatchObject({ ok: false })
  })
})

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
      in: (col: string, vals: unknown[]) => { filters.push((r) => vals.includes(cell(r, col))); return chain },
      is: (col: string, val: unknown) => { filters.push((r) => (cell(r, col) ?? null) === val); return chain },
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => unknown) => resolve({ data: run(), error: null }),
    }
    return chain
  }
  return { from: (t: string) => query(t), storage: { from: () => ({ remove: async (paths: string[]) => { deleted.push(...paths); return {} } }) } }
}

function tables(review = 'approved', status = 'ready') {
  return {
    content_outputs: [{ id: 'piece-1', client_workspace_id: 'ws-1', review_status: review, content: { kind: 'styled_video', plan_status: 'made', styled_reel_id: 'reel-1' } }],
    editorial_reels: [{ id: 'reel-1', client_workspace_id: 'ws-1', status, chat_stage: 'making', content_output_id: 'piece-1', styled: request(), updated_at: 'v1' }],
  }
}

describe('editMadeVideo', () => {
  it('starts the change: the video is checked again (approval withdrawn) and only the touched page is made', async () => {
    const t = tables()
    const sent: string[] = []
    const done = await editMadeVideo(fake(t) as never, { pieceId: 'piece-1', workspaceId: 'ws-1', edit: { action: 'edit_made_page', index: 2, headline: 'New' }, dispatchMake: async (id) => sent.push(`make:${id}`), dispatchHunt: async (id) => sent.push(`hunt:${id}`) })
    expect(done.ok).toBe(true)
    expect(t.content_outputs[0]).toMatchObject({ review_status: 'pending_review', content: { plan_status: 'remaking' } })
    expect(t.editorial_reels[0]).toMatchObject({ status: 'queued', chat_stage: 'making' })
    expect((t.editorial_reels[0].styled as StyledRequest).made.map((m) => m.index)).toEqual([0, 1, 3])
    expect(sent).toEqual(['make:reel-1'])
  })

  it('a swap goes to the hunt first', async () => {
    const t = tables('pending_review')
    const sent: string[] = []
    await editMadeVideo(fake(t) as never, { pieceId: 'piece-1', workspaceId: 'ws-1', edit: { action: 'swap_made_clip', index: 1, postUrl: 'https://x.com/b/status/9' }, dispatchMake: async (id) => sent.push(`make:${id}`), dispatchHunt: async (id) => sent.push(`hunt:${id}`) })
    expect(t.editorial_reels[0]).toMatchObject({ status: 'queued', chat_stage: 'planning' })
    expect(t.content_outputs[0].content).toMatchObject({ plan_status: 'swapping' })
    expect(sent).toEqual(['hunt:reel-1'])
  })

  it('refuses a posted video, another workspace, and a video already changing', async () => {
    const run = (t: ReturnType<typeof tables>, workspaceId = 'ws-1') => editMadeVideo(fake(t) as never, { pieceId: 'piece-1', workspaceId, edit: { action: 'remove_subtitles' }, dispatchMake: async () => undefined, dispatchHunt: async () => undefined })
    expect(await run(tables('published'))).toMatchObject({ ok: false, status: 409 })
    expect(await run(tables(), 'ws-2')).toMatchObject({ ok: false, status: 404 })
    expect(await run(tables('pending_review', 'making'))).toMatchObject({ ok: false, status: 409 })
  })
})

describe('a change that cannot be made', () => {
  it('a finished photo page cannot swap in a clip (its video charge was given back)', () => {
    const r = request()
    const withAlt = { ...r, plan: { ...r.plan, pages: r.plan.pages.map((p, i) => (i === 2 ? { ...p, alternates: [{ postUrl: 'https://x.com/c/status/1', platform: 'x', account: '@c', caption: '' }] } : p)) } }
    expect(applyMadeEdit(withAlt, { action: 'swap_made_clip', index: 2, postUrl: 'https://x.com/c/status/1' })).toMatchObject({ ok: false })
  })

  it('a second change at the same moment loses and touches nothing', async () => {
    const t = tables()
    t.editorial_reels[0].updated_at = 'v2' // moved on since it was read
    const f = fake(t)
    const from = f.from
    let reelReads = 0
    f.from = (table: string) => {
      const q = from(table) as Record<string, unknown>
      if (table === 'editorial_reels' && reelReads++ === 0) {
        const maybe = q.maybeSingle as () => Promise<{ data: Row | null }>
        q.maybeSingle = async () => { const r = await maybe(); return { ...r, data: r.data ? { ...r.data, updated_at: 'v1' } : null } }
      }
      return q
    }
    const done = await editMadeVideo(f as never, { pieceId: 'piece-1', workspaceId: 'ws-1', edit: { action: 'remove_subtitles' }, dispatchMake: async () => undefined, dispatchHunt: async () => undefined })
    expect(done).toMatchObject({ ok: false, status: 409 })
    expect(t.content_outputs[0]).toMatchObject({ review_status: 'approved', content: { plan_status: 'made' } })
  })

  it('a failed change puts the video back whole: its plan, pages and approval; the new files go', async () => {
    const t = tables()
    await editMadeVideo(fake(t) as never, { pieceId: 'piece-1', workspaceId: 'ws-1', edit: { action: 'edit_made_page', index: 2, headline: 'New' }, dispatchMake: async () => undefined, dispatchHunt: async () => undefined })
    const changing = t.editorial_reels[0].styled as StyledRequest
    expect(changing.remakeRev).toBe(1)
    expect(changing.restore?.reviewStatus).toBe('approved')
    // The make step remade page 2 under a new name, then failed.
    t.editorial_reels[0].styled = { ...changing, made: [...changing.made, { ...made(2, 'photo'), storagePath: 'o/p2-r1' }] }
    t.editorial_reels[0].status = 'making'
    deleted.length = 0
    expect(await restoreMadeVideo(fake(t) as never, 'reel-1', 'piece-1', 'Your change could not be made.', { status: 'making' })).toBe(true)
    const back = t.editorial_reels[0].styled as StyledRequest
    expect(back.plan.pages[2].headline).toBe('Two')
    expect(back.made.map((m) => m.storagePath)).toEqual(['o/p0', 'o/p1', 'o/p2', 'o/p3'])
    expect(back.restore).toBeUndefined()
    // The rev only goes up: the next change never reuses a name the video still shows.
    expect(back.remakeRev).toBe(1)
    expect(deleted).toEqual(['o/p2-r1'])
    expect(t.editorial_reels[0]).toMatchObject({ status: 'ready' })
    expect(t.content_outputs[0]).toMatchObject({ review_status: 'approved', content: { plan_status: 'made' } })
  })

  it('a video being changed never posts', () => {
    expect(styledVideoNotPostable({ content: { kind: 'styled_video', format: 'reel', plan_status: 'remaking', seconds: 20 }, video_url: 'https://s/v.mp4', video_status: 'completed' })).toMatch(/being changed/)
  })
})

describe('ENG-1848 — several changes to a finished video, made in one remake', () => {
  it('two pages\' words and the subtitles off: one request, only those pages and the video pages made again', () => {
    const done = applyMadeEdit(request(), { action: 'made_changes', pages: [{ index: 0, headline: 'The week, sharper' }, { index: 2, headline: 'Two, sharper', body: 'More.' }], removeSubtitles: true })
    if (!done.ok) throw new Error(done.error)
    expect(done.stage).toBe('making')
    expect(done.request.plan.pages[0].headline).toBe('The week, sharper')
    expect(done.request.plan.pages[2]).toMatchObject({ headline: 'Two, sharper', body: 'More.' })
    expect(done.request.subtitles).toBe(false)
    // Pages 0 and 2 for their words, 1 for the subtitles (a video page): only the end card is kept.
    expect(done.request.made.map((m) => m.index)).toEqual([3])
  })

  it('one bad part refuses the whole batch, naming its page; an empty or repeated batch is refused', () => {
    expect(applyMadeEdit(request(), { action: 'made_changes', pages: [{ index: 2, headline: 'Fine' }, { index: 1, headline: 'x'.repeat(200) }] }))
      .toEqual({ ok: false, error: 'Page 2: A headline fits 140 characters.' })
    expect(applyMadeEdit(request(), { action: 'made_changes', pages: [{ index: 9, headline: 'Nope' }] })).toMatchObject({ ok: false, error: expect.stringMatching(/^Page 10:/) })
    expect(applyMadeEdit(request(), { action: 'made_changes', pages: [] })).toEqual({ ok: false, error: 'Change something first.' })
    expect(applyMadeEdit(request(), { action: 'made_changes', pages: [{ index: 2, headline: 'A' }, { index: 2, headline: 'B' }] })).toMatchObject({ ok: false })
    const noSubs = { ...request(), subtitles: false }
    expect(applyMadeEdit(noSubs, { action: 'made_changes', pages: [{ index: 2, headline: 'A' }], removeSubtitles: true })).toEqual({ ok: false, error: 'This video has no subtitles.' })
  })

  it('editMadeVideo: one write, one rev, one dispatch for the whole batch; a refused batch writes nothing', async () => {
    const t = tables()
    const sent: string[] = []
    const done = await editMadeVideo(fake(t) as never, { pieceId: 'piece-1', workspaceId: 'ws-1', edit: { action: 'made_changes', pages: [{ index: 0, headline: 'A' }, { index: 2, headline: 'B' }], removeSubtitles: true }, dispatchMake: async (id) => sent.push(`make:${id}`), dispatchHunt: async (id) => sent.push(`hunt:${id}`) })
    expect(done).toEqual({ ok: true, message: 'Making your changes. The updated video shows here in a minute or two.' })
    const changing = t.editorial_reels[0].styled as StyledRequest
    expect(changing.remakeRev).toBe(1)
    expect(changing.restore?.plan.pages[2].headline).toBe('Two')
    expect(changing.restore?.subtitles).toBe(true)
    expect(t.editorial_reels[0]).toMatchObject({ status: 'queued', chat_stage: 'making' })
    expect(t.content_outputs[0]).toMatchObject({ review_status: 'pending_review', content: { plan_status: 'remaking' } })
    expect(sent).toEqual(['make:reel-1'])

    const untouched = tables()
    const refused = await editMadeVideo(fake(untouched) as never, { pieceId: 'piece-1', workspaceId: 'ws-1', edit: { action: 'made_changes', pages: [{ index: 2, headline: 'B' }, { index: 1, headline: 'x'.repeat(200) }] }, dispatchMake: async () => undefined, dispatchHunt: async () => undefined })
    expect(refused).toMatchObject({ ok: false, status: 422 })
    expect(untouched.editorial_reels[0]).toMatchObject({ status: 'ready', updated_at: 'v1' })
    expect(untouched.content_outputs[0]).toMatchObject({ review_status: 'approved', content: { plan_status: 'made' } })
  })

  it('a failed batch puts every part back: words and subtitles', async () => {
    const t = tables()
    await editMadeVideo(fake(t) as never, { pieceId: 'piece-1', workspaceId: 'ws-1', edit: { action: 'made_changes', pages: [{ index: 0, headline: 'A' }, { index: 2, headline: 'B' }], removeSubtitles: true }, dispatchMake: async () => undefined, dispatchHunt: async () => undefined })
    t.editorial_reels[0].status = 'making'
    expect(await restoreMadeVideo(fake(t) as never, 'reel-1', 'piece-1', 'Your change could not be made.', { status: 'making' })).toBe(true)
    const back = t.editorial_reels[0].styled as StyledRequest
    expect(back.plan.pages.map((p) => p.headline)).toEqual(['Cover', 'One', 'Two', 'Follow us'])
    expect(back.subtitles).toBe(true)
    expect(back.made.map((m) => m.index)).toEqual([0, 1, 2, 3])
  })
})
