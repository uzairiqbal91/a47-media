import { cleanup, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const ID_A = '0f3c1a52-2b6e-4f1e-9a51-6f1f0c9b1d2a'
const ID_B = '1a2b3c4d-2b6e-4f1e-9a51-6f1f0c9b1d2b'

const mocks = vi.hoisted(() => ({
  user: { value: null as null | { id: string } },
  isStaff: { value: true as boolean | null, error: null as null | { message: string } },
  rows: { value: [] as Record<string, unknown>[] },
  breakdowns: { value: [] as Record<string, unknown>[], error: null as null | { message: string } },
  sounds: { value: [] as Record<string, unknown>[] },
  ledger: { value: [] as Record<string, unknown>[] },
  deep: { value: [] as Record<string, unknown>[] },
  createSignedUrls: vi.fn(),
  writes: vi.fn(),
  serviceCreated: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`)
  },
  notFound: () => {
    throw new Error('NOT_FOUND')
  },
}))

function query(table: string) {
  const result = () =>
    table === 'ad_library_items'
      ? { data: mocks.rows.value, error: null }
      : table === 'ad_library_sounds'
        ? { data: mocks.sounds.value, error: null }
        : table === 'workspace_cost_ledger'
          ? { data: mocks.ledger.value, error: null }
          : table === 'ad_deep_breakdowns'
            ? { data: mocks.deep.value, error: null }
            : { data: mocks.breakdowns.error ? null : mocks.breakdowns.value, error: mocks.breakdowns.error }
  const q: Record<string, unknown> = {}
  for (const m of ['select', 'order', 'limit', 'eq', 'is', 'in', 'gte', 'not', 'range']) q[m] = () => q
  for (const m of ['insert', 'update', 'upsert', 'delete']) q[m] = (...args: unknown[]) => mocks.writes(table, m, args)
  q.maybeSingle = async () => {
    const r = result()
    return { data: r.data?.[0] ?? null, error: r.error }
  }
  q.then = (resolve: (v: unknown) => unknown) => resolve(result())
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

import AdsPage from '../page'
import AdDetailPage from '../[adId]/page'

const row = (over: Record<string, unknown>) => ({
  category: 'coffee',
  advertiser: 'dunkin',
  source: 'tiktok_competitor_profile',
  searched_for: null,
  link: 'https://www.tiktok.com/@dunkin/video/1',
  media_type: 'VIDEO',
  text: 'she always answr',
  cta: null,
  started_at: new Date(Date.now() - 5 * 86_400_000).toISOString(),
  days_running: 5,
  versions: null,
  length_seconds: 8,
  plays: 100_000,
  likes: 5_000,
  comments: 100,
  shares: 200,
  saves: 300,
  engagement_rate: 0.056,
  storage_paths: ['coffee/tiktok_competitor_profile/1.mp4'],
  unreadable_reason: null,
  labels: { hook: { description: 'A glazed Munchkin on FaceTime', type: 'humour-meme' }, format: 'slideshow', trend: 'FaceTime call meme' },
  pulled_at: '2026-11-04T00:00:00Z',
  ctr: null,
  language: 'en',
  ...over,
})

describe('/mission-control/ads (ENG-1883)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.user.value = { id: 'staff-1' }
    mocks.isStaff.value = true
    mocks.isStaff.error = null
    mocks.breakdowns.value = []
    mocks.breakdowns.error = null
    mocks.sounds.value = []
    mocks.ledger.value = []
    mocks.deep.value = []
    mocks.rows.value = [
      row({ id: ID_A, plays: 900_000 }),
      row({ id: ID_B, advertiser: 'starbucks', plays: 50_000, storage_paths: [], unreadable_reason: 'File over 50 MB' }),
    ]
    mocks.createSignedUrls.mockImplementation(async (_b: string, paths: string[]) => ({
      data: paths.map((p) => ({ path: p, signedUrl: `https://stg.supabase.co/storage/v1/object/sign/ad-library/${p}?token=t`, error: null })),
      error: null,
    }))
  })

  it('sends a logged-out visitor to login before reading anything', async () => {
    mocks.user.value = null
    await expect(AdsPage({ searchParams: Promise.resolve({}) })).rejects.toThrow('REDIRECT:/auth/login')
    expect(mocks.serviceCreated).not.toHaveBeenCalled()
  })

  it.each([
    ['is_staff is false', false, null],
    ['is_staff is null', null, null],
    ['the is_staff RPC errors', null, { message: 'boom' }],
  ])('sends non-staff to /dashboard when %s, before any service-role read', async (_n, value, error) => {
    mocks.isStaff.value = value
    mocks.isStaff.error = error
    await expect(AdsPage({ searchParams: Promise.resolve({}) })).rejects.toThrow('REDIRECT:/dashboard')
    await expect(AdDetailPage({ params: Promise.resolve({ adId: ID_A }) })).rejects.toThrow('REDIRECT:/dashboard')
    expect(mocks.serviceCreated).not.toHaveBeenCalled()
  })

  it('lists the ads for staff with thumbnails from 1-hour signed links on the private bucket', async () => {
    render(await AdsPage({ searchParams: Promise.resolve({}) }))
    expect(screen.getByRole('heading', { name: 'Ad library' })).toBeInTheDocument()
    expect(screen.getByText('2 of 2 rows')).toBeInTheDocument()
    expect(mocks.createSignedUrls).toHaveBeenCalledWith('ad-library', ['coffee/tiktok_competitor_profile/1.mp4'], 3600)
    const links = screen.getAllByRole('link').filter((a) => a.getAttribute('href')?.startsWith('/mission-control/ads/'))
    expect(links.map((a) => a.getAttribute('href')).sort()).toEqual([`/mission-control/ads/${ID_A}`, `/mission-control/ads/${ID_B}`])
    expect(mocks.writes).not.toHaveBeenCalled()
  })

  it('filters by advertiser and search from the URL', async () => {
    render(await AdsPage({ searchParams: Promise.resolve({ advertiser: 'starbucks' }) }))
    expect(screen.getByText('1 of 2 rows')).toBeInTheDocument()
    expect(screen.getByTestId(`ad-row-${ID_B}`)).toBeInTheDocument()
  })

  it('still lists ads when the recipe table is missing', async () => {
    mocks.breakdowns.error = { message: 'relation "ad_breakdowns" does not exist' }
    render(await AdsPage({ searchParams: Promise.resolve({}) }))
    expect(screen.getByText('2 of 2 rows')).toBeInTheDocument()
  })

  it('tags each row, puts paid ads first, sinks "Not an ad", and filters by type (ENG-1892)', async () => {
    const ID_C = '2b3c4d5e-2b6e-4f1e-9a51-6f1f0c9b1d2c'
    mocks.rows.value = [
      row({
        id: ID_A,
        source: 'tiktok_trending_post',
        advertiser: 'meme-account',
        searched_for: '#sneakertok',
        plays: 9_000_000,
        labels: { isAd: false, isAdReason: 'An AI cartoon loop with no product.', famousPeople: true, famousNames: ['Greg Heffley'] },
      }),
      row({ id: ID_B, labels: { isAd: true, famousPeople: false } }),
      row({ id: ID_C, source: 'meta_ad_library', advertiser: 'Nike', days_running: 30, labels: { isAd: true, famousPeople: false } }),
    ]
    render(await AdsPage({ searchParams: Promise.resolve({}) }))
    const order = screen.getAllByTestId(/^ad-row-/).map((el) => el.getAttribute('data-testid'))
    expect(order).toEqual([`ad-row-${ID_C}`, `ad-row-${ID_B}`, `ad-row-${ID_A}`])
    const nike = within(screen.getByTestId(`ad-row-${ID_C}`))
    expect(nike.getByText('Paid ad')).toHaveAttribute('title', expect.stringMatching(/paid to show/))
    const meme = within(screen.getByTestId(`ad-row-${ID_A}`))
    expect(meme.getByText('Not an ad')).toHaveAttribute('title', expect.stringContaining('An AI cartoon loop'))
    expect(meme.getByText('Famous / character')).toHaveAttribute('title', expect.stringContaining('Greg Heffley'))
    expect(screen.getByText('What the tags mean')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Type' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Filters' })).toHaveAttribute('aria-expanded', 'false')
  })

  it('shows each row’s angle and tone, filters by them, and says what paid ads don’t make public (ENG-2008)', async () => {
    const ID_C = '2b3c4d5e-2b6e-4f1e-9a51-6f1f0c9b1d2c'
    const label = (value: string, confidence: number, why: string) => ({ value, confidence, why })
    mocks.rows.value = [
      row({
        id: ID_A,
        labels: { angle: label('how-to', 0.92, 'Captioned steps show how to make it.'), tone: label('informative', 0.8, 'Explains each step.') },
      }),
      row({ id: ID_B, engagement_rate: 0.02, labels: { angle: label('funny', 0.9, 'A skit.'), tone: label('funny', 0.9, 'Jokes.') } }),
      row({ id: ID_C, source: 'meta_ad_library', advertiser: 'Nike', plays: null, likes: null, engagement_rate: null, days_running: 45, versions: 3 }),
    ]
    render(await AdsPage({ searchParams: Promise.resolve({}) }))
    expect(screen.getByTestId(`ad-angle-tone-${ID_A}`)).toHaveTextContent('How-to or tutorial · Informative')
    const nike = within(screen.getByTestId(`ad-row-${ID_C}`))
    expect(nike.getByText(/Days running 45 · Versions 3/)).toHaveTextContent('Views, likes and clicks aren’t public for paid Meta ads.')
    expect(nike.queryByText(/Plays/)).toBeNull()
    for (const name of ['Angle', 'Tone']) expect(screen.getByRole('combobox', { name })).toBeInTheDocument()
    expect(screen.getByRole('spinbutton', { name: /Min\. engagement %/ })).toBeInTheDocument()
    expect(screen.getByRole('spinbutton', { name: /Min\. days running/ })).toBeInTheDocument()

    render(await AdsPage({ searchParams: Promise.resolve({ angle: 'how-to', minEng: '5' }) }))
    expect(screen.getByText('1 of 3 rows')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Filters (2)' })).toBeInTheDocument()
  })

  it('shows the angle and tone with their confidence and why on the ad’s page, and the paid-ad note (ENG-2008)', async () => {
    mocks.rows.value = [
      row({
        id: ID_A,
        source: 'meta_ad_library',
        labels: { angle: { value: 'promo', confidence: 0.7, why: 'Announces a sale.' }, tone: { value: 'hype', confidence: 0.65, why: 'Fast cuts.' } },
      }),
    ]
    render(await AdDetailPage({ params: Promise.resolve({ adId: ID_A }) }))
    expect(screen.getByText('Promo or offer · 0.70 — Announces a sale.')).toBeInTheDocument()
    expect(screen.getByText('Hype · 0.65 — Fast cuts.')).toBeInTheDocument()
    expect(screen.getByTestId('paid-metrics-note')).toHaveTextContent('Views, likes and clicks aren’t public')
  })

  it('shows each TikTok row’s sound, filters by it, and shows the Sound section (ENG-2480)', async () => {
    const day = 86_400_000
    const checked = new Date(Date.now() - day).toISOString()
    mocks.rows.value = [
      row({ id: ID_A, musicId: '7569170629427513360', musicName: 'Restless', musicAuthor: 'untitled', musicOriginal: 'false' }),
      row({ id: ID_B, advertiser: 'starbucks', musicId: '7700636952709565198', musicName: 'original sound', musicAuthor: 'Starbucks', musicOriginal: 'true' }),
    ]
    mocks.sounds.value = [
      { music_id: '7569170629427513360', video_count: 19_700, checked_at: checked, video_count_prev: 12_000, checked_at_prev: new Date(Date.now() - 8 * day).toISOString() },
    ]
    render(await AdsPage({ searchParams: Promise.resolve({}) }))
    expect(screen.getByTestId(`ad-sound-${ID_A}`)).toHaveTextContent('Sound: Restless by untitled · licensed music · 19.7K videos · Trending')
    expect(screen.getByTestId(`ad-sound-${ID_B}`)).toHaveTextContent('Sound: Original sound by Starbucks')
    expect(within(screen.getByTestId(`ad-row-${ID_A}`)).getByText('Trending sound')).toHaveAttribute('title', expect.stringContaining('500 videos'))
    expect(within(screen.getByTestId(`ad-row-${ID_B}`)).queryByText('Trending sound')).toBeNull()
    expect(screen.getByRole('combobox', { name: 'Sound' })).toBeInTheDocument()
    expect(screen.queryByTestId('ad-sound-paused')).toBeNull()

    render(await AdsPage({ searchParams: Promise.resolve({ sound: 'trending' }) }))
    expect(screen.getByText('1 of 2 rows')).toBeInTheDocument()

    cleanup()
    render(await AdDetailPage({ params: Promise.resolve({ adId: ID_A }) }))
    expect(screen.getByRole('link', { name: /Restless by untitled/ })).toHaveAttribute('href', 'https://www.tiktok.com/music/Restless-7569170629427513360')
    expect(screen.getByText(/^19\.7K videos \(checked/)).toBeInTheDocument()
    expect(screen.getByText('+7.7K videos in 7 days (+64%)')).toBeInTheDocument()
    expect(screen.getByTestId('ad-sound-help')).toHaveTextContent('checked weekly')
  })

  it('shows the deep breakdown with sources, the transcript and what to keep, and filters by it (ENG-2480)', async () => {
    mocks.rows.value = [
      row({ id: ID_A, labels: { deep: { kind: 'unboxing', humour: true, culturalRef: true, musicMood: 'suspenseful' } } }),
      row({ id: ID_B, advertiser: 'starbucks', labels: { deep: { kind: 'how-to', humour: false, culturalRef: false } } }),
    ]
    mocks.deep.value = [
      {
        version: 1,
        cost_usd: 0.068,
        updated_at: '2026-11-30T07:00:00Z',
        breakdown: {
          kind: { main: 'unboxing', also: ['pov'], confidence: 0.98, why: 'Hands open a box.' },
          humour: { present: true, types: ['relatable'], confidence: 0.8, why: 'Begging audio.' },
          culturalRefs: [
            { ref: "please don't be ugly", type: 'trend format', meaning: 'A begging sound before a reveal.', webStatus: 'found', sources: [{ title: 'TikTok', url: 'https://www.tiktok.com/discover/x' }, { title: 'bad', url: 'javascript:alert(1)' }] },
          ],
          sound: { music: { mood: 'suspenseful' }, song: { title: null, status: 'Not found' } },
          transcript: [{ startSec: 0.4, speaker: 'Speaker A', role: 'trend audio', layer: 'trend audio', text: "Please don't be ugly.", job: 'hook', flags: [] }],
          whyItWorks: 'Suspense, then payoff.',
          whatToKeep: ['Reveal on the gasp'],
        },
      },
    ]
    render(await AdDetailPage({ params: Promise.resolve({ adId: ID_A }) }))
    const deep = within(screen.getByTestId('deep-breakdown'))
    expect(deep.getByText(/Unboxing \+ POV · 0\.98 — Hands open a box\./)).toBeInTheDocument()
    expect(deep.getByRole('link', { name: /TikTok/ })).toHaveAttribute('href', 'https://www.tiktok.com/discover/x')
    expect(deep.queryByRole('link', { name: /bad/ })).toBeNull()
    expect(within(screen.getByTestId('deep-transcript')).getByText("Please don't be ugly.")).toBeInTheDocument()
    expect(screen.getByTestId('deep-keep')).toHaveTextContent('Reveal on the gasp')
    expect(deep.getByText('Not found from the sung words.')).toBeInTheDocument()

    cleanup()
    render(await AdsPage({ searchParams: Promise.resolve({ kind: 'unboxing', humour: '1', refs: '1' }) }))
    expect(screen.getByText('1 of 2 rows')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Filters (3)' })).toBeInTheDocument()
    cleanup()
    render(await AdsPage({ searchParams: Promise.resolve({ q: 'suspenseful' }) }))
    expect(screen.getByText('1 of 2 rows')).toBeInTheDocument()
  })

  it('shows Ken\'s v2 fields: hook layers, people, message, brand presence, words and remake notes (ENG-2480)', async () => {
    mocks.deep.value = [
      {
        version: 2,
        cost_usd: 0.07,
        updated_at: '2026-11-30T10:00:00Z',
        breakdown: {
          hook: { strongestLayer: 'visual', visual: 'Foam on his face', visualTechniques: ['mid-action'], ourPattern: 'H8', confidence: 0.8, why: 'Unexpected casting.' },
          people: { count: 1, roles: ['creator'], energy: 'high', eyeContact: 'talks to camera' },
          message: { promise: 'Clear skin', riskyClaims: ['Number one on TikTok Shop'] },
          brand: { feel: 'obvious ad', moments: [{ atSec: 0, what: 'Logo on the bottle' }] },
          measured: { wordsPerMinute: 180, youCount: 3, brandSaidAloud: { count: 2, firstSec: 1.2 } },
          remake: { howHard: 'easy', needs: ['one person'], risks: ['results claim'] },
          culturalRefs: [],
          transcript: [],
        },
      },
    ]
    render(await AdDetailPage({ params: Promise.resolve({ adId: ID_A }) }))
    const deep = within(screen.getByTestId('deep-breakdown'))
    expect(deep.getByText('visual · 0.80 — Unexpected casting.')).toBeInTheDocument()
    expect(deep.getByText('H8 Mid-action')).toBeInTheDocument()
    expect(deep.getByText('Number one on TikTok Shop')).toBeInTheDocument()
    expect(deep.getByText('2 times, first at 1.2s')).toBeInTheDocument()
    expect(deep.getByText('180 words a minute')).toBeInTheDocument()
    expect(deep.getByText('easy — one person')).toBeInTheDocument()
  })

  it('says when an ad has no deep breakdown yet (ENG-2480)', async () => {
    render(await AdDetailPage({ params: Promise.resolve({ adId: ID_A }) }))
    expect(screen.getByTestId('deep-breakdown-none')).toBeInTheDocument()
  })

  it('says the weekly sound check is paused when the month reached $50 (ENG-2480)', async () => {
    mocks.ledger.value = [{ cost_usd: 49.95 }]
    render(await AdsPage({ searchParams: Promise.resolve({}) }))
    expect(screen.getByTestId('ad-sound-paused')).toHaveTextContent('paused: monthly limit reached')
  })

  it('shows only one type when the Type filter is set', async () => {
    render(await AdsPage({ searchParams: Promise.resolve({ type: 'paid_ad' }) }))
    expect(screen.getByText('0 of 2 rows')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Filters (1)' })).toBeInTheDocument()
  })

  it('shows one ad with its player, labels and "No recipe yet", and no "Can we make it?" check', async () => {
    render(await AdDetailPage({ params: Promise.resolve({ adId: ID_A }) }))
    expect(screen.getByRole('heading', { name: 'dunkin' })).toBeInTheDocument()
    expect(screen.getByLabelText('dunkin video')).toHaveAttribute('src', expect.stringContaining('token='))
    expect(screen.getByText(/A glazed Munchkin on FaceTime/)).toBeInTheDocument()
    expect(screen.queryByText('Can we make it?')).toBeNull()
    expect(screen.getByText('No recipe yet.')).toBeInTheDocument()
    expect(mocks.writes).not.toHaveBeenCalled()
  })

  it('shows the recipe when there is one', async () => {
    mocks.breakdowns.value = [
      {
        summary: 'dunkin recipe summary',
        recipe: { template: { name: 'Reveal', why: 'Builds up' }, shots: [{ n: 1, startSec: 0, endSec: 2, shows: 'Donut close-up' }], ourVersion: { oneLiner: 'Our bag revealed' } },
        template_id: 'reveal',
        template_confidence: 0.6,
        created_at: '2026-11-04T00:00:00Z',
      },
    ]
    render(await AdDetailPage({ params: Promise.resolve({ adId: ID_A }) }))
    expect(screen.getByText(/Reveal \(0\.60\)/)).toBeInTheDocument()
    expect(screen.getByText(/Donut close-up/)).toBeInTheDocument()
    expect(screen.getByText('Our bag revealed')).toBeInTheDocument()
    expect(screen.queryByText('No recipe yet.')).toBeNull()
    // ENG-1881: the copy check was removed on 10 Nov, so the page no longer shows it.
    expect(screen.queryByText('Copy check')).toBeNull()
  })

  it('names an unreadable file instead of showing a player', async () => {
    render(await AdDetailPage({ params: Promise.resolve({ adId: ID_B }) }))
    expect(screen.getByText('File over 50 MB')).toBeInTheDocument()
  })

  it('404s an unknown or malformed id', async () => {
    await expect(AdDetailPage({ params: Promise.resolve({ adId: 'not-a-uuid' }) })).rejects.toThrow('NOT_FOUND')
    await expect(AdDetailPage({ params: Promise.resolve({ adId: '9f3c1a52-2b6e-4f1e-9a51-6f1f0c9b1d2a' }) })).rejects.toThrow('NOT_FOUND')
  })
})
