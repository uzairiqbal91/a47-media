import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  service: null as unknown,
  postShowcaseLogoJob: vi.fn(async () => { throw new Error('Showcase logo worker failed (504)') }),
  publishStoredShowcaseLogo: vi.fn(async () => { throw new Error('ffmpeg exited 1') }),
  pollSeedanceJob: vi.fn(async () => ({ status: 'running' })),
}))

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'staff-1', email: 'ken@a47.ae' } } }) },
    rpc: async () => ({ data: true }),
  })),
  createServiceClient: vi.fn(async () => mocks.service),
}))
vi.mock('@/lib/dashboard/showcase-logo-dispatch', () => ({ postShowcaseLogoJob: mocks.postShowcaseLogoJob }))
vi.mock('@/lib/dashboard/showcase-logo-publish', () => ({ publishStoredShowcaseLogo: mocks.publishStoredShowcaseLogo }))
vi.mock('@/lib/ai/ai-video-providers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/ai-video-providers')>()),
  pollSeedanceJob: mocks.pollSeedanceJob,
}))

import { tickShowcaseQueueAction } from '../actions'

type Row = Record<string, unknown>

function client(rows: Row[]) {
  return {
    from() {
      const filters: Array<(row: Row) => boolean> = []
      let op: 'select' | 'update' = 'select'
      let patch: Row = {}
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
        or: () => api,
        order: () => api,
        limit: () => api,
        maybeSingle: () => Promise.resolve({ data: run()[0] ?? null, error: null }),
        then: (resolve: (value: { data: Row[]; error: null }) => void, reject?: (reason: unknown) => void) =>
          Promise.resolve({ data: run(), error: null }).then(resolve, reject),
      }
      function run(): Row[] {
        const matched = rows.filter((row) => filters.every((filter) => filter(row)))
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

describe('tickShowcaseQueueAction (ENG-1520)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('advances active posts on the 4-second refresh without calling the logo worker', async () => {
    const heldForLogo = showcaseRow({ id: 'held-1' })
    mocks.service = client([
      heldForLogo,
      showcaseRow({ id: 'final-1', status: 'finalizing', byteplus_task_id: 'final-task-1', final_video_url: null, logo_corner: null }),
    ])

    await expect(tickShowcaseQueueAction()).resolves.toEqual({ ok: true, active: true })
    expect(mocks.pollSeedanceJob).toHaveBeenCalledTimes(1)
    expect(mocks.postShowcaseLogoJob).not.toHaveBeenCalled()
    expect(mocks.publishStoredShowcaseLogo).not.toHaveBeenCalled()
    expect(heldForLogo.status).toBe('held')
  })

  it('stays idle when the only waiting post is held for its logo', async () => {
    mocks.service = client([showcaseRow({ id: 'held-1' })])

    await expect(tickShowcaseQueueAction()).resolves.toEqual({ ok: true, active: false })
    expect(mocks.postShowcaseLogoJob).not.toHaveBeenCalled()
    expect(mocks.publishStoredShowcaseLogo).not.toHaveBeenCalled()
  })
})
