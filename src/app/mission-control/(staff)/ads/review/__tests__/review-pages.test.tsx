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
  generations: { value: [] as Record<string, unknown>[] },
  ledger: { value: [] as Record<string, unknown>[] },
  ledgerError: { value: null as { message: string } | null },
  checkRuns: { value: [] as Record<string, unknown>[] },
  runsError: { value: null as { message: string; code?: string } | null },
  verdicts: { value: [] as Record<string, unknown>[] },
  verdictsError: { value: null as { message: string; code?: string } | null },
  planMissing: { value: false },
  planReads: { value: 0 },
  insertError: { value: null as null | { message: string } },
  inserts: vi.fn(),
  createSignedUrls: vi.fn(),
  serviceCreated: vi.fn(),
  revalidatePath: vi.fn(),
  recordRejectionLearning: vi.fn(async (_params: unknown) => undefined),
  proposeUniversalLesson: vi.fn(async (_client: unknown, _input: unknown) => ({ proposed: 'u-1' }) as { proposed: string } | { skipped: string }),
  after: { fail: false },
  pendingAfter: [] as Array<Promise<unknown>>,
}))

vi.mock('@/lib/learning/record-rejection', () => ({ recordRejectionLearning: mocks.recordRejectionLearning }))
vi.mock('@/lib/learning/universal-ad-lessons', () => ({ proposeUniversalLesson: mocks.proposeUniversalLesson }))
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
            : table === 'ai_video_generations'
              ? mocks.generations.value
              : table === 'workspace_cost_ledger'
                ? mocks.ledger.value
                : table === 'ad_check_runs'
                  ? mocks.checkRuns.value
                  : table === 'ad_check_verdicts'
                    ? mocks.verdicts.value
                    : []
    return all.filter((r) => filters.every(([k, v]) => r[k] === v))
  }
  const q: Record<string, unknown> = {}
  for (const m of ['select', 'order', 'limit', 'in', 'or']) q[m] = () => q
  q.eq = (k: string, v: unknown) => {
    filters.push([k, v])
    return q
  }
  q.insert = (row: unknown) => {
    mocks.inserts(table, row)
    const error = table === 'ad_check_verdicts' ? mocks.verdictsError.value : mocks.insertError.value
    const result = { data: error ? null : { id: 'review-1' }, error }
    return { select: () => ({ single: async () => result }), then: (resolve: (v: unknown) => unknown) => resolve(result) }
  }
  q.maybeSingle = async () => {
    if (table === 'ad_test_videos' && mocks.planMissing.value) {
      mocks.planReads.value += 1
      if (mocks.planReads.value === 1) return { data: null, error: { message: 'column plan does not exist' } }
    }
    const row = rows()[0] ?? null
    if (table === 'ad_test_videos' && mocks.planMissing.value && row) {
      const { plan: _dropped, ...rest } = row
      return { data: rest, error: null }
    }
    return { data: row, error: null }
  }
  q.then = (resolve: (v: unknown) => unknown) => {
    const error =
      table === 'workspace_cost_ledger'
        ? mocks.ledgerError.value
        : table === 'ad_check_runs'
          ? mocks.runsError.value
          : table === 'ad_check_verdicts'
            ? mocks.verdictsError.value
            : null
    return resolve({ data: error ? null : rows(), error })
  }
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

import userEvent from '@testing-library/user-event'
import ReviewListPage from '../page'
import ReviewVideoPage from '../[videoId]/page'
import { saveAdReview, saveCheckVerdict } from '../[videoId]/actions'

const pass = (reason: string) => ({ pass: true, reason })
const CAPTIONED = '2b2b2b2b-2b6e-4f1e-9a51-6f1f0c9b1d2e'
const CLEAN = '3c3c3c3c-2b6e-4f1e-9a51-6f1f0c9b1d2f'

