/**
 * ENG-622 — empty-queue ticks must not issue no-op UPDATEs (pg_stat_statements tax),
 * and DashScope retry must not rewrite already-terminal `failed` rows when no fresh URL exists.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { pollWanJob, downloadAndUploadVideo, syncGenerationFeedRow, createServiceClient, releaseVirtualPortraits, notePortraitReleaseTry } = vi.hoisted(
  () => ({
    pollWanJob: vi.fn(),
    downloadAndUploadVideo: vi.fn(),
    syncGenerationFeedRow: vi.fn(),
    createServiceClient: vi.fn(),
    releaseVirtualPortraits: vi.fn(),
    notePortraitReleaseTry: vi.fn(),
  }),
)

vi.mock('@/lib/supabase/server', () => ({ createServiceClient }))
vi.mock('@/lib/storage/upload-video', () => ({
  downloadAndUploadVideo,
  deleteVideoFromStorage: vi.fn(),
}))
vi.mock('@/lib/ai/ai-video-providers', () => ({
  isAllowedVideoUrl: () => true,
}))
vi.mock('@/lib/ai/dashscope-video-provider', () => ({ pollWanJob }))
vi.mock('@/lib/agent/media-bridge', () => ({ syncGenerationFeedRow }))
vi.mock('@/lib/ai/byteplus-library', () => ({ releaseVirtualPortraits, notePortraitReleaseTry, PORTRAIT_RELEASE_RETRY_MS: 30 * 60 * 1000 }))

import { GET } from './route'

const SECRET = 'cron-sekret'

type Op = { op: 'select' | 'update'; filters: Record<string, unknown>; payload?: unknown }

function makeClient(opts: {
  staleIds?: string[]
  expired?: Array<{ id: string; publisher_id: string; client_workspace_id: string | null }>
  pending?: Array<{
    id: string
    publisher_id: string
    provider_video_url: string
    credit_cost: number
    completed_at: string
    client_workspace_id: string | null
  }>
  failedDashscope?: Array<{
    id: string
    publisher_id: string
    external_task_id: string
    credit_cost: number
  }>
  /** ENG-1497: the pending claim succeeds, and the adopt re-read sees this row. */
  claim?: boolean
  stored?: Record<string, unknown> | null
  /** ENG-1688: failed or cancelled videos still holding virtual portraits. */
  endedPortraits?: Array<{ id: string; publisher_id: string; options: unknown; account_index: number | null }>
}) {
  const ops: Op[] = []

  const client = {
    from: (_table: string) => {
      const state: {
        mode: 'select' | 'update'
        filters: Record<string, unknown>
        payload?: unknown
        columns?: string
      } = { mode: 'select', filters: {} }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {}
      const record = () => {
        ops.push({
          op: state.mode,
          filters: { ...state.filters },
          payload: state.payload,
        })
      }

      b.select = (cols: string) => {
        state.columns = cols
        return b
      }
      b.update = (payload: unknown) => {
        state.mode = 'update'
        state.payload = payload
        return b
      }
      b.eq = (col: string, val: unknown) => {
        state.filters[col] = val
        return b
      }
      b.lt = (col: string, val: unknown) => {
        state.filters[`lt:${col}`] = val
        return b
      }
      b.gt = (col: string, val: unknown) => {
        state.filters[`gt:${col}`] = val
        return b
      }
      b.not = (col: string, op: string, val: unknown) => {
        state.filters[`not:${col}`] = [op, val]
        return b
      }
      b.in = (col: string, val: unknown) => {
        state.filters[`in:${col}`] = val
        return b
      }
      // ENG-793 (#1092): the held-virtual-portrait sweep filters on `options @> {...}`.
      b.contains = (col: string, val: unknown) => {
        state.filters[`contains:${col}`] = val
        return b
      }
      b.or = (filter: string) => {
        state.filters.or = filter
        return b
      }
      b.order = (col: string, options?: unknown) => {
        state.filters.order = [col, options]
        return b
      }
      b.limit = (n: number) => {
        state.filters.limit = n
        // Terminal for SELECT chains that end at .limit()
        return Promise.resolve().then(() => {
          record()
          const status = state.filters.reupload_status
          const inStatus = state.filters['in:reupload_status'] as string[] | undefined
          if (state.mode === 'select' && inStatus?.includes('pending')) {
            const hasWork =
              (opts.staleIds?.length ?? 0) > 0 ||
              (opts.expired?.length ?? 0) > 0 ||
              (opts.pending?.length ?? 0) > 0
            return { data: hasWork ? [{ id: 'probe' }] : [], error: null }
          }
          if (state.mode === 'select' && status === 'uploading') {
            return { data: (opts.staleIds ?? []).map((id) => ({ id })), error: null }
          }
          if (state.mode === 'select' && status === 'pending' && state.filters['lt:completed_at']) {
            return { data: opts.expired ?? [], error: null }
          }
          if (state.mode === 'select' && status === 'pending' && state.filters.limit === n) {
            // Pending batch (has order+limit, no completed_at lt on this path after probe)
            // Distinguish: expired probe has lt:completed_at; pending batch does not after we
            // already handled expired above. Pending batch includes publisher_id in columns.
            if (state.columns?.includes('provider_video_url')) {
              return { data: opts.pending ?? [], error: null }
            }
            return { data: opts.expired ?? [], error: null }
          }
          if (state.mode === 'select' && status === 'failed') {
            return { data: opts.failedDashscope ?? [], error: null }
          }
          const inRowStatus = state.filters['in:status'] as string[] | undefined
          if (state.mode === 'select' && inRowStatus?.includes('failed') && state.filters['contains:options']) {
            return { data: opts.endedPortraits ?? [], error: null }
          }
          return { data: [], error: null }
        })
      }
      b.maybeSingle = async () => {
        record()
        const next = (state.payload as { reupload_status?: string } | undefined)?.reupload_status
        if (opts.claim && state.mode === 'update' && (next === 'uploading' || next === 'completed')) {
          return { data: { id: state.filters.id }, error: null }
        }
        if (opts.claim && state.mode === 'select' && state.columns?.includes('provider_video_url')) {
          return { data: opts.stored ?? null, error: null }
        }
        return { data: null, error: null }
      }
      b.then = (resolve: (v: unknown) => unknown) => {
        // UPDATE ... .select() and SELECT without limit resolve via thenable
        record()
        if (state.mode === 'update') {
          return Promise.resolve(resolve({ data: [], error: null }))
        }
        return Promise.resolve(resolve({ data: [], error: null }))
      }
      return b
    },
  }

  return { client, ops }
}

