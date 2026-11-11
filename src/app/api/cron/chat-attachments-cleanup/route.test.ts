/**
 * U1 — the transient-attachment cleanup cron: CRON_SECRET auth, the workspace-folder scan, and
 * age-based deletion (KTD5 — Supabase Storage has no native TTL, so this job IS the expiry).
 *
 * ENG-566 added a SECOND bucket (chat video uploads) on the same clock, which brought two
 * properties worth pinning: each bucket gets its own share of the delete budget (ENG-1041) so a run
 * still finishes inside `maxDuration` without one bucket starving another, and a bucket that cannot be listed at all — legitimately absent on a
 * preview, since buckets are created by hand — is reported and skipped rather than taking the
 * other bucket's sweep down with it.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

let serviceClient: { client: unknown; removed: Array<{ bucket: string; paths: string[] }>; lists: string[] }
vi.mock('@/lib/supabase/server', () => ({ createServiceClient: async () => serviceClient.client }))
// ENG-2034 — the same run deletes MCP watch answers past their 24 hours.
const deleteExpiredWatches = vi.fn(async () => 2 as number | null)
vi.mock('@/lib/mcp/watch-jobs', () => ({ deleteExpiredWatches: () => deleteExpiredWatches() }))

import { GET } from './route'
import {
  TRANSIENT_ATTACHMENT_BUCKET,
  TRANSIENT_DOCUMENT_BUCKET,
  TRANSIENT_VIDEO_BUCKET,
} from '@/lib/workspace/workspace-references'

const SECRET = 'cron-sekret'
const HOUR = 60 * 60 * 1000

interface Opts {
  /** Buckets whose ROOT listing fails, as a missing bucket does. */
  unlistable?: string[]
}

