/**
 * ENG-622 — empty-queue ticks must not issue no-op UPDATEs (pg_stat_statements tax),
 * and DashScope retry must not rewrite already-terminal `failed` rows when no fresh URL exists.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { pollWanJob, downloadAndUploadVideo, syncGenerationFeedRow, createServiceClient } = vi.hoisted(
  () => ({
    pollWanJob: vi.fn(),
    downloadAndUploadVideo: vi.fn(),
    syncGenerationFeedRow: vi.fn(),
    createServiceClient: vi.fn(),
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
      b.order = () => b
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
          return { data: [], error: null }
        })
      }
      b.maybeSingle = async () => {
        record()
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
})
