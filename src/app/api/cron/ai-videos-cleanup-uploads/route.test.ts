/**
 * ENG-1361 — the uploads cleanup must keep files a saved Power Studio canvas still points at,
 * keep deleting old unused uploads, and delete nothing when the canvases can't be read.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

let serviceClient: { client: unknown; removed: string[] }
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: async () => serviceClient.client }))

import { GET } from './route'

const SECRET = 'cron-sekret'
const DAY = 24 * 60 * 60 * 1000
const HOST = 'https://proj.supabase.co/storage/v1/object'

interface Opts {
  canvases?: Array<{ id: string; graph_state: unknown }>
  canvasError?: string
}

function makeServiceClient(opts: Opts = {}) {
  const removed: string[] = []
  const now = Date.now()
  const canvases = opts.canvases ?? []
  const client = {
    from: (table: string) => {
      expect(table).toBe('power_studio_projects')
      const query = {
        select: () => query,
        order: () => query,
        range: async (from: number, to: number) =>
          opts.canvasError
            ? { data: null, error: { message: opts.canvasError } }
            : { data: canvases.slice(from, to + 1), error: null },
      }
      return query
    },
    storage: {
      from: (bucket: string) => {
        expect(bucket).toBe('ai_videos')
        return {
          list: async (folder: string) => {
            if (folder === '') return { data: [{ name: 'u1' }, { name: '.emptyFolderPlaceholder' }], error: null }
            if (folder === 'u1/uploads') {
              return {
                data: [
                  { name: 'canvas-old.png', created_at: new Date(now - 30 * DAY).toISOString() },
                  { name: 'unused-old.png', created_at: new Date(now - 30 * DAY).toISOString() },
                  { name: 'fresh.png', created_at: new Date(now - 1 * DAY).toISOString() },
                ],
                error: null,
              }
            }
            return { data: [], error: null }
          },
          remove: async (paths: string[]) => {
            removed.push(...paths)
            return { error: null }
          },
        }
      },
    },
  }
  return { client, removed }
}

function cronRequest() {
  return new Request('http://localhost/api/cron/ai-videos-cleanup-uploads', {
    headers: { authorization: `Bearer ${SECRET}` },
  }) as never
}

const canvasWithUpload = {
  id: 'p1',
  graph_state: {
    version: 1,
    nodes: [{ id: 'n1', data: { previewUrl: `${HOST}/public/ai_videos/u1/uploads/canvas-old.png` } }],
    edges: [],
  },
}

describe('ai-videos-cleanup-uploads cron', () => {
  beforeEach(() => {
    vi.stubEnv('CRON_SECRET', SECRET)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('rejects a request without the cron secret', async () => {
    serviceClient = makeServiceClient()
    const res = await GET(new Request('http://localhost/x') as never)
    expect(res.status).toBe(401)
    expect(serviceClient.removed).toEqual([])
  })

  it('keeps an old upload a saved canvas uses and deletes an old unused one', async () => {
    serviceClient = makeServiceClient({ canvases: [canvasWithUpload] })
    const res = await GET(cronRequest())
    expect(res.status).toBe(200)
    expect(serviceClient.removed).toEqual(['u1/uploads/unused-old.png'])
    expect(await res.json()).toMatchObject({ scanned: 3, deleted: 1, keptForCanvas: 1 })
  })

  it('deletes the old upload again once no canvas uses it', async () => {
    serviceClient = makeServiceClient({ canvases: [] })
    await GET(cronRequest())
    expect(serviceClient.removed.sort()).toEqual(['u1/uploads/canvas-old.png', 'u1/uploads/unused-old.png'])
  })

  it('reads every page of canvases', async () => {
    const filler = Array.from({ length: 50 }, (_, i) => ({ id: `f${i}`, graph_state: { nodes: [] } }))
    serviceClient = makeServiceClient({ canvases: [...filler, canvasWithUpload] })
    await GET(cronRequest())
    expect(serviceClient.removed).toEqual(['u1/uploads/unused-old.png'])
  })

  it('deletes nothing when the canvases cannot be read', async () => {
    serviceClient = makeServiceClient({ canvasError: 'db down' })
    const res = await GET(cronRequest())
    expect(res.status).toBe(500)
    expect(serviceClient.removed).toEqual([])
  })
})
