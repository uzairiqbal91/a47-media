/**
 * ENG-1520: the showcase logo burn used to run at the end of this cron, outside its error handling.
 * A failing logo worker threw out of the run before `settleIndeterminateSubmits` settled customer
 * charges. The burn now has its own scheduled run; this cron never calls the logo worker.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { createServiceClient, settleIndeterminateSubmits, postShowcaseLogoJob, publishStoredShowcaseLogo, pollSeedanceJob } = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  settleIndeterminateSubmits: vi.fn(async () => ({ checked: 1, adopted: 1, refunded: 0, alerted: 0 })),
  postShowcaseLogoJob: vi.fn(async () => { throw new Error('Showcase logo worker failed (504)') }),
  publishStoredShowcaseLogo: vi.fn(async () => { throw new Error('ffmpeg exited 1') }),
  pollSeedanceJob: vi.fn(async () => ({ status: 'running' })),
}))

vi.mock('@/lib/supabase/server', () => ({ createServiceClient }))
vi.mock('@/lib/ai/drain-pending-jobs', () => ({
  drainPendingJobs: vi.fn(async () => ({ submitted: 0, failed: 0, skipped: 0 })),
  recoverStuckGoogleJobs: vi.fn(async () => ({ recovered: 0 })),
}))
vi.mock('@/lib/ai/submit-google-fallback', () => ({ submitGoogleFallbackJobs: vi.fn(async () => ({ rendered: 0, failed: 0 })) }))
vi.mock('@/lib/ai/higgsfield-customer-settle', () => ({ pollHiggsfieldCustomerVideos: vi.fn(async () => ({ checked: 0, completed: 0, failed: 0 })) }))
vi.mock('@/lib/ai/power-studio-seedance-higgsfield', () => ({
  advanceHiggsfieldPublisherJobs: vi.fn(async () => ({ polled: 0, completed: 0, failed: 0 })),
  hasHiggsfieldPublisherWork: vi.fn(async () => false),
}))
vi.mock('@/lib/ai/settle-indeterminate-submits', () => ({ settleIndeterminateSubmits }))
vi.mock('@/lib/dashboard/showcase-logo-dispatch', () => ({ postShowcaseLogoJob }))
vi.mock('@/lib/dashboard/showcase-logo-publish', () => ({ publishStoredShowcaseLogo }))
vi.mock('@/lib/ai/ai-video-providers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/ai-video-providers')>()),
  pollSeedanceJob,
}))

import { GET } from './route'

type Row = Record<string, unknown>

/** In-memory `showcase_intake`; every other table only answers the submit-indeterminate probe. */
function client(showcase: Row[], indeterminate = true) {
  return {
    from(table: string) {
      const filters: Array<(row: Row) => boolean> = []
      let op: 'select' | 'update' = 'select'
      let patch: Row = {}
      let flagged = false
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const api: any = {
        select: () => api,
        update: (next: Row) => { op = 'update'; patch = next; return api },
        eq: (col: string, value: unknown) => { filters.push((row) => row[col] === value); return api },
        in: (col: string, values: unknown[]) => { filters.push((row) => values.includes(row[col])); return api },
        is: (col: string, value: null) => { filters.push((row) => row[col] == value); return api },
        not: (col: string, operator: string, value: unknown) => {
          if (operator === 'is') filters.push((row) => row[col] != value)
          return api
        },
        or: (expr: string) => { flagged = expr.includes('submitIndeterminate'); return api },
        gte: () => api,
        lt: () => api,
        order: () => api,
        limit: () => api,
        maybeSingle: () => Promise.resolve({ data: run()[0] ?? null, error: null }),
        then: (resolve: (value: { data: Row[]; error: null }) => void, reject?: (reason: unknown) => void) =>
          Promise.resolve({ data: run(), error: null }).then(resolve, reject),
      }
      function run(): Row[] {
        if (table !== 'showcase_intake') return indeterminate && flagged ? [{ id: 'gen-1' }] : []
        const matched = showcase.filter((row) => filters.every((filter) => filter(row)))
        if (op === 'update') for (const row of matched) Object.assign(row, patch)
        return matched
      }
      return api
    },
  }
}

function showcaseRow(overrides: Row): Row {
  return {
    id: 'row-1',
    status: 'held',
    prompt: 'A walk through the market',
    title: 'Market walk',
    settings: { aspectRatio: '9:16' },
    reference_image_url: null,
    review_video_url: null,
    owned_poster_path: '/inspiration/posters/showcase-recipe.webp',
    owned_prompt: null,
    byteplus_task_id: null,
    draft_task_id: null,
    preview_video_url: null,
    final_video_url: 'https://v3b.fal.media/files/final.mp4',
    owned_video_url: null,
    reviewed_by: 'user-1',
    reviewed_at: '2026-10-05T00:00:00.000Z',
    generation_claimed_at: null,
    logo_corner: 'top-right',
    logo_width_ratio: 0.3,
    logo_margin_px: 48,
    model_key: 'seedance-2-5',
    ...overrides,
  }
}

function req() {
  return new NextRequest('http://localhost/api/cron/ai-video-queue', {
    headers: { authorization: 'Bearer cron-sekret' },
  })
}

describe('ai-video-queue with the showcase logo worker failing (ENG-1520)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.CRON_SECRET = 'cron-sekret'
  })

  it('advances showcase posts, never calls the logo worker, and still settles customer submits', async () => {
    const heldForLogo = showcaseRow({ id: 'held-1' })
    const finalizing = showcaseRow({ id: 'final-1', status: 'finalizing', byteplus_task_id: 'final-task-1', final_video_url: null, logo_corner: null })
    createServiceClient.mockResolvedValue(client([heldForLogo, finalizing]))

    const res = await GET(req())

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ success: true, skipped_idle: false, showcasePublished: 0, indeterminateAdopted: 1 })
    expect(pollSeedanceJob).toHaveBeenCalledTimes(1)
    expect(postShowcaseLogoJob).not.toHaveBeenCalled()
    expect(publishStoredShowcaseLogo).not.toHaveBeenCalled()
    expect(settleIndeterminateSubmits).toHaveBeenCalledTimes(1)
    expect(heldForLogo.status).toBe('held')
  })

  it('does not wake for a held post that only waits for its logo', async () => {
    createServiceClient.mockResolvedValue(client([showcaseRow({ id: 'held-1' })], false))

    const res = await GET(req())

    await expect(res.json()).resolves.toMatchObject({ success: true, skipped_idle: true })
    expect(postShowcaseLogoJob).not.toHaveBeenCalled()
    expect(publishStoredShowcaseLogo).not.toHaveBeenCalled()
  })
})