function req(auth: string | null) {
  return new NextRequest('http://localhost/api/cron/ai-video-reupload', {
    headers: auth ? { authorization: auth } : {},
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = SECRET
  pollWanJob.mockResolvedValue({ status: 'failed' })
  downloadAndUploadVideo.mockResolvedValue({ ok: false, reason: 'unused' })
  syncGenerationFeedRow.mockResolvedValue(undefined)
  releaseVirtualPortraits.mockResolvedValue(undefined)
  notePortraitReleaseTry.mockResolvedValue(undefined)
})

afterEach(() => {
  delete process.env.CRON_SECRET
})

describe('GET ai-video-reupload (ENG-622)', () => {
  it('issues no UPDATEs when the queue is empty', async () => {
    const { client, ops } = makeClient({})
    createServiceClient.mockResolvedValue(client)

    const res = await GET(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({ ok: true, processed: 0, skipped_idle: true })

    expect(ops.filter((o) => o.op === 'update')).toEqual([])
    // ENG-624: two existence probes (active reupload + DashScope retry), then exit
    expect(ops.filter((o) => o.op === 'select').length).toBe(2)
    expect(ops.every((o) => o.filters.limit === 1 || o.op === 'update')).toBe(true)
  })

  it('does not rewrite failed DashScope rows when poll returns no fresh URL', async () => {
    const { client, ops } = makeClient({
      pending: [
        {
          id: 'pending-1',
          publisher_id: 'u1',
          provider_video_url: 'https://cdn.example/v.mp4',
          credit_cost: 1,
          completed_at: new Date().toISOString(),
          client_workspace_id: null,
        },
      ],
      failedDashscope: [
        {
          id: 'failed-1',
          publisher_id: 'u1',
          external_task_id: 'task-1',
          credit_cost: 1,
        },
      ],
    })
    createServiceClient.mockResolvedValue(client)
    // Pending row gets claimed then fails download so we still reach retry section
    downloadAndUploadVideo.mockResolvedValue({ ok: false, reason: 'cdn gone' })
    pollWanJob.mockResolvedValue({ status: 'failed' })

    const res = await GET(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(200)
    expect(pollWanJob).toHaveBeenCalledWith('task-1')

    const failedRewrites = ops.filter(
      (o) =>
        o.op === 'update' &&
        (o.payload as { reupload_status?: string } | undefined)?.reupload_status === 'failed' &&
        o.filters.id === 'failed-1',
    )
    expect(failedRewrites).toEqual([])

    // Must not claim failed→uploading either when there is no URL
    const claims = ops.filter(
      (o) =>
        o.op === 'update' &&
        (o.payload as { reupload_status?: string } | undefined)?.reupload_status === 'uploading' &&
        o.filters.id === 'failed-1',
    )
    expect(claims).toEqual([])
  })

  it('ENG-1688: releases the portraits of a failed or cancelled video on its own account', async () => {
    const failedOptions = { virtualPortraitRelease: 'pending', references: [{ url: 'asset://Asset-1' }] }
    const cancelledOptions = { virtualPortraitRelease: 'pending', references: [{ url: 'asset://Asset-2' }] }
    const { client, ops } = makeClient({
      pending: [
        {
          id: 'pending-1',
          publisher_id: 'u1',
          provider_video_url: 'https://cdn.example/v.mp4',
          credit_cost: 1,
          completed_at: new Date().toISOString(),
          client_workspace_id: null,
        },
      ],
      endedPortraits: [
        { id: 'failed-1', publisher_id: 'u1', options: failedOptions, account_index: 1 },
        { id: 'cancelled-1', publisher_id: 'u2', options: cancelledOptions, account_index: null },
      ],
    })
    createServiceClient.mockResolvedValue(client)
    downloadAndUploadVideo.mockResolvedValue({ ok: false, reason: 'cdn gone' })

    const res = await GET(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(200)
    expect(releaseVirtualPortraits).toHaveBeenCalledWith(client, 'u1', 'failed-1', failedOptions, 1)
    expect(releaseVirtualPortraits).toHaveBeenCalledWith(client, 'u2', 'cancelled-1', cancelledOptions, 0)
    const sweep = ops.find((o) => o.op === 'select' && Array.isArray(o.filters['in:status']))
    expect(sweep?.filters).toMatchObject({
      'in:status': ['failed', 'cancelled'],
      'contains:options': { virtualPortraitRelease: 'pending' },
      limit: 5,
    })
  })

  it('ENG-1688: both release sweeps take the oldest attempt first, and a throw is recorded as an attempt', async () => {
    const stuck = { virtualPortraitRelease: 'pending', references: [{ url: 'asset://Asset-9' }] }
    const { client, ops } = makeClient({
      pending: [
        {
          id: 'pending-1',
          publisher_id: 'u1',
          provider_video_url: 'https://cdn.example/v.mp4',
          credit_cost: 1,
          completed_at: new Date().toISOString(),
          client_workspace_id: null,
        },
      ],
      endedPortraits: [{ id: 'failed-9', publisher_id: 'u1', options: stuck, account_index: 0 }],
    })
    createServiceClient.mockResolvedValue(client)
    downloadAndUploadVideo.mockResolvedValue({ ok: false, reason: 'cdn gone' })
    releaseVirtualPortraits.mockRejectedValueOnce(new Error('database down'))

    const res = await GET(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(200)
    const sweeps = ops.filter((o) => o.op === 'select' && o.filters['contains:options'])
    expect(sweeps).toHaveLength(2)
    const before = Date.now()
    for (const sweep of sweeps) {
      expect(sweep.filters.order).toEqual(['options->>virtualPortraitReleaseTriedAt', { ascending: true, nullsFirst: true }])
      // A release that could not finish waits 30 minutes before the sweep tries it again.
      const match = /^options->>virtualPortraitReleaseTriedAt\.is\.null,options->>virtualPortraitReleaseTriedAt\.lt\.(.+)$/.exec(String(sweep.filters.or))
      expect(match).not.toBeNull()
      const cutoffAgo = before - Date.parse(match![1])
      expect(cutoffAgo).toBeGreaterThanOrEqual(30 * 60 * 1000 - 60_000)
      expect(cutoffAgo).toBeLessThanOrEqual(30 * 60 * 1000 + 60_000)
    }
    expect(notePortraitReleaseTry).toHaveBeenCalledExactlyOnceWith(client, 'u1', 'failed-9', stuck)
  })

  describe('ENG-1497: a clip another request already stored', () => {
    const pending = [
      {
        id: 'vid-1',
        publisher_id: 'u1',
        provider_video_url: 'https://cdn.example/v.mp4',
        credit_cost: 1,
        completed_at: new Date().toISOString(),
        client_workspace_id: null,
      },
    ]
    const storedUrl = 'https://x.supabase.co/storage/v1/object/public/ai_videos/u1/vid-1.mp4'
    const uploaded = {
      ok: true,
      videoUrl: storedUrl,
      storagePath: 'u1/vid-1.mp4',
      storageProvider: 'supabase',
      fileSizeBytes: 10,
    }
    // What the real upload does when a file is already at the row's path.
    const alreadyStored = async (params: { replaceExisting?: () => Promise<boolean> }) => {
      if (params.replaceExisting && (await params.replaceExisting())) return uploaded
      throw new Error('The resource already exists')
    }
    const updatesOf = (ops: Op[]) =>
      ops.filter((o) => o.op === 'update' && o.filters.id === 'vid-1')
    const statusOf = (o: Op) => (o.payload as { reupload_status?: string }).reupload_status

    it('finishes the claim as completed instead of retrying it every minute', async () => {
      const { client, ops } = makeClient({
        pending,
        claim: true,
        stored: {
          storage_path: 'u1/vid-1.mp4',
          video_url: storedUrl,
          provider_video_url: 'https://cdn.example/v.mp4',
          reupload_status: 'uploading',
          reupload_completed_at: null,
        },
      })
      createServiceClient.mockResolvedValue(client)
      downloadAndUploadVideo.mockImplementation(alreadyStored)

      const res = await GET(req(`Bearer ${SECRET}`))
      expect(res.status).toBe(200)
      await expect(res.json()).resolves.toMatchObject({ processed: 1, failed: 0 })

      const updates = updatesOf(ops)
      expect(updates.map(statusOf)).toEqual(['uploading', 'completed'])
      expect(updates[1].filters.reupload_status).toBe('uploading')
    })

    it('adopts a save another request already finished without touching the row', async () => {
      const { client, ops } = makeClient({
        pending,
        claim: true,
        stored: {
          storage_path: 'u1/vid-1.mp4',
          video_url: storedUrl,
          provider_video_url: 'https://cdn.example/v.mp4',
          reupload_status: 'completed',
          reupload_completed_at: '2026-10-20T10:29:14.626Z',
        },
      })
      createServiceClient.mockResolvedValue(client)
      downloadAndUploadVideo.mockImplementation(alreadyStored)

      const res = await GET(req(`Bearer ${SECRET}`))
      await expect(res.json()).resolves.toMatchObject({ processed: 1, failed: 0 })

      expect(updatesOf(ops).map(statusOf)).toEqual(['uploading'])
    })

    it('replaces a leftover file the row does not play', async () => {
      const { client, ops } = makeClient({ pending, claim: true, stored: { storage_path: null } })
      createServiceClient.mockResolvedValue(client)
      downloadAndUploadVideo.mockImplementation(alreadyStored)

      const res = await GET(req(`Bearer ${SECRET}`))
      await expect(res.json()).resolves.toMatchObject({ failed: 0 })

      expect(downloadAndUploadVideo).toHaveBeenCalledTimes(1)
      expect(updatesOf(ops).map(statusOf)).toEqual(['uploading', 'completed'])
    })

    it('puts the clip back only while it still holds the claim', async () => {
      const { client, ops } = makeClient({ pending, claim: true, stored: null })
      createServiceClient.mockResolvedValue(client)
      downloadAndUploadVideo.mockRejectedValue(new Error('storage down'))

      const res = await GET(req(`Bearer ${SECRET}`))
      await expect(res.json()).resolves.toMatchObject({ processed: 0, failed: 1 })

      const reset = updatesOf(ops).filter((o) => statusOf(o) === 'pending')
      expect(reset).toHaveLength(1)
      expect(reset[0].filters.reupload_status).toBe('uploading')
    })

    it('does not adopt a row whose file is not this clip\'s own path', async () => {
      const { client, ops } = makeClient({
        pending,
        claim: true,
        stored: {
          storage_path: 'someone-else/vid-1.mp4',
          video_url: 'https://x.supabase.co/storage/v1/object/public/ai_videos/someone-else/vid-1.mp4',
          provider_video_url: 'https://cdn.example/v.mp4',
          reupload_status: 'uploading',
        },
      })
      createServiceClient.mockResolvedValue(client)
      downloadAndUploadVideo.mockImplementation(async (params: { replaceExisting?: () => Promise<boolean> }) => {
        // Not adopted, so the leftover would be replaced; the replacement fails here.
        expect(await params.replaceExisting?.()).toBe(true)
        throw new Error('storage down')
      })

      await GET(req(`Bearer ${SECRET}`))

      expect(updatesOf(ops).map(statusOf)).toEqual(['uploading', 'pending'])
    })
  })
})

