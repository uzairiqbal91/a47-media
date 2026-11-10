import { render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const VIDEO_ID = '0f3c1a52-2b6e-4f1e-9a51-6f1f0c9b1d2a'
const AD_ID = '1a2b3c4d-2b6e-4f1e-9a51-6f1f0c9b1d2b'
const WS = '7c1e2d3f-2b6e-4f1e-9a51-6f1f0c9b1d2c'
const STAFF = 'staff-user-1'

const mocks = vi.hoisted(() => ({
  user: { value: null as null | { id: string } },
  isStaff: { value: true as boolean | null, error: null as null | { message: string } },
  videos: { value: [] as Record<string, unknown>[] },
  reviews: { value: [] as Record<string, unknown>[] },
  insertError: { value: null as null | { message: string } },
  inserts: vi.fn(),
  createSignedUrls: vi.fn(),
  serviceCreated: vi.fn(),
  revalidatePath: vi.fn(),
  recordRejectionLearning: vi.fn(async (_params: unknown) => undefined),
  after: { fail: false },
  pendingAfter: [] as Array<Promise<unknown>>,
}))

vi.mock('@/lib/learning/record-rejection', () => ({ recordRejectionLearning: mocks.recordRejectionLearning }))
vi.mock('next/server', () => ({
  after: (task: () => Promise<unknown>) => {
    if (mocks.after.fail) throw new Error('after unavailable')
    mocks.pendingAfter.push(task())
  },
}))
const flushAfter = () => Promise.all(mocks.pendingAfter.splice(0))

vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`)
  },
  notFound: () => {
    throw new Error('NOT_FOUND')
  },
}))

function query(table: string) {
  const filters: Array<[string, unknown]> = []
  const rows = () => {
    const all =
      table === 'ad_test_videos'
        ? mocks.videos.value
        : table === 'ad_reviews'
          ? mocks.reviews.value
          : table === 'publishers'
            ? [{ id: STAFF, display_name: 'Andre', name: null }]
            : []
    return all.filter((r) => filters.every(([k, v]) => r[k] === v))
  }
  const q: Record<string, unknown> = {}
  for (const m of ['select', 'order', 'limit', 'in']) q[m] = () => q
  q.eq = (k: string, v: unknown) => {
    filters.push([k, v])
    return q
  }
  q.insert = (row: unknown) => {
    mocks.inserts(table, row)
    const result = { data: mocks.insertError.value ? null : { id: 'review-1' }, error: mocks.insertError.value }
    return { select: () => ({ single: async () => result }) }
  }
  q.maybeSingle = async () => ({ data: rows()[0] ?? null, error: null })
  q.then = (resolve: (v: unknown) => unknown) => resolve({ data: rows(), error: null })
  return q
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: mocks.user.value } }) },
    rpc: async (name: string) => {
      if (name !== 'is_staff') throw new Error(`unexpected rpc ${name}`)
      return { data: mocks.isStaff.value, error: mocks.isStaff.error }
    },
  }),
  createServiceClient: async () => {
    mocks.serviceCreated()
    return {
      from: query,
      storage: { from: (bucket: string) => ({ createSignedUrls: (p: string[], ttl: number) => mocks.createSignedUrls(bucket, p, ttl) }) },
    }
  },
}))

import ReviewListPage from '../page'
import ReviewVideoPage from '../[videoId]/page'
import { saveAdReview } from '../[videoId]/actions'

const pass = (reason: string) => ({ pass: true, reason })
const testVideo = (over: Record<string, unknown> = {}) => ({
  id: VIDEO_ID,
  client_workspace_id: WS,
  brand_category: 'coffee',
  template: 'Reveal',
  hook: 'The bag opens on a cold brew pour',
  source_ad_item_id: AD_ID,
  ai_check: {
    checks: {
      brand: pass('Brown and cream match the kit.'),
      hook: pass('Pour in the first second.'),
      offer: pass('Says 20% off.'),
      cta: pass('"Order now" on screen.'),
      length: pass('15s is within 9–60s for tiktok.'),
      captions: { pass: false, reason: 'No on-screen text after 0:05.' },
    },
    overall: 'fail',
    reason: 'Failed captions: No on-screen text after 0:05.',
  },
  cost_usd: 1.234,
  created_at: '2026-11-05T10:00:00Z',
  workspace: { name: 'Test brand: coffee' },
  source: { advertiser: 'dunkin' },
  generation: {
    publisher_id: STAFF,
    storage_path: `${STAFF}/clip.mp4`,
    storage_provider: 'supabase',
    video_url: null,
    duration_sec: 15,
  },
  ...over,
})

const form = (fields: Record<string, string>) => {
  const f = new FormData()
  for (const [k, v] of Object.entries(fields)) f.set(k, v)
  return f
}

describe('/mission-control/ads/review (ENG-1891)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.user.value = { id: STAFF }
    mocks.isStaff.value = true
    mocks.isStaff.error = null
    mocks.videos.value = []
    mocks.reviews.value = []
    mocks.insertError.value = null
    mocks.after.fail = false
    mocks.pendingAfter.length = 0
    mocks.recordRejectionLearning.mockImplementation(async () => undefined)
    mocks.createSignedUrls.mockImplementation(async (_b: string, paths: string[]) => ({
      data: paths.map((p) => ({ path: p, signedUrl: `https://stg.supabase.co/storage/v1/object/sign/ai_videos/${p}?token=t`, error: null })),
      error: null,
    }))
  })

  it('sends a logged-out visitor to login before reading or saving anything', async () => {
    mocks.user.value = null
    await expect(ReviewListPage()).rejects.toThrow('REDIRECT:/auth/login')
    await expect(ReviewVideoPage({ params: Promise.resolve({ videoId: VIDEO_ID }) })).rejects.toThrow('REDIRECT:/auth/login')
    await expect(saveAdReview({ status: 'idle' }, form({ videoId: VIDEO_ID, verdict: 'keep', stopScrolling: 'yes' }))).rejects.toThrow(
      'REDIRECT:/auth/login',
    )
    expect(mocks.serviceCreated).not.toHaveBeenCalled()
    expect(mocks.inserts).not.toHaveBeenCalled()
  })

  it.each([
    ['is_staff is false', false, null],
    ['is_staff is null', null, null],
    ['the is_staff RPC errors', null, { message: 'boom' }],
  ])('sends non-staff to /dashboard when %s, before any service-role read or write', async (_n, value, error) => {
    mocks.isStaff.value = value
    mocks.isStaff.error = error
    await expect(ReviewListPage()).rejects.toThrow('REDIRECT:/dashboard')
    await expect(ReviewVideoPage({ params: Promise.resolve({ videoId: VIDEO_ID }) })).rejects.toThrow('REDIRECT:/dashboard')
    await expect(saveAdReview({ status: 'idle' }, form({ videoId: VIDEO_ID, verdict: 'keep', stopScrolling: 'yes' }))).rejects.toThrow(
      'REDIRECT:/dashboard',
    )
    expect(mocks.serviceCreated).not.toHaveBeenCalled()
    expect(mocks.inserts).not.toHaveBeenCalled()
  })

  it('shows the 9 planned videos as "Not made yet" when none exist', async () => {
    render(await ReviewListPage())
    expect(screen.getByRole('heading', { name: 'Ad review' })).toBeInTheDocument()
    expect(screen.getByText('0 made · 0 reviewed')).toBeInTheDocument()
    expect(screen.getAllByTestId('review-slot-empty')).toHaveLength(9)
    for (const brand of ['Skincare', 'Coffee', 'Sneakers']) {
      expect(within(screen.getByRole('list', { name: `${brand} videos` })).getAllByText('Not made yet')).toHaveLength(3)
    }
  })

  it('lists a video under its brand with the AI check, cost and latest verdict', async () => {
    mocks.videos.value = [testVideo()]
    mocks.reviews.value = [
      { id: 'r2', ad_test_video_id: VIDEO_ID, verdict: 'fix', stop_scrolling: false, comment: 'Captions', reviewer_id: STAFF, created_at: '2026-11-06T09:00:00Z' },
      { id: 'r1', ad_test_video_id: VIDEO_ID, verdict: 'keep', stop_scrolling: true, comment: '', reviewer_id: STAFF, created_at: '2026-11-06T08:00:00Z' },
    ]
    render(await ReviewListPage())
    const row = within(screen.getByTestId(`review-row-${VIDEO_ID}`))
    expect(row.getByText('Reveal')).toBeInTheDocument()
    expect(row.getByText('AI check fail · 5/6')).toBeInTheDocument()
    expect(row.getByText('Fix')).toBeInTheDocument()
    expect(row.getByText(/Cost \$1\.23/)).toBeInTheDocument()
    expect(within(screen.getByRole('list', { name: 'Coffee videos' })).getAllByText('Not made yet')).toHaveLength(2)
    expect(screen.getAllByTestId('review-slot-empty')).toHaveLength(8)
    expect(mocks.createSignedUrls).toHaveBeenCalledWith('ai_videos', [`${STAFF}/clip.mp4`], 3600)
  })

  it('plays one video through a 1-hour signed link, with the six checks, cost and "Copied from" link', async () => {
    mocks.videos.value = [testVideo()]
    render(await ReviewVideoPage({ params: Promise.resolve({ videoId: VIDEO_ID }) }))
    expect(screen.getByLabelText('Reveal video')).toHaveAttribute('src', expect.stringContaining('token='))
    expect(mocks.createSignedUrls).toHaveBeenCalledWith('ai_videos', [`${STAFF}/clip.mp4`], 3600)
    expect(screen.getByText('No on-screen text after 0:05.')).toBeInTheDocument()
    expect(screen.getAllByText('Pass')).toHaveLength(5)
    expect(screen.getAllByText('Fail')).toHaveLength(1)
    expect(screen.queryByText("Can't make")).toBeNull()
    expect(screen.getByText('Call to action')).toBeInTheDocument()
    expect(screen.getByText('$1.23')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'dunkin in the Ad library' })).toHaveAttribute('href', `/mission-control/ads/${AD_ID}`)
    expect(screen.getByRole('form', { name: 'Your review' })).toBeInTheDocument()
    expect(screen.getByText('No reviews yet.')).toBeInTheDocument()
  })

  it('shows saved reviews, newest first', async () => {
    mocks.videos.value = [testVideo()]
    mocks.reviews.value = [
      { id: 'r2', ad_test_video_id: VIDEO_ID, verdict: 'drop', stop_scrolling: false, comment: 'Too slow at 0:04', reviewer_id: STAFF, created_at: '2026-11-06T09:00:00Z' },
    ]
    render(await ReviewVideoPage({ params: Promise.resolve({ videoId: VIDEO_ID }) }))
    const saved = within(screen.getByTestId('saved-review-r2'))
    expect(saved.getByText('Drop')).toBeInTheDocument()
    expect(saved.getByText('Too slow at 0:04')).toBeInTheDocument()
    expect(saved.getByText(/Andre/)).toBeInTheDocument()
  })

  it('404s an unknown or malformed video id', async () => {
    await expect(ReviewVideoPage({ params: Promise.resolve({ videoId: 'nope' }) })).rejects.toThrow('NOT_FOUND')
    await expect(ReviewVideoPage({ params: Promise.resolve({ videoId: VIDEO_ID }) })).rejects.toThrow('NOT_FOUND')
  })

  it("saves a staff review against the video's own workspace and the logged-in reviewer", async () => {
    mocks.videos.value = [testVideo()]
    const result = await saveAdReview(
      { status: 'idle' },
      form({
        videoId: VIDEO_ID,
        verdict: 'fix',
        stopScrolling: 'yes',
        comment: 'Add captions',
        // Forged fields are ignored: identity and workspace come from the server.
        reviewer_id: 'someone-else',
        client_workspace_id: 'other-ws',
      }),
    )
    expect(result).toMatchObject({ status: 'saved' })
    expect(mocks.inserts).toHaveBeenCalledWith('ad_reviews', {
      ad_test_video_id: VIDEO_ID,
      client_workspace_id: WS,
      verdict: 'fix',
      stop_scrolling: true,
      comment: 'Add captions',
      reviewer_id: STAFF,
    })
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/mission-control/ads/review/${VIDEO_ID}`)
  })

  it('rejects an invalid verdict, a missing answer or an unknown video without writing', async () => {
    mocks.videos.value = [testVideo()]
    expect(await saveAdReview({ status: 'idle' }, form({ videoId: VIDEO_ID, verdict: 'maybe', stopScrolling: 'yes' }))).toEqual({
      status: 'error',
      message: 'Pick Keep, Fix or Drop.',
    })
    expect(await saveAdReview({ status: 'idle' }, form({ videoId: VIDEO_ID, verdict: 'keep' }))).toMatchObject({ status: 'error' })
    mocks.videos.value = []
    expect(await saveAdReview({ status: 'idle' }, form({ videoId: VIDEO_ID, verdict: 'keep', stopScrolling: 'no' }))).toEqual({
      status: 'error',
      message: 'This video could not be found.',
    })
    expect(mocks.inserts).not.toHaveBeenCalled()
  })

  it('says so when the save fails', async () => {
    mocks.videos.value = [testVideo()]
    mocks.insertError.value = { message: 'boom' }
    expect(await saveAdReview({ status: 'idle' }, form({ videoId: VIDEO_ID, verdict: 'keep', stopScrolling: 'yes' }))).toEqual({
      status: 'error',
      message: 'The review could not be saved. Try again in a minute.',
    })
    expect(mocks.revalidatePath).not.toHaveBeenCalled()
  })

  describe('a Fix or Drop comment becomes a lesson for the brand', () => {
    const save = (fields: Record<string, string>) =>
      saveAdReview({ status: 'idle' }, form({ videoId: VIDEO_ID, stopScrolling: 'no', ...fields }))

    it.each(['fix', 'drop'])('a %s with a comment records exactly one lesson for the video\'s workspace', async (verdict) => {
      mocks.videos.value = [testVideo()]
      const result = await save({ verdict, comment: '  Captions vanish after 0:05  ' })
      await flushAfter()
      expect(result).toEqual({ status: 'saved', note: 'This comment will also become a lesson for this brand.' })
      expect(mocks.recordRejectionLearning).toHaveBeenCalledTimes(1)
      expect(mocks.recordRejectionLearning).toHaveBeenCalledWith(
        expect.objectContaining({
          workspaceId: WS,
          contentOutputId: null,
          createdBy: STAFF,
          rejectionReason: 'Captions vanish after 0:05',
          rejectionKey: 'ad-review:review-1',
          piece: expect.objectContaining({ snippet: expect.stringContaining('The bag opens on a cold brew pour') }),
        }),
      )
    })

    it('a keep makes no lesson, even with a comment', async () => {
      mocks.videos.value = [testVideo()]
      expect(await save({ verdict: 'keep', comment: 'Love the pour' })).toEqual({ status: 'saved' })
      await flushAfter()
      expect(mocks.recordRejectionLearning).not.toHaveBeenCalled()
    })

    it.each(['fix', 'drop'])('a %s with an empty comment makes no lesson', async (verdict) => {
      mocks.videos.value = [testVideo()]
      expect(await save({ verdict, comment: '   ' })).toEqual({ status: 'saved' })
      await flushAfter()
      expect(mocks.recordRejectionLearning).not.toHaveBeenCalled()
    })

    it('a lesson that fails still saves the review and logs it', async () => {
      mocks.videos.value = [testVideo()]
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      mocks.recordRejectionLearning.mockRejectedValueOnce(new Error('model down'))
      expect(await save({ verdict: 'drop', comment: 'Too slow' })).toMatchObject({ status: 'saved' })
      await flushAfter()
      expect(mocks.inserts).toHaveBeenCalledWith('ad_reviews', expect.objectContaining({ verdict: 'drop', comment: 'Too slow' }))
      expect(log).toHaveBeenCalledWith('[mission-control/ads/review] lesson capture failed:', 'model down')
      log.mockRestore()
    })

    it('a lesson that cannot start still saves the review and shows a small note', async () => {
      mocks.videos.value = [testVideo()]
      mocks.after.fail = true
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      expect(await save({ verdict: 'fix', comment: 'Too slow' })).toEqual({
        status: 'saved',
        note: 'Its comment could not be turned into a lesson.',
      })
      expect(mocks.inserts).toHaveBeenCalledWith('ad_reviews', expect.objectContaining({ verdict: 'fix' }))
      expect(log).toHaveBeenCalled()
      log.mockRestore()
    })

    it('takes the lesson\'s workspace and reviewer from the server, never from form fields', async () => {
      mocks.videos.value = [testVideo()]
      await save({
        verdict: 'fix',
        comment: 'Add captions',
        client_workspace_id: 'other-ws',
        workspaceId: 'other-ws',
        reviewer_id: 'someone-else',
        createdBy: 'someone-else',
      })
      await flushAfter()
      expect(mocks.recordRejectionLearning).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: WS, createdBy: STAFF }))
    })

    it('makes no lesson when the review itself fails to save', async () => {
      mocks.videos.value = [testVideo()]
      mocks.insertError.value = { message: 'boom' }
      vi.spyOn(console, 'error').mockImplementation(() => {})
      expect(await save({ verdict: 'drop', comment: 'Too slow' })).toMatchObject({ status: 'error' })
      await flushAfter()
      expect(mocks.recordRejectionLearning).not.toHaveBeenCalled()
    })
  })
})
