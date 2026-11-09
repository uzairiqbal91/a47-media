/**
 * @vitest-environment node
 *
 * One uncopied clip, four link reads at once, and a gallery copy overlapping a link read.
 * The download is stubbed and slow. No provider is called.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getGenerationLink, LINK_STILL_COPYING } from '@/lib/mcp/b2c-media-links'
import { storeReachableProviderVideos } from '@/lib/mcp/gallery/store-video'
import { createServiceClient } from '@/lib/supabase/server'

const { downloadAndUploadVideo } = vi.hoisted(() => ({ downloadAndUploadVideo: vi.fn() }))

vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))
vi.mock('@/lib/storage/upload-video', () => ({
  downloadAndUploadVideo,
  deleteVideoFromStorage: vi.fn(),
}))
vi.mock('@/lib/agent/media-bridge', () => ({
  syncGenerationFeedRow: vi.fn(async () => undefined),
}))
vi.mock('@/lib/ai/byteplus-library', () => ({
  releaseVirtualPortraits: vi.fn(async () => undefined),
}))

const PUBLISHER = '33333333-3333-4333-8333-333333333333'
const VIDEO = '22222222-2222-4222-8222-222222222222'
const PROVIDER = 'https://ark.tos.volces.com/clip.mp4?X-Tos-Expires=86400'
const STORED = `https://proj.supabase.co/storage/v1/object/public/ai_videos/${PUBLISHER}/${VIDEO}.mp4`

type Row = Record<string, unknown> & { id: string }

function memoryClient(initial: Row) {
  let row: Row = { ...initial }
  const client = {
    from: () => {
      const filters: Record<string, unknown> = {}
      let payload: Record<string, unknown> | null = null
      const matches = () => Object.entries(filters).every(([key, value]) => row[key] === value)
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.update = (next: Record<string, unknown>) => {
        payload = next
        return b
      }
      b.eq = (col: string, value: unknown) => {
        filters[col] = value
        return b
      }
      b.is = (col: string, value: unknown) => {
        filters[col] = value
        return b
      }
      b.or = () => b
      const apply = () => {
        if (!payload || !matches()) return false
        row = { ...row, ...payload }
        return true
      }
      b.maybeSingle = async () => {
        const applied = apply()
        if (!applied && !matches()) return { data: null, error: null }
        return { data: { ...row }, error: null }
      }
      b.then = (resolve: (value: unknown) => unknown) => {
        apply()
        return Promise.resolve(resolve({ data: null, error: null }))
      }
      return b
    },
    storage: {
      from: () => ({
        createSignedUrls: async () => ({ data: [], error: null }),
      }),
    },
  }
  return client
}

function pendingRow(): Row {
  return {
    id: VIDEO,
    publisher_id: PUBLISHER,
    status: 'completed',
    provider_video_url: PROVIDER,
    video_url: PROVIDER,
    reupload_status: 'pending',
    storage_path: null,
    storage_provider: null,
    completed_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    created_at: new Date().toISOString(),
    error_message: null,
    client_workspace_id: null,
    options: null,
    account_index: null,
    model: 'seedance',
    provider: 'byteplus',
  }
}

const storedUpload = {
  ok: true as const,
  videoUrl: STORED,
  storagePath: `${PUBLISHER}/${VIDEO}.mp4`,
  storageProvider: 'supabase' as const,
  fileSizeBytes: 1000,
}

function hostLeak(value: unknown): boolean {
  return /volces|bytepluses|byteplus/i.test(JSON.stringify(value))
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'
  process.env.STUDIO_SIGNED_PLAYBACK = '0'
  vi.mocked(createServiceClient).mockImplementation(async () => memoryClient(pendingRow()) as never)
})

afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.STUDIO_SIGNED_PLAYBACK
})

describe('concurrent video copy', () => {
  it('four link reads upload once and none return the provider host', async () => {
    const client = memoryClient(pendingRow())
    vi.mocked(createServiceClient).mockResolvedValue(client as never)
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let uploads = 0
    downloadAndUploadVideo.mockImplementation(async () => {
      uploads += 1
      await gate
      return storedUpload
    })

    const replies: Awaited<ReturnType<typeof getGenerationLink>>[] = []
    const timeout = setTimeout(release, 3000)
    const results = await Promise.all(Array.from({ length: 4 }, () => (
      getGenerationLink(PUBLISHER, { kind: 'video', id: VIDEO }).then((result) => {
        replies.push(result)
        if (replies.length === 3) release()
        return result
      })
    )))
    clearTimeout(timeout)

    const proof = {
      uploads,
      replies: results.map((result) => ({
        text: result.text,
        src: result.item?.src ?? null,
      })),
    }
    console.log(`CONCURRENT_LINK_PROOF ${JSON.stringify(proof)}`)

    expect(uploads).toBe(1)
    expect(results).toHaveLength(4)
    const ready = results.filter((result) => result.text.includes(STORED))
    const waiting = results.filter((result) => result.text === LINK_STILL_COPYING)
    expect(ready).toHaveLength(1)
    expect(waiting).toHaveLength(3)
    expect(ready[0].item?.src).toBe(STORED)
    for (const result of results) {
      expect(hostLeak(result)).toBe(false)
      expect(JSON.stringify(result)).not.toContain(PROVIDER)
    }
    for (const result of waiting) expect(result.item?.src).toBeUndefined()
  })

  it('a gallery copy and a link read share one download', async () => {
    const client = memoryClient(pendingRow())
    vi.mocked(createServiceClient).mockResolvedValue(client as never)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, {
      status: 206,
      headers: { 'content-type': 'video/mp4' },
    })))
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let uploads = 0
    downloadAndUploadVideo.mockImplementation(async () => {
      uploads += 1
      await gate
      return storedUpload
    })

    const done = <T>(work: Promise<T>) => work.then((result) => {
      release()
      return result
    })
    const gallery = done(storeReachableProviderVideos(client as never, PUBLISHER, [{
      id: VIDEO,
      type: 'video',
      status: 'completed',
      mediaUrl: PROVIDER,
    }]))
    const link = done(getGenerationLink(PUBLISHER, { kind: 'video', id: VIDEO }))
    const timeout = setTimeout(release, 3000)
    const settled = await Promise.all([gallery, link])
    clearTimeout(timeout)

    expect(uploads).toBe(1)
    expect(hostLeak(settled)).toBe(false)
    expect(JSON.stringify(settled)).not.toContain(PROVIDER)
  })
})
