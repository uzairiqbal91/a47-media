/**
 * What POST /api/ai-videos writes into `ai_video_generations.options`.
 *
 * The row's `options` is not an internal detail: `GET /api/ai-videos` selects `*` and strips
 * only `account_index`/`provider`, so every key here is returned to the browser, and
 * `DELETE /api/ai-videos/[id]` walks it to reclaim uploads. That makes the stored object the
 * subject of two opposite failures — a secret that must never appear in it, and media URLs that
 * must always appear in it — neither of which any status-code assertion can see.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const USER_ID = 'user-1'
const OWN = (name: string) =>
  `https://projectref.supabase.co/storage/v1/object/public/ai_videos/${USER_ID}/uploads/${name}`

const { state, mockCreateServiceClient } = vi.hoisted(() => {
  // byteplus-accounts parses ARK_API_KEYS into a module-level `keys` array at import time, and
  // an empty roster makes every submit fall through to "all accounts full" — so this has to be
  // set before the route's import graph is evaluated, not in beforeEach.
  process.env.ARK_API_KEYS = 'ark-key-1'
  return {
    state: { inserted: [] as Array<Record<string, unknown>>, mediaRequests: [] as Array<Record<string, unknown>>, submitted: [] as unknown[] },
    mockCreateServiceClient: vi.fn(),
  }
})

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: USER_ID } } }) },
  }),
  createServiceClient: mockCreateServiceClient,
}))

vi.mock('@/lib/storage/upload-video', () => ({
  deleteVideoFromStorage: vi.fn(),
  uploadVideoToStorage: vi.fn(),
}))

vi.mock('@/lib/ai/ai-video-providers', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  submitSeedanceJob: vi.fn(async (_p: unknown, opts: unknown) => { state.submitted.push(opts); return 'task-1' }),
  submitSeedance2Job: vi.fn(async (_m: unknown, _p: unknown, opts: unknown) => { state.submitted.push(opts); return 'task-2' }),
}))

vi.mock('@/lib/ai/gemini-video-provider', () => ({
  generateGeminiVideo: vi.fn(async () => ({ videoUrl: 'https://gemini.test/out.mp4', outputSeconds: 10 })),
  reconcileGeminiCredit: vi.fn(async () => undefined),
}))

vi.mock('@/lib/ai/dashscope-video-provider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  submitWanJob: vi.fn(async (_model: unknown, _input: unknown, opts: unknown) => {
    state.submitted.push(opts)
    return 'wan-task-1'
  }),
}))

import { POST } from './route'

function serviceClient() {
  const countChain = {
    eq: () => countChain,
    in: () => Promise.resolve({ count: 0 }),
    gte: () => Promise.resolve({ count: 0 }),
    neq: () => countChain,
    not: () => countChain,
    then: (resolve: (v: { count: number }) => unknown) => resolve({ count: 0 }),
  }
  return {
    from(table: string) {
      return {
        select(_cols: string, opts?: { count?: string; head?: boolean }) {
          if (opts?.head) return countChain
          const chain = {
            eq: () => chain,
            in: () => chain,
            not: () => chain,
            gte: () => chain,
            lt: () => Promise.resolve({ data: [] }),
            single: () => Promise.resolve({ data: null }),
            then: (resolve: (v: { data: unknown[]; error: null }) => unknown) => resolve({ data: [], error: null }),
          }
          return chain
        },
        insert(rows: Record<string, unknown> | Array<Record<string, unknown>>) {
          if (table === 'media_generation_requests') {
            const request = { ...(rows as Record<string, unknown>), id: 'media-request-1' }
            state.mediaRequests.push(request)
            return { select: () => ({ single: () => Promise.resolve({ data: request, error: null }) }) }
          }
          const generationRows = rows as Array<Record<string, unknown>>
          const withIds = generationRows.map((r, i) => ({ ...r, id: `row-${i}` }))
          state.inserted.push(...withIds)
          return { select: () => Promise.resolve({ data: withIds.map(r => ({ id: r.id })), error: null }) }
        },
        update() {
          const chain = { eq: () => Promise.resolve({ error: null }), in: () => Promise.resolve({ error: null }) }
          return chain
        },
      }
    },
    rpc: async () => ({ error: null }),
    storage: { from: () => ({ remove: async () => ({ error: null }) }) },
  }
}

function request(body: Record<string, unknown>) {
  return new NextRequest('http://localhost/api/ai-videos', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: 'A newsroom establishing shot', ...body }),
  })
}

async function storedOptions(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const response = await POST(request(body))
  expect(response.status).toBeLessThan(400)
  expect(state.inserted).toHaveLength(1)
  return state.inserted[0].options as Record<string, unknown>
}

describe('POST /api/ai-videos persisted options', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    process.env.NEXT_PUBLIC_SITE_URL = 'https://app.test'
    process.env.BYTEPLUS_WEBHOOK_SECRET = 'byteplus-shared-secret'
    process.env.ARK_API_KEYS = 'ark-key-1'
    // Above 0, or the provider queue admits nothing and the row 202s before any submit.
    process.env.MAX_GLOBAL_CONCURRENT_JOBS = '10'
    state.inserted.length = 0
    state.mediaRequests.length = 0
    state.submitted.length = 0
    mockCreateServiceClient.mockReset()
    mockCreateServiceClient.mockImplementation(async () => serviceClient())
  })

  it.each(['seedance-1-5', 'seedance-2-0'])(
    'never stores the shared webhook secret on a %s row',
    async (model) => {
      const options = await storedOptions({ model, options: {} })

      // The list endpoint hands `options` back to the browser, and the byteplus webhook
      // authenticates on this token alone — it resolves the row from the request body with no
      // ownership check — so one stored callbackUrl lets any signed-in user complete, fail or
      // refund another user's in-flight generation.
      expect(options.callbackUrl).toBeUndefined()
      expect(JSON.stringify(options)).not.toContain('byteplus-shared-secret')
    },
  )

  it('still tells BytePlus where to call back', async () => {
    // Dropping it from the ROW must not drop it from the SUBMIT: without a callback the job can
    // only ever finish via the poll cron.
    await storedOptions({ model: 'seedance-2-0', options: {} })

    expect(state.submitted).toHaveLength(1)
    expect((state.submitted[0] as Record<string, unknown>).callbackUrl)
      .toBe('https://app.test/api/webhook/byteplus-video?token=byteplus-shared-secret')
  })

  it('persists validated reference-video duration as estimate metadata', async () => {
    const options = await storedOptions({
      model: 'seedance-2-0-mini',
      options: {
        resolution: '720p',
        references: [{
          type: 'video',
          role: 'reference_video',
          url: OWN('reference.mp4'),
          durationSec: 8.25,
        }],
      },
    })

    expect(options.references).toEqual([{
      type: 'video',
      role: 'reference_video',
      url: OWN('reference.mp4'),
      durationSec: 8.25,
    }])
  })

  it('persists every Gemini media input the dispatch reads', async () => {
    const options = await storedOptions({
      model: 'gemini-omni-flash',
      options: { firstFrameUrl: OWN('first.png'), referenceUrls: [OWN('ref.png')] },
    })

    // A field that reaches the provider but not the row is an upload DELETE can never reclaim
    // and a Try Again that silently degrades to pure text-to-video.
    expect(options.firstFrameUrl).toBe(OWN('first.png'))
    expect(options.referenceUrls).toEqual([OWN('ref.png')])
  })

  it('stores the strict-frame ratio that actually went to the provider', async () => {
    const options = await storedOptions({
      model: 'seedance-2-5',
      options: {
        ratio: '9:16',
        references: [
          { type: 'image', role: 'first_frame', url: OWN('first.png') },
          { type: 'image', role: 'last_frame', url: OWN('last.png') },
        ],
      },
    })

    // BytePlus rejects an explicit ratio on a frame-pinned request, so `adaptive` is what gets
    // submitted. Persisting the caller's 9:16 would make the row describe a request that was
    // never sent — the history badge renders options.ratio verbatim and Try Again prefills it.
    expect(options.ratio).toBe('adaptive')
    expect((state.submitted[0] as Record<string, unknown>).ratio).toBe('adaptive')
  })

  it('keeps the caller ratio when no frame is pinned', async () => {
    const options = await storedOptions({
      model: 'seedance-2-5',
      options: {
        ratio: '9:16',
        references: [{ type: 'image', role: 'reference_image', url: OWN('ref.png') }],
      },
    })

    expect(options.ratio).toBe('9:16')
    expect((state.submitted[0] as Record<string, unknown>).ratio).toBe('9:16')
  })

  it('persists the same image alias the ownership guard checked', async () => {
    const options = await storedOptions({
      model: 'wan2.7-i2v',
      options: { imgUrl: OWN('checked.png'), img_url: 'https://attacker.example/probe.jpg' },
    })

    // Validation resolved the alias first-truthy-wins while persistence resolved it
    // last-write-wins, so `img_url` — never ownership-checked — is what buildWanInput submitted.
    expect(options.imgUrl).toBe(OWN('checked.png'))
    expect(JSON.stringify(options)).not.toContain('attacker.example')
  })

  it('clamps a crafted WAN 3.0 T2V duration to 15 seconds before persistence and submission', async () => {
    const options = await storedOptions({
      model: 'wan3.0-t2v',
      options: { duration: 30, resolution: '1080P' },
    })

    expect(options.duration).toBe(15)
    expect(options.resolution).toBe('1080P')
    expect(state.submitted).toEqual([expect.objectContaining({ duration: 15, resolution: '1080P' })])
  })

  it('clamps a crafted WAN 3.0 R2V duration to its 10-second ceiling', async () => {
    const options = await storedOptions({
      model: 'wan3.0-r2v',
      options: {
        duration: 30,
        resolution: '720P',
        media: [{ type: 'image', url: OWN('reference.png') }],
      },
    })

    expect(options.duration).toBe(10)
    expect(state.submitted).toEqual([expect.objectContaining({ duration: 10, resolution: '720P' })])
  })
})
