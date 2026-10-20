// @vitest-environment node
/**
 * ENG-1341 (Andre, 16 Oct) — the hunt of a highlight reel of one short pasted video: the video was
 * watched and kept whole; the storyboard picks its strongest moments (inside the operator's limit) and
 * the plan has ONE reel page joining them in the order they happen.
 */
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ file: '', pick: vi.fn() }))
vi.mock('@/lib/editorial/never-repost', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/editorial/never-repost')>()),
  loadNeverRepostKeys: vi.fn(async () => new Set<string>()),
}))
vi.mock('../chat-reel', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../chat-reel')>()),
  chatBrandFitBrief: vi.fn(async () => ({})),
}))
vi.mock('../chat-reel-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../chat-reel-store')>()),
  refundChatReel: vi.fn(async () => undefined),
  tellChatVideoFailed: vi.fn(async () => undefined),
}))
vi.mock('../prepare-reel', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../prepare-reel')>()),
  fetchKeptSource: vi.fn(async () => ({ path: m.file })),
}))
vi.mock('../reel-subtitles', () => ({ transcribeReelWindow: vi.fn(async () => ({ ok: true, words: [{ text: 'Hello.', start: 1, end: 2 }], costs: [] })) }))
vi.mock('../styled-moments', async (importOriginal) => ({ ...(await importOriginal<typeof import('../styled-moments')>()), pickStoryMoments: m.pick }))
vi.mock('../styled-clean-area', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../styled-clean-area')>()),
  findCleanArea: vi.fn(async () => null),
}))
vi.mock('../video-kit-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../video-kit-store')>()),
  resolveVideoKit: vi.fn(async () => null),
}))

import { huntStyledClips } from '../styled-video-planner'

const X = 'https://x.com/cb_doge/status/2110915288296575280'
const REEL = '7b1f0c2e-1341-4d1e-9c55-0d9a8c1e2f30'
const base = { postUrl: X, platform: 'x', account: '@cb_doge', caption: '', storagePath: 'u/base.mp4', storageProvider: 'supabase', width: 1280, height: 720, hasAudio: true, window: { startSeconds: 0, endSeconds: 120 }, clean: { x: 0, y: 0, width: 1, height: 1 }, focus: { x: 0.5, y: 0.5 }, croppedAround: [], shows: '', fitScore: 1, sourceKind: 'official', sensitive: false }

function db() {
  const row = {
    id: REEL, client_workspace_id: 'ws-1', requested_by: 'user-1', conversation_id: 'conv-1', chat_charge: null, cost_refs: [], chat_request: { taskId: 'task-1' },
    styled: {
      version: 1, format: 'reel', stories: [], pastedUrls: [X], findVideo: 'highlights', subtitles: true, styleName: null, styleRef: 'preset:clean', draftPieceId: 'piece-1',
      hold: { videoPages: 1, cents: 55 },
      moments: { url: X, slides: 5, subtitles: [], seconds: 120, base, highlight: { maxSeconds: 45 }, postText: 'The Roadster event' },
      plan: { status: 'hunting', pages: [{ role: 'reel', story: 'highlights', sources: [{ url: X, title: '', source_name: '@cb_doge' }], headline: '', body: '', clipMoment: '', kind: 'video', moreClips: [], alternates: [], flags: { sensitive: false, fanUpload: false } }], dropped: [] },
      made: [],
    },
  }
  const updates: Array<Record<string, unknown>> = []
  const chain: Record<string, unknown> = {}
  const self = () => chain
  for (const name of ['select', 'eq', 'is', 'in', 'neq', 'order', 'limit', 'insert', 'upsert', 'delete', 'not', 'gte', 'lte', 'match']) chain[name] = self
  chain.update = (patch: Record<string, unknown>) => { updates.push(patch); return chain }
  chain.maybeSingle = async () => ({ data: row, error: null })
  chain.single = async () => ({ data: row, error: null })
  chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
  return { client: { from: () => chain, storage: { from: () => ({ remove: async () => ({ data: null, error: null }) }) } } as never, updates }
}

beforeEach(async () => {
  const dir = await mkdtemp(join(tmpdir(), 'highlight-hunt-'))
  m.file = join(dir, 'whole.mp4')
  await writeFile(m.file, Buffer.alloc(1024))
  m.pick.mockReset()
})

describe('ENG-1341 — the hunt of a short video\'s highlight reel', () => {
  it('picks highlights inside the limit and saves ONE reel page joining them in video order, with the reel\'s words', async () => {
    m.pick.mockResolvedValue({
      moments: [{ startSeconds: 4, endSeconds: 12, headline: '', body: '', shows: 'The reveal' }, { startSeconds: 40, endSeconds: 50, headline: '', body: '', shows: 'The lift-off' }, { startSeconds: 90, endSeconds: 98, shows: 'The crowd', headline: '', body: '' }],
      words: { headline: 'The Roadster flies', body: 'Three moments from the event.' },
    })
    const { client, updates } = db()
    await huntStyledClips(client, REEL, {})
    expect(m.pick).toHaveBeenCalledWith(expect.objectContaining({ highlight: { maxSeconds: 45 } }))
    const saved = updates.map((u) => u.styled as { plan?: { status: string; pages: Array<Record<string, unknown>> } } | undefined).filter(Boolean).at(-1)
    expect(saved?.plan?.status).toBe('ready')
    expect(saved?.plan?.pages).toHaveLength(1)
    const page = saved!.plan!.pages[0] as { role: string; headline: string; body: string; clip: { window: unknown; storagePath: string }; moreClips: Array<{ window: unknown; storagePath: string }> }
    expect(page).toMatchObject({ role: 'reel', headline: 'The Roadster flies', body: 'Three moments from the event.', clipMoment: 'The reveal · The lift-off · The crowd' })
    expect([page.clip, ...page.moreClips].map((c) => c.window)).toEqual([{ startSeconds: 4, endSeconds: 12 }, { startSeconds: 40, endSeconds: 50 }, { startSeconds: 90, endSeconds: 98 }])
    expect([page.clip, ...page.moreClips].every((c) => c.storagePath === 'u/base.mp4')).toBe(true)
  })

  it('too few highlights: failed plainly, nothing made', async () => {
    m.pick.mockResolvedValue({ failed: 'the video could not be cut into 3 moments (only 2 of the 3 moments were inside the video, in order and without overlap)' })
    const { client, updates } = db()
    await huntStyledClips(client, REEL, {})
    expect(updates.find((u) => u.status === 'failed')).toMatchObject({ error: expect.stringContaining('could not be cut into highlights') })
  })
})
