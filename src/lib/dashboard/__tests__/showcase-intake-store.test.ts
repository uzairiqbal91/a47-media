import { beforeEach, describe, expect, it, vi } from 'vitest'

const { createServiceClient } = vi.hoisted(() => ({ createServiceClient: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createServiceClient }))
vi.mock('@/lib/ai/image-storage', () => ({ uploadImageToStorage: vi.fn() }))
vi.mock('@/lib/net/safe-fetch', () => ({ assertUrlSafeToFetch: vi.fn() }))
vi.mock('@/lib/storage/upload-video', () => ({ downloadAndUploadVideo: vi.fn() }))
vi.mock('@/lib/storage/studio-signed-playback', () => ({
  IMAGE_SIGNED_TTL_SECONDS: 60,
  VIDEO_SIGNED_TTL_SECONDS: 60,
  signStudioObjectUrls: vi.fn(),
}))

import { SHOWCASE_BACKLOG_PAGE_SIZE, loadStaffShowcaseQueue, showcaseBacklogRange } from '../showcase-intake-store'

type Row = Record<string, unknown>

const STORAGE = 'https://proj.supabase.co/storage/v1/object/public/ai_videos/'

function fakeService(rows: Row[]) {
  const signedPaths: string[][] = []
  const service = {
    from() {
      const filters: Array<(row: Row) => boolean> = []
      let head = false
      let sortKey: string | null = null
      let ascending = true
      let limitN = Infinity
      let window: [number, number] | null = null
      const api = {
        select(_columns: string, options?: { count?: string; head?: boolean }) {
          head = options?.head === true
          return api
        },
        in(col: string, values: unknown[]) { filters.push((row) => values.includes(row[col])); return api },
        order(col: string, options?: { ascending?: boolean }) { sortKey = col; ascending = options?.ascending ?? true; return api },
        limit(count: number) { limitN = count; return api },
        range(from: number, to: number) { window = [from, to]; return api },
        then(resolve: (value: unknown) => void, reject?: (reason: unknown) => void) {
          let matched = rows.filter((row) => filters.every((filter) => filter(row)))
          if (head) return Promise.resolve({ data: null, count: matched.length, error: null }).then(resolve, reject)
          if (sortKey) {
            const key = sortKey
            matched = [...matched].sort((a, b) => String(a[key]).localeCompare(String(b[key])) * (ascending ? 1 : -1))
          }
          matched = window ? matched.slice(window[0], window[1] + 1) : matched.slice(0, limitN)
          return Promise.resolve({ data: matched, count: null, error: null }).then(resolve, reject)
        },
      }
      return api
    },
    storage: {
      from(bucket: string) {
        return {
          async createSignedUrls(paths: string[]) {
            if (bucket === 'ai_videos') signedPaths.push(paths)
            return { data: paths.map((path) => ({ path, signedUrl: `https://signed/${bucket}/${path}` })), error: null }
          },
        }
      },
    },
  }
  return { service, signedPaths }
}

function post(index: number, status: string): Row {
  // A higher index is a newer post.
  const createdAt = new Date(Date.UTC(2026, 9, 1) + index * 3_600_000).toISOString()
  return {
    id: `${status}-${index}`,
    status,
    created_at: createdAt,
    settings: {},
    owned_poster_path: '',
    preview_video_url: `${STORAGE}showcase/${status}-${index}.mp4`,
  }
}

/** 40 new/rejected posts plus 7 decision posts, with the decision posts among the oldest. */
function busyQueue(): Row[] {
  const rows: Row[] = []
  const decision = ['generating', 'preview', 'preview', 'finalizing', 'held', 'failed', 'failed']
  decision.forEach((status, i) => rows.push(post(i, status)))
  for (let i = 0; i < 40; i += 1) rows.push(post(100 + i, i % 4 === 0 ? 'rejected' : 'pending'))
  rows.push(post(500, 'published'))
  return rows
}

describe('loadStaffShowcaseQueue', () => {
  let fake: ReturnType<typeof fakeService>

  beforeEach(() => {
    fake = fakeService(busyQueue())
    createServiceClient.mockResolvedValue(fake.service)
  })

  it('returns every decision post even when 30+ newer posts are waiting', async () => {
    const queue = await loadStaffShowcaseQueue()
    const decisionIds = queue.rows.filter((row) => !['pending', 'rejected'].includes(String(row.status))).map((row) => row.id)
    expect(decisionIds).toHaveLength(7)
    expect(queue.rows.slice(0, 7).map((row) => row.id)).toEqual(decisionIds)
    expect(queue.rows.some((row) => row.status === 'published')).toBe(false)
  })

  it('loads new/rejected posts 20 per page, newest first, and later pages reach the oldest', async () => {
    const first = await loadStaffShowcaseQueue(1)
    const firstBacklog = first.rows.slice(7)
    expect(firstBacklog).toHaveLength(SHOWCASE_BACKLOG_PAGE_SIZE)
    expect(firstBacklog[0].id).toBe('pending-139')
    expect(first.backlogFrom).toBe(0)
    expect(first.backlogShown).toBe(20)
    expect(first.backlogTotal).toBe(40)
    expect(first.hasMoreBacklog).toBe(true)

    const second = await loadStaffShowcaseQueue(2)
    const secondBacklog = second.rows.slice(7)
    expect(secondBacklog).toHaveLength(40)
    expect(secondBacklog.at(-1)?.id).toBe('rejected-100')
    expect(second.hasMoreBacklog).toBe(false)
  })

  it('slides the window past the render cap so the oldest posts stay reachable', async () => {
    const rows: Row[] = []
    for (let i = 0; i < 130; i += 1) rows.push(post(i, 'pending'))
    createServiceClient.mockResolvedValue(fakeService(rows).service)

    const deep = await loadStaffShowcaseQueue(7)
    expect(deep.backlogFrom).toBe(40)
    expect(deep.backlogShown).toBe(90)
    expect(deep.rows.at(-1)?.id).toBe('pending-0')
    expect(deep.hasMoreBacklog).toBe(false)
    expect(showcaseBacklogRange(7)).toEqual({ from: 40, to: 139 })
  })

  it('counts every waiting post, not just the loaded page', async () => {
    const queue = await loadStaffShowcaseQueue(1)
    expect(queue.rows).toHaveLength(27)
    expect(queue.waitingCount).toBe(47)
  })

  it('signs storage links for every returned row in one batch', async () => {
    const queue = await loadStaffShowcaseQueue(1)
    expect(fake.signedPaths).toHaveLength(1)
    expect(fake.signedPaths[0]).toHaveLength(27)
    expect(queue.rows.every((row) => row.preview_video_url?.startsWith('https://signed/ai_videos/'))).toBe(true)
  })

  it('treats a bad page number as the first page', () => {
    expect(showcaseBacklogRange(Number.NaN)).toEqual({ from: 0, to: 19 })
    expect(showcaseBacklogRange(0)).toEqual({ from: 0, to: 19 })
  })
})