const testVideo = (over: Record<string, unknown> = {}) => ({
  id: VIDEO_ID,
  video_generation_id: CAPTIONED,
  plan: null,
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
    mocks.generations.value = []
    mocks.ledger.value = []
    mocks.ledgerError.value = null
    mocks.checkRuns.value = []
    mocks.runsError.value = null
    mocks.verdicts.value = []
    mocks.verdictsError.value = null
    mocks.planMissing.value = false
    mocks.planReads.value = 0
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
    // Once in the AI check, once under "How it was made".
    expect(screen.getAllByText('Call to action')).toHaveLength(2)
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

  describe('check traces (ENG-2264)', () => {
    const runResult = (over: Record<string, unknown> = {}) => ({
      v: 3,
      promptHash: 'abc123',
      mode: 'ad',
      overall: 'pass',
      checks: {
        brand: pass('Brand ok.'),
        hook: pass('Pour at 0:00.'),
        offer: pass('20% off.'),
        cta: pass('Order now.'),
        length: pass('15 s.'),
        captions: pass('Text throughout.'),
        payoff: { pass: true, status: 'warn', reason: 'The pour is the only reward.', at: '0:06', whyNotFail: 'Payoff only warns for now.' },
        audio: pass('Voice is clear.'),
      },
      ...over,
    })
    const runRow = (id: string, created: string, over: Record<string, unknown> = {}) => ({
      id,
      ad_test_video_id: VIDEO_ID,
      created_at: created,
      check_version: 3,
      prompt_hash: 'abc123',
      model: 'google/gemini-test',
      cost_usd: 0.0123,
      attempts: 1,
      input: { platform: 'tiktok', durationSeconds: 15, hasAudio: true, brandBlock: 'b', userText: 'u', plan: { hookLine: 'Cold brew in 3 s', shots: [], captions: [] }, lessons: [], productPhotos: [] },
      result: runResult(),
      raw_answers: ['{"checks":{}}'],
      ...over,
    })
    const dropReview = {
      id: 'r9',
      ad_test_video_id: VIDEO_ID,
      verdict: 'drop',
      stop_scrolling: true,
      comment: 'The hook is good. But the payoff is very bad. There should be background music.',
      reviewer_id: STAFF,
      created_at: '2026-11-09T09:00:00Z',
    }

    it('shows every run, newest first, with its evidence, input, version, full answer and time; an older run stays', async () => {
      mocks.videos.value = [testVideo()]
      mocks.reviews.value = [dropReview]
      mocks.checkRuns.value = [runRow('run-2', '2026-11-12T10:00:00Z'), runRow('run-1', '2026-11-11T10:00:00Z', { check_version: 2, raw_answers: ['first answer'] })]
      render(await ReviewVideoPage({ params: Promise.resolve({ videoId: VIDEO_ID }) }))
      const trace = within(screen.getByTestId('check-trace'))
      const latest = within(trace.getByTestId('check-run-run-2'))
      expect(latest.getByText(/Latest run · 12 Nov 2026/)).toBeInTheDocument()
      expect(latest.getByText(/Check list version 3 · questions abc123 · google\/gemini-test/)).toBeInTheDocument()
      expect(latest.getByText(/· at 0:06/)).toBeInTheDocument()
      expect(latest.getByText('Not a fail: Payoff only warns for now.')).toBeInTheDocument()
      expect(latest.getByText('Cold brew in 3 s')).toBeInTheDocument()
      expect(latest.getByText('Never list')).toBeInTheDocument()
      const older = within(trace.getByTestId('check-run-run-1'))
      expect(older.getByText(/Run 1 · 11 Nov 2026/)).toBeInTheDocument()
      expect(older.getByText(/Check list version 2/)).toBeInTheDocument()
      expect(older.getByText('first answer')).toBeInTheDocument()
    })

    it("compares each run with the human review, and shows which of the reviewer's points a check caught", async () => {
      mocks.videos.value = [testVideo()]
      mocks.reviews.value = [dropReview]
      mocks.checkRuns.value = [runRow('run-2', '2026-11-12T10:00:00Z')]
      render(await ReviewVideoPage({ params: Promise.resolve({ videoId: VIDEO_ID }) }))
      const run = within(screen.getByTestId('check-run-run-2'))
      expect(run.getByTestId('ai-vs-human')).toHaveTextContent('AI check: pass (1 warning). Human review: Drop. They disagree.')
      const points = within(run.getByTestId('reviewer-points'))
      expect(points.getByText("Andre's points: 1 of 2 caught by a check")).toBeInTheDocument()
      expect(points.getByText('Payoff warned')).toBeInTheDocument()
      expect(points.getByText('Audio quality passed: no check caught it.')).toBeInTheDocument()
    })

    it('still loads when the runs table is missing, and says so', async () => {
      mocks.videos.value = [testVideo()]
      mocks.runsError.value = { message: 'relation "public.ad_check_runs" does not exist' }
      render(await ReviewVideoPage({ params: Promise.resolve({ videoId: VIDEO_ID }) }))
      expect(screen.getByText("The check history can't be read here yet.")).toBeInTheDocument()
      expect(screen.getByLabelText('Reveal video')).toBeInTheDocument()
    })

    it('the list compares the latest run with the human verdict for every video', async () => {
      const KEEP_ID = '9e9e9e9e-2b6e-4f1e-9a51-6f1f0c9b1d2a'
      mocks.videos.value = [testVideo(), testVideo({ id: KEEP_ID, template: 'Texture', created_at: '2026-11-05T11:00:00Z' })]
      mocks.reviews.value = [dropReview, { ...dropReview, id: 'r10', ad_test_video_id: KEEP_ID, verdict: 'keep', comment: '' }]
      mocks.checkRuns.value = [
        runRow('run-k', '2026-11-12T11:00:00Z', { ad_test_video_id: KEEP_ID }),
        runRow('run-2', '2026-11-12T10:00:00Z'),
        runRow('run-1', '2026-11-11T10:00:00Z', { result: runResult({ overall: 'fail', checks: { ...runResult().checks, payoff: { pass: false, reason: 'No payoff.' } } }) }),
      ]
      render(await ReviewListPage())
      expect(screen.getByTestId('ai-vs-human-summary')).toHaveTextContent('The AI and the human review agree on 1 of 2 reviewed videos.')
      const drop = within(screen.getByTestId(`ai-vs-human-${VIDEO_ID}`))
      expect(drop.getByText('Disagree')).toBeInTheDocument()
      expect(drop.getByText('1 of 2 points caught')).toBeInTheDocument()
      expect(within(screen.getByTestId(`ai-vs-human-${KEEP_ID}`)).getByText('Agree')).toBeInTheDocument()
    })

    it('the list falls back to the saved check when the runs cannot be read', async () => {
      mocks.videos.value = [testVideo()]
      mocks.reviews.value = [dropReview]
      mocks.runsError.value = { message: 'relation "public.ad_check_runs" does not exist' }
      render(await ReviewListPage())
      expect(screen.getByTestId('ai-vs-human-summary')).toHaveTextContent('agree on 1 of 1 reviewed video. Uses the check saved with each video.')
    })
  })

  describe('audit: was the AI right? (ENG-2265)', () => {
    const RUN = '5e5e5e5e-2b6e-4f1e-9a51-6f1f0c9b1d2a'
    const MISSING = { message: 'relation "public.ad_check_verdicts" does not exist', code: '42P01' }
    const runRow = (over: Record<string, unknown> = {}) => ({
      id: RUN,
      ad_test_video_id: VIDEO_ID,
      created_at: '2026-11-12T10:00:00Z',
      check_version: 2,
      prompt_hash: 'abc123',
      model: 'google/gemini-test',
      cost_usd: 0.01,
      attempts: 1,
      input: {},
      source: 'mcp',
      result: {
        v: 2,
        overall: 'fail',
        checks: {
          brand: pass('ok'), hook: pass('ok'), offer: pass('ok'), cta: pass('ok'), length: pass('ok'),
          captions: { pass: false, reason: 'No text after 0:05.' },
          payoff: { pass: true, status: 'warn', reason: 'Weak reward.' },
          audio: pass('Clear voice.'),
        },
      },
      raw_answers: ['{}'],
      ...over,
    })
    const markRow = (over: Record<string, unknown> = {}) => ({
      ad_check_run_id: RUN,
      check_id: 'captions',
      verdict: 'wrong',
      note: 'text is there at 0:07',
      reviewer_id: STAFF,
      created_at: '2026-11-23T10:00:00Z',
      ...over,
    })

    it('shows Right / Wrong on every check of a run, the saved mark, and where the run came from', async () => {
      mocks.videos.value = [testVideo()]
      mocks.checkRuns.value = [runRow()]
      mocks.verdicts.value = [markRow()]
      render(await ReviewVideoPage({ params: Promise.resolve({ videoId: VIDEO_ID }) }))
      const run = within(screen.getByTestId(`check-run-${RUN}`))
      expect(run.getByText(/check_ad \(MCP\)/)).toBeInTheDocument()
      expect(run.getAllByRole('form', { name: /Was the AI right on/ })).toHaveLength(8)
      const captions = within(run.getByTestId('check-captions'))
      expect(captions.getByTestId('check-mark')).toHaveTextContent('Marked wrong: text is there at 0:07 · Andre')
      expect(captions.getByRole('button', { name: 'Right' })).toBeInTheDocument()
      await userEvent.click(captions.getByRole('button', { name: 'Wrong' }))
      expect(captions.getByLabelText('Where the AI was wrong on Captions')).toBeInTheDocument()
    })

    it('without the marks table, the runs still show and the page says the audit is not set up', async () => {
      mocks.videos.value = [testVideo()]
      mocks.checkRuns.value = [runRow()]
      mocks.verdictsError.value = MISSING
      render(await ReviewVideoPage({ params: Promise.resolve({ videoId: VIDEO_ID }) }))
      expect(screen.getByTestId('audit-not-set-up')).toHaveTextContent("The audit isn't set up yet")
      expect(screen.getByTestId(`check-run-${RUN}`)).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Right' })).toBeNull()
    })

    it('the list shows the audit summary, and its counts follow the marks', async () => {
      mocks.videos.value = [testVideo()]
      mocks.checkRuns.value = [runRow()]
      mocks.verdicts.value = [markRow(), markRow({ check_id: 'payoff', verdict: 'right', note: null })]
      render(await ReviewListPage())
      expect(screen.getByTestId('audit-summary-line')).toHaveTextContent('Check list version 2, ad checks: 1 run, 2 checks marked.')
      const captions = within(screen.getByTestId('audit-row-captions'))
      expect(captions.getAllByRole('cell').map((c) => c.textContent)).toEqual(['1 of 1', '1', '0', '0', '1'])
      const payoff = within(screen.getByTestId('audit-row-payoff'))
      expect(payoff.getAllByRole('cell').map((c) => c.textContent)).toEqual(['1 of 1', '1', '1', '0', '0'])
    })

    it('the list still loads when the audit tables are missing', async () => {
      mocks.videos.value = [testVideo()]
      mocks.runsError.value = { message: 'relation "public.ad_check_runs" does not exist', code: '42P01' }
      render(await ReviewListPage())
      expect(screen.getByTestId('audit-not-set-up')).toHaveTextContent("The audit isn't set up yet. The videos below still work.")
      expect(screen.getByTestId(`review-row-${VIDEO_ID}`)).toBeInTheDocument()
    })

    it('a real read error is not reported as "not set up"', async () => {
      mocks.videos.value = [testVideo()]
      mocks.runsError.value = { message: 'permission denied', code: '42501' }
      render(await ReviewListPage())
      expect(screen.getByTestId('audit-not-set-up')).toHaveTextContent("The audit couldn't be read.")
    })

    it('saving a mark re-checks staff first, then saves with the reviewer from the server', async () => {
      const fields = { runId: RUN, checkId: 'captions', verdict: 'wrong', note: 'text at 0:07', reviewer_id: 'someone-else' }
      mocks.user.value = null
      await expect(saveCheckVerdict({ status: 'idle' }, form(fields))).rejects.toThrow('REDIRECT:/auth/login')
      mocks.user.value = { id: STAFF }
      mocks.isStaff.value = false
      await expect(saveCheckVerdict({ status: 'idle' }, form(fields))).rejects.toThrow('REDIRECT:/dashboard')
      expect(mocks.serviceCreated).not.toHaveBeenCalled()

      mocks.isStaff.value = true
      mocks.checkRuns.value = [runRow()]
      await expect(saveCheckVerdict({ status: 'idle' }, form(fields))).resolves.toEqual({ status: 'saved' })
      expect(mocks.inserts).toHaveBeenCalledWith('ad_check_verdicts', {
        ad_check_run_id: RUN,
        check_id: 'captions',
        verdict: 'wrong',
        note: 'text at 0:07',
        reviewer_id: STAFF,
      })
      expect(mocks.revalidatePath).toHaveBeenCalledWith(`/mission-control/ads/review/${VIDEO_ID}`)
      expect(mocks.revalidatePath).toHaveBeenCalledWith('/mission-control/ads/review')
    })

    it('refuses an unknown run, a check the run does not have, and says when the table is missing', async () => {
      await expect(saveCheckVerdict({ status: 'idle' }, form({ runId: RUN, checkId: 'captions', verdict: 'right' }))).resolves.toEqual({
        status: 'error',
        message: 'This check could not be found.',
      })
      mocks.checkRuns.value = [runRow()]
      await expect(saveCheckVerdict({ status: 'idle' }, form({ runId: RUN, checkId: 'visual', verdict: 'right' }))).resolves.toEqual({
        status: 'error',
        message: 'This check could not be found.',
      })
      expect(mocks.inserts).not.toHaveBeenCalled()
      mocks.verdictsError.value = MISSING
      await expect(saveCheckVerdict({ status: 'idle' }, form({ runId: RUN, checkId: 'captions', verdict: 'right' }))).resolves.toEqual({
        status: 'error',
        message: "The audit isn't set up yet, so this can't be saved.",
      })
    })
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

  describe('How it was made (ENG-1959)', () => {
    const captioned = (over: Record<string, unknown> = {}) => ({
      id: CAPTIONED,
      publisher_id: STAFF,
      parent_video_id: CLEAN,
      model: 'seedance-2-5',
      provider: null,
      prompt: 'Captions burned in. Enhanced prompt.',
      negative_prompt: null,
      options: {
        adCaptions: {
          costUsd: 0,
          captions: [{ fromSec: 0, toSec: 2.7, text: 'Stop ruining your morning brew' }],
          endCard: { fromSec: 13.7, toSec: 15.07, offer: 'Buy 1, get 1 free', cta: 'Grab a bag' },
        },
      },
      credit_cost: 0,
      ...over,
    })
    const clean = {
      id: CLEAN,
      publisher_id: STAFF,
      parent_video_id: null,
      model: 'seedance-2-5',
      provider: 'byteplus',
      prompt: 'Enhanced prompt sent to the model.',
      negative_prompt: null,
      options: {
        ratio: '9:16',
        duration: 15,
        resolution: '720p',
        generate_audio: true,
        watermark: false,
        heldUsageCents: 858,
        references: [
          { url: `https://stg.supabase.co/storage/v1/object/public/ai_videos/${STAFF}/uploads/bag.png`, role: 'reference_image', type: 'image' },
          { url: 'https://elsewhere.example/other.png', role: 'first_frame', type: 'image' },
        ],
      },
      credit_cost: 844,
    }
    const plan = {
      brief: { offer: 'Buy 1, get 1 free', shots: [{ startSec: 0, endSec: 2.7, action: 'Hand lifts the mug.', camera: 'Top-down' }] },
      plan: { durationSec: 15, spokenLines: [{ startSec: 0, endSec: 2.7, line: 'Stop ruining your morning brew.' }] },
      prompts: { plan: 'Plan prompt before enhance.', enhanced: 'Enhanced prompt sent to the model.' },
    }
    const page = () => ReviewVideoPage({ params: Promise.resolve({ videoId: VIDEO_ID }) })

    it('reads the prompt, settings, references and cost from the clean clip, and the plan from the row', async () => {
      mocks.videos.value = [testVideo({ plan })]
      mocks.generations.value = [captioned(), clean]
      mocks.ledger.value = [{ external_id: CLEAN, operation: 'video_generation', cost_usd: '3.751068', provider: 'byteplus' }]
      render(await page())
      const made = within(screen.getByTestId('how-it-was-made'))
      expect(made.getByTestId('made-prompt')).toHaveTextContent('Enhanced prompt sent to the model.')
      expect(made.getByText(/come from the clean clip/)).toBeInTheDocument()
      const settings = within(made.getByLabelText('Settings'))
      expect(settings.getByText('9:16')).toBeInTheDocument()
      expect(settings.getByText('720p')).toBeInTheDocument()
      const cost = within(made.getByLabelText('Cost'))
      expect(cost.getByText('$8.58')).toBeInTheDocument()
      expect(cost.getByText('$8.44')).toBeInTheDocument()
      expect(cost.getByText('$3.75')).toBeInTheDocument()
      expect(cost.getByText('Vendor cost, video (byteplus)')).toBeInTheDocument()
      // Only the clip owner's own ai_videos object is signed; the other host is never loaded.
      expect(mocks.createSignedUrls).toHaveBeenCalledWith('ai_videos', [`${STAFF}/uploads/bag.png`], 3600)
      expect(made.getByRole('img', { name: '@Image 1, Reference image' })).toHaveAttribute('src', expect.stringContaining('token='))
      expect(made.queryByRole('img', { name: /@Image 2/ })).toBeNull()
      expect(made.getByLabelText("Can't be shown")).toBeInTheDocument()
      expect(within(made.getByRole('list', { name: 'Shots' })).getByText('Hand lifts the mug.')).toBeInTheDocument()
      expect(within(made.getByRole('list', { name: 'Captions' })).getByText('Stop ruining your morning brew')).toBeInTheDocument()
      expect(within(made.getByRole('list', { name: 'Spoken lines' })).getByText(/Stop ruining your morning brew\./)).toBeInTheDocument()
      expect(made.getByText('Buy 1, get 1 free')).toBeInTheDocument()
    })

    it('falls back to the saved file when its clean clip is missing', async () => {
      mocks.videos.value = [testVideo({ plan })]
      mocks.generations.value = [captioned()]
      render(await page())
      const made = within(screen.getByTestId('how-it-was-made'))
      expect(made.getByText(/clean clip could not be found/)).toBeInTheDocument()
      expect(made.getByTestId('made-prompt')).toHaveTextContent('Captions burned in. Enhanced prompt.')
    })

    it('without a saved plan, still shows the clip and the burned-in captions, and no plan toggle', async () => {
      mocks.videos.value = [testVideo()]
      mocks.generations.value = [captioned(), clean]
      render(await page())
      const made = within(screen.getByTestId('how-it-was-made'))
      expect(made.getByTestId('made-prompt')).toHaveTextContent('Enhanced prompt sent to the model.')
      expect(made.queryByRole('button', { name: 'Show plan prompt' })).toBeNull()
      expect(made.queryByRole('list', { name: 'Shots' })).toBeNull()
      expect(within(made.getByRole('list', { name: 'Captions' })).getByText('Stop ruining your morning brew')).toBeInTheDocument()
    })

    it('copies the prompt that is showing, and the plan prompt after the toggle', async () => {
      const writeText = vi.fn(async () => {})
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
      mocks.videos.value = [testVideo({ plan })]
      mocks.generations.value = [captioned(), clean]
      render(await page())
      const user = userEvent.setup()
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
      await user.click(screen.getByRole('button', { name: 'Copy prompt sent' }))
      expect(writeText).toHaveBeenLastCalledWith('Enhanced prompt sent to the model.')
      expect(await screen.findByText('Copied')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Show plan prompt' }))
      expect(screen.getByTestId('made-prompt')).toHaveTextContent('Plan prompt before enhance.')
      await user.click(screen.getByRole('button', { name: 'Copy plan prompt' }))
      expect(writeText).toHaveBeenLastCalledWith('Plan prompt before enhance.')
    })

    it('stays up when the cost ledger read fails, and shows the vendor cost as not recorded', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      mocks.videos.value = [testVideo({ plan })]
      mocks.generations.value = [captioned(), clean]
      mocks.ledgerError.value = { message: 'ledger down' }
      render(await page())
      const made = within(screen.getByTestId('how-it-was-made'))
      expect(made.getByTestId('made-prompt')).toHaveTextContent('Enhanced prompt sent to the model.')
      expect(within(made.getByLabelText('Cost')).queryByText('$3.75')).toBeNull()
      expect(within(made.getByLabelText('Cost')).getAllByText('Not recorded').length).toBeGreaterThan(0)
      log.mockRestore()
    })

    it('still shows the video when the plan column is missing', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      mocks.planMissing.value = true
      mocks.videos.value = [testVideo({ plan })]
      mocks.generations.value = [captioned(), clean]
      render(await page())
      expect(screen.getByRole('heading', { name: 'Reveal' })).toBeInTheDocument()
      expect(screen.getByTestId('how-it-was-made')).toBeInTheDocument()
      expect(screen.queryByRole('list', { name: 'Shots' })).toBeNull()
      log.mockRestore()
    })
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

    it('ENG-2100: "This applies to every brand" on a Fix proposes one universal lesson after the brand lesson', async () => {
      mocks.videos.value = [testVideo()]
      const result = await save({ verdict: 'fix', comment: 'Never open on a talking head with no caption', universal: 'yes' })
      await flushAfter()
      expect(result).toEqual({
        status: 'saved',
        note: 'This comment will also become a lesson for this brand. It is also proposed as a lesson for every brand, on Ad review → Universal lessons. Andre approves it first.',
      })
      expect(mocks.recordRejectionLearning).toHaveBeenCalledTimes(1)
      expect(mocks.proposeUniversalLesson).toHaveBeenCalledTimes(1)
      expect(mocks.proposeUniversalLesson).toHaveBeenCalledWith(expect.anything(), {
        reviewId: 'review-1',
        proposedBy: STAFF,
        comment: 'Never open on a talking head with no caption',
      })
    })

    it('ENG-2100: a proposal that is skipped says why', async () => {
      mocks.videos.value = [testVideo()]
      mocks.proposeUniversalLesson.mockResolvedValueOnce({ skipped: 'the comment could not be made into a rule for every brand' })
      const result = await save({ verdict: 'drop', comment: 'The label is wrong', universal: 'yes' })
      expect(result).toEqual({
        status: 'saved',
        note: 'This comment will also become a lesson for this brand. It was not proposed for every brand: the comment could not be made into a rule for every brand.',
      })
    })

    it('ENG-2100: no universal proposal without the tick, for a Keep, or without a comment', async () => {
      mocks.videos.value = [testVideo()]
      await save({ verdict: 'fix', comment: 'Slow start' })
      await save({ verdict: 'keep', comment: 'Great', universal: 'yes' })
      await save({ verdict: 'drop', comment: '  ', universal: 'yes' })
      await flushAfter()
      expect(mocks.proposeUniversalLesson).not.toHaveBeenCalled()
    })

    it('ENG-2099: a keep with a yes is a good example and still makes no lesson', async () => {
      mocks.videos.value = [testVideo()]
      const result = await saveAdReview({ status: 'idle' }, form({ videoId: VIDEO_ID, verdict: 'keep', stopScrolling: 'yes', comment: 'Love the pour' }))
      await flushAfter()
      expect(result).toEqual({ status: 'saved', note: 'This ad is now a good example for this brand’s video ad plans and Enhance, for 30 days (the newest 5 are used).' })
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
