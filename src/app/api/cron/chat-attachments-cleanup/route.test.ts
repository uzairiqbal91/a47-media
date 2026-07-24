/**
 * U1 — the transient-attachment cleanup cron: CRON_SECRET auth, the workspace-folder scan, and
 * age-based deletion (KTD5 — Supabase Storage has no native TTL, so this job IS the expiry).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

let serviceClient: { client: unknown; removed: string[][]; lists: string[] }
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: async () => serviceClient.client }))

import { GET } from './route'
import { TRANSIENT_ATTACHMENT_BUCKET } from '@/lib/workspace/workspace-references'

const SECRET = 'cron-sekret'
const HOUR = 60 * 60 * 1000

function makeServiceClient() {
  const removed: string[][] = []
  const lists: string[] = []
  const now = Date.now()
  const client = {
    storage: {
      from: (bucket: string) => {
        expect(bucket).toBe(TRANSIENT_ATTACHMENT_BUCKET)
        return {
          list: async (folder: string) => {
            lists.push(folder)
            if (folder === '') {
              return {
                data: [
                  { name: 'ws-1' }, // a workspace folder
                  { name: 'ws-2' },
                  { name: '.emptyFolderPlaceholder' }, // not a folder
                ],
                error: null,
              }
            }
            if (folder === 'ws-1') {
              return {
                data: [
                  { name: 'old.png', created_at: new Date(now - 48 * HOUR).toISOString() },
                  { name: 'fresh.png', created_at: new Date(now - 1 * HOUR).toISOString() },
                ],
                error: null,
              }
            }
            return { data: [{ name: 'ancient.jpg', created_at: new Date(now - 96 * HOUR).toISOString() }], error: null }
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
})

describe('GET chat-attachments-cleanup', () => {
  it('401 with a missing bearer → nothing listed or removed', async () => {
    const res = await GET(req(null))
    expect(res.status).toBe(401)
    expect(serviceClient.lists).toHaveLength(0)
    expect(serviceClient.removed).toHaveLength(0)
  })

  it('401 with a wrong bearer', async () => {
    const res = await GET(req('Bearer nope'))
    expect(res.status).toBe(401)
    expect(serviceClient.removed).toHaveLength(0)
  })

  it('deletes expired objects across workspace folders, keeps fresh ones', async () => {
    const res = await GET(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.scanned).toBe(3)
    expect(body.deleted).toBe(2)
    // Both workspace folders scanned; the placeholder never treated as a folder.
    expect(serviceClient.lists).toEqual(['', 'ws-1', 'ws-2'])
    expect(serviceClient.removed.flat().sort()).toEqual(['ws-1/old.png', 'ws-2/ancient.jpg'])
  })
})