function makeServiceClient(opts: Opts = {}) {
  const removed: Array<{ bucket: string; paths: string[] }> = []
  const lists: string[] = []
  const now = Date.now()
  const client = {
    storage: {
      from: (bucket: string) => {
        expect([TRANSIENT_ATTACHMENT_BUCKET, TRANSIENT_VIDEO_BUCKET, TRANSIENT_DOCUMENT_BUCKET]).toContain(bucket)
        const unlistable = opts.unlistable?.includes(bucket)
        const gone = (folder: string, result: { data: Array<{ name: string }> | null; error: unknown }) =>
          folder === '' || !result.data
            ? result
            : { ...result, data: result.data.filter((f) => !removed.some((r) => r.bucket === bucket && r.paths.includes(`${folder}/${f.name}`))) }
        return {
          list: async (folder: string) => gone(folder, await listRaw(folder)),
          remove: async (paths: string[]) => {
            removed.push({ bucket, paths })
            return { error: null }
          },
        }
        async function listRaw(folder: string): Promise<{ data: Array<{ name: string; created_at?: string }> | null; error: unknown }> {
            lists.push(`${bucket}:${folder}`)
            if (unlistable) return { data: null, error: { message: 'Bucket not found' } }
            if (folder === '') {
              return {
                data: bucket === TRANSIENT_VIDEO_BUCKET || bucket === TRANSIENT_DOCUMENT_BUCKET
                  ? [{ name: 'ws-1' }]
                  : [
                      { name: 'ws-1' }, // a workspace folder
                      { name: 'ws-2' },
                      { name: '.emptyFolderPlaceholder' }, // not a folder
                    ],
                error: null,
              }
            }
            if (bucket === TRANSIENT_DOCUMENT_BUCKET) {
              // ENG-978 — a report and the text read from it expire together.
              return {
                data: [
                  { name: 'old.pdf', created_at: new Date(now - 48 * HOUR).toISOString() },
                  { name: 'old.pdf.json', created_at: new Date(now - 48 * HOUR).toISOString() },
                  { name: 'fresh.pdf', created_at: new Date(now - 1 * HOUR).toISOString() },
                ],
                error: null,
              }
            }
            if (bucket === TRANSIENT_VIDEO_BUCKET) {
              return {
                data: [
                  { name: 'old.mp4', created_at: new Date(now - 48 * HOUR).toISOString() },
                  { name: 'fresh.mp4', created_at: new Date(now - 1 * HOUR).toISOString() },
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

  it('ENG-2034: also deletes MCP watch answers past their 24 hours, and reports a failure without failing the sweep', async () => {
    serviceClient = makeServiceClient()
    deleteExpiredWatches.mockResolvedValueOnce(2)
    const ok = await GET(req(`Bearer ${SECRET}`))
    expect(ok.status).toBe(200)
    expect((await ok.json()).watchesDeleted).toBe(2)

    serviceClient = makeServiceClient()
    deleteExpiredWatches.mockResolvedValueOnce(null)
    const failed = await GET(req(`Bearer ${SECRET}`))
    expect(failed.status).toBe(200)
    expect((await failed.json()).watchesDeleted).toBeNull()
  })

  it('deletes expired objects across workspace folders, keeps fresh ones', async () => {
    const res = await GET(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(200)
    const body = await res.json()
    // 3 image objects + 2 video objects + 3 document objects.
    expect(body.scanned).toBe(8)
    expect(body.deleted).toBe(5)
    // Both workspace folders scanned in the image bucket; the placeholder never treated as a folder.
    expect(serviceClient.lists).toEqual([
      `${TRANSIENT_ATTACHMENT_BUCKET}:`,
      `${TRANSIENT_ATTACHMENT_BUCKET}:ws-1`,
      `${TRANSIENT_ATTACHMENT_BUCKET}:ws-2`,
      `${TRANSIENT_VIDEO_BUCKET}:`,
      `${TRANSIENT_VIDEO_BUCKET}:ws-1`,
      `${TRANSIENT_DOCUMENT_BUCKET}:`,
      `${TRANSIENT_DOCUMENT_BUCKET}:ws-1`,
    ])
    // Each bucket's own objects are removed through that bucket, never the other.
    const byBucket = Object.fromEntries(
      serviceClient.removed.map((r) => [r.bucket, r.paths.sort()]),
    )
    expect(byBucket[TRANSIENT_ATTACHMENT_BUCKET]).toEqual(['ws-1/old.png', 'ws-2/ancient.jpg'])
    expect(byBucket[TRANSIENT_VIDEO_BUCKET]).toEqual(['ws-1/old.mp4'])
    expect(byBucket[TRANSIENT_DOCUMENT_BUCKET]).toEqual(['ws-1/old.pdf', 'ws-1/old.pdf.json'])
    expect(body.buckets[TRANSIENT_VIDEO_BUCKET]).toMatchObject({ scanned: 2, deleted: 1 })
  })

  it('ENG-566 — an unlistable video bucket is reported and SKIPPED; the image sweep still runs', async () => {
    serviceClient = makeServiceClient({ unlistable: [TRANSIENT_VIDEO_BUCKET, TRANSIENT_DOCUMENT_BUCKET] })
    const res = await GET(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.deleted).toBe(2) // the images still expired
    expect(body.buckets[TRANSIENT_VIDEO_BUCKET].error).toMatch(/Bucket not found/)
    expect(serviceClient.removed.every((r) => r.bucket === TRANSIENT_ATTACHMENT_BUCKET)).toBe(true)
  })

  it('ENG-1041 — the video bucket is swept even when the images could spend the whole budget', async () => {
    // Two expired images sort first; with one shared budget of 2 they used it all and the video
    // bucket was never listed, so its 200 MB downloads outlived their 24 h.
    vi.stubEnv('CHAT_ATTACHMENTS_CLEANUP_MAX', '2')
    vi.resetModules()
    try {
      const { GET: cappedGET } = await import('./route')
      const res = await cappedGET(req(`Bearer ${SECRET}`))
      const body = await res.json()
      expect(body.deleted).toBe(2)
      expect(body.buckets[TRANSIENT_VIDEO_BUCKET]).toMatchObject({ deleted: 1 })
      expect(serviceClient.removed.find((r) => r.bucket === TRANSIENT_VIDEO_BUCKET)?.paths).toEqual(['ws-1/old.mp4'])
    } finally {
      vi.unstubAllEnvs()
      vi.resetModules()
    }
  })

  it('a bucket\'s unused share goes to a bucket that used all of its own', async () => {
    vi.stubEnv('CHAT_ATTACHMENTS_CLEANUP_MAX', '6')
    vi.resetModules()
    try {
      // share = 2 each; images have 2 expired, video 1, documents 2 → video leaves 1 unused, but
      // nothing is left to delete, so the total is every expired object.
      const { GET: cappedGET } = await import('./route')
      const body = await (await cappedGET(req(`Bearer ${SECRET}`))).json()
      expect(body.deleted).toBe(5)
    } finally {
      vi.unstubAllEnvs()
      vi.resetModules()
    }
  })

  it('only a TOTAL failure is a 500', async () => {
    serviceClient = makeServiceClient({ unlistable: [TRANSIENT_ATTACHMENT_BUCKET, TRANSIENT_VIDEO_BUCKET, TRANSIENT_DOCUMENT_BUCKET] })
    const res = await GET(req(`Bearer ${SECRET}`))
    expect(res.status).toBe(500)
    expect(serviceClient.removed).toHaveLength(0)
  })
})
