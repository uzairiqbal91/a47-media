import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let serviceClient: { client: unknown; removed: string[][]; lists: string[] }
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: async () => serviceClient.client }))

import { GET } from './route'
import { CANVA_EXPORT_BUCKET } from '@/lib/content/canva-export-storage'

const SECRET = 'cron-sekret'
const DAY = 24 * 60 * 60 * 1000

function makeServiceClient() {
  const now = Date.now()
  const removed: string[][] = []
  const lists: string[] = []
  const client = {
    storage: {
      from: (bucket: string) => {
        expect(bucket).toBe(CANVA_EXPORT_BUCKET)
        return {
          list: async (folder: string) => {
            lists.push(folder)
            if (folder === '') return { data: [{ name: 'workspace-1' }], error: null }
            if (folder === 'workspace-1') return { data: [{ name: 'content-outputs' }], error: null }
            if (folder === 'workspace-1/content-outputs') return { data: [{ name: 'output-1' }], error: null }
            if (folder === 'workspace-1/content-outputs/output-1') return { data: [{ name: 'render-variants' }], error: null }
            if (folder === 'workspace-1/content-outputs/output-1/render-variants') return { data: [{ name: 'variant-1' }], error: null }
            if (folder === 'workspace-1/content-outputs/output-1/render-variants/variant-1') {
              return {
                data: [
                  { name: 'old.pptx', created_at: new Date(now - 8 * DAY).toISOString() },
                  { name: 'fresh.pptx', created_at: new Date(now - 1 * DAY).toISOString() },
                ],
                error: null,
              }
            }
            return { data: [], error: null }
          },
          remove: async (paths: string[]) => {
            removed.push(paths)
            return { error: null }
          },
        }
      },
    },
  }
  return { client, removed, lists }
}

function req(authHeader: string | null) {
  return { headers: { get: (h: string) => (h === 'authorization' ? authHeader : null) } } as never
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = SECRET
  serviceClient = makeServiceClient()
})

afterEach(() => {
  delete process.env.CRON_SECRET
  delete process.env.CONTENT_EXPORTS_CLEANUP_SCAN_MAX
})

describe('GET content-exports-cleanup', () => {
  it('rejects requests without the cron bearer', async () => {
    const response = await GET(req(null))
    expect(response.status).toBe(401)
    expect(serviceClient.lists).toHaveLength(0)
    expect(serviceClient.removed).toHaveLength(0)
  })

  it('deletes expired exports and keeps fresh exports', async () => {
    const response = await GET(req(`Bearer ${SECRET}`))
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({ scanned: 2, deleted: 1, ttlDays: 7 })
    expect(serviceClient.removed.flat()).toEqual([
      'workspace-1/content-outputs/output-1/render-variants/variant-1/old.pptx',
    ])
  })

  it('stops scanning when the configured entry budget is reached', async () => {
    process.env.CONTENT_EXPORTS_CLEANUP_SCAN_MAX = '5'
    const response = await GET(req(`Bearer ${SECRET}`))
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      scanned: 0,
      inspectedEntries: 5,
      deleted: 0,
      ttlDays: 7,
    })
    expect(serviceClient.removed).toHaveLength(0)
  })
})
