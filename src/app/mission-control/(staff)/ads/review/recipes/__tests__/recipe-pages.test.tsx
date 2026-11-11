import { render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const AD = '0f3c1a52-2b6e-4f1e-9a51-6f1f0c9b1d2a'
const STAFF = 'staff-user-1'
const UPDATED = '2026-11-06T05:19:44.977+00:00'

const mocks = vi.hoisted(() => ({
  user: { value: null as null | { id: string } },
  isStaff: { value: true as boolean | null },
  reviews: { value: [] as Record<string, unknown>[] },
  reviewsError: { value: null as null | { message: string } },
  inserts: vi.fn(),
  writes: vi.fn(),
  createSignedUrls: vi.fn(),
  serviceCreated: vi.fn(),
  revalidatePath: vi.fn(),
}))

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

const recipe = {
  kind: 'video',
  lengthSeconds: 14.4,
  template: { id: 'talking-head', name: 'Talking head' },
  cast: 'one person',
  shots: [
    { n: 1, startSec: 0, endSec: 2.1, shows: 'Hands lift the sneaker out of the box', camera: 'close-up', transition: 'hard cut', frame: `frames/${AD}/1.jpg` },
    { n: 2, startSec: 2.1, endSec: 14.4, shows: 'Creator talks to camera', camera: 'selfie', transition: 'none', frame: `frames/${AD}/2.jpg` },
  ],
  transcript: [{ startSec: 0, endSec: 2, text: 'These are the gliders.', speaker: 'voiceover' }],
  onScreenText: [{ startSec: 0, endSec: 2, text: 'These are the gliders' }],
  howToMake: [],
  sound: { source: 'original sound', energy: 'medium' },
  structure: {
    hook: { startSec: 0, endSec: 2.1, what: 'Unboxing' },
    beats: [
      { job: 'hook', startSec: 0, endSec: 2.1, shots: [1], said: ['These are the gliders.'], onScreen: ['These are the gliders'] },
      { job: 'cta', startSec: 2.1, endSec: 14.4, shots: [2], said: [], onScreen: [] },
    ],
    offer: { atSec: null, what: null },
    cta: { atSec: 12, what: 'Shop' },
  },
  ourVersion: {
    hook: 'Meet my new go-to sneakers.',
    problem: null,
    cta: 'Shop Knit Sneakers',
    product: "our test brand's sneaker",
    goal: 'sales',
    style: 'phone-ugc',
    person: 'Casual creator',
    script: [{ startSec: 0, endSec: 2.1, line: 'Meet my new go-to sneakers.' }],
    onScreen: [{ startSec: 0, endSec: 2.1, text: 'Meet my new go-to sneakers' }],
  },
}

const breakdownRow = () => ({
  ad_item_id: AD,
  summary: 'Allbirds recipe\nplan_ad: talking-head · phone-ugc',
  recipe,
  template_id: 'talking-head',
  template_confidence: 0.71,
  created_at: '2026-11-04T00:00:00Z',
  updated_at: UPDATED,
  kind: 'video',
  length: '14.4',
  template: 'Talking head',
  shot: `frames/${AD}/1.jpg`,
  still: null,
})
const adRow = {
  id: AD,
  category: 'sneakers',
  advertiser: 'Allbirds',
  source: 'meta_ad_library',
  media_type: 'VIDEO',
  length_seconds: 14.4,
  storage_paths: ['sneakers/meta_ad_library/1.mp4'],
  labels: {},
  pulled_at: '2026-11-03T00:00:00Z',
  link: 'https://example.test/ad',
}

function query(table: string) {
  const filters: Array<[string, unknown]> = []
  const result = () => {
    if (table === 'ad_recipe_reviews') {
      if (mocks.reviewsError.value) return { data: null, error: mocks.reviewsError.value }
      return { data: mocks.reviews.value.filter((r) => filters.every(([k, v]) => r[k] === v)), error: null }
    }
    if (table === 'ad_breakdowns') return { data: [breakdownRow()], error: null }
    if (table === 'ad_library_items') return { data: [adRow], error: null }
    if (table === 'publishers') return { data: [{ id: STAFF, display_name: 'Ken', name: null }], error: null }
    return { data: [], error: null }
  }
  const q: Record<string, unknown> = {}
  for (const m of ['select', 'order', 'limit', 'in']) q[m] = () => q
  q.eq = (k: string, v: unknown) => {
    filters.push([k, v])
    return q
  }
  q.insert = async (row: unknown) => {
    mocks.inserts(table, row)
    return { error: null }
  }
  for (const m of ['update', 'upsert', 'delete']) q[m] = (...args: unknown[]) => mocks.writes(table, m, args)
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
    rpc: async () => ({ data: mocks.isStaff.value, error: null }),
  }),
  createServiceClient: async () => {
    mocks.serviceCreated()
    return {
      from: query,
      storage: { from: (bucket: string) => ({ createSignedUrls: (p: string[], ttl: number) => mocks.createSignedUrls(bucket, p, ttl) }) },
    }
  },
}))

import RecipeListPage from '../page'
import RecipeDetailPage from '../[adId]/page'
import { saveRecipeReview } from '../[adId]/actions'
import AdDetailPage from '../../../[adId]/page'

const review = (over: Record<string, unknown> = {}) => ({
  id: '9a9a9a9a-2b6e-4f1e-9a51-6f1f0c9b1d2a',
  ad_item_id: AD,
  verdict: 'keep',
  comment: '',
  lines: null,
  recipe_updated_at: UPDATED,
  reviewer_id: STAFF,
  created_at: '2026-11-11T03:00:00Z',
  ...over,
})

const form = (fields: Record<string, string>) => {
  const f = new FormData()
  for (const [k, v] of Object.entries({ adItemId: AD, basedOn: '', ...fields })) f.set(k, v)
  return f
}
const idle = { status: 'idle' } as const

beforeEach(() => {
  vi.clearAllMocks()
  mocks.user.value = { id: STAFF }
  mocks.isStaff.value = true
  mocks.reviews.value = []
  mocks.reviewsError.value = null
  mocks.createSignedUrls.mockImplementation(async (_b: string, paths: string[]) => ({
    data: paths.map((p) => ({ path: p, signedUrl: `https://signed.test/${p}?token=x`, error: null })),
    error: null,
  }))
})

describe('staff gate', () => {
  it('sends a logged-out visitor to login and a non-staff user to the dashboard, before any service read', async () => {
    mocks.user.value = null
    await expect(RecipeListPage()).rejects.toThrow('REDIRECT:/auth/login')
    mocks.user.value = { id: 'someone' }
    mocks.isStaff.value = false
    await expect(RecipeListPage()).rejects.toThrow('REDIRECT:/dashboard')
    await expect(RecipeDetailPage({ params: Promise.resolve({ adId: AD }) })).rejects.toThrow('REDIRECT:/dashboard')
    await expect(saveRecipeReview(idle, form({ verdict: 'keep' }))).rejects.toThrow('REDIRECT:/dashboard')
    expect(mocks.serviceCreated).not.toHaveBeenCalled()
    expect(mocks.inserts).not.toHaveBeenCalled()
  })
})

describe('Recipe check list', () => {
  it('lists recipes with their verdict and both tabs', async () => {
    render(await RecipeListPage())
    expect(screen.getByRole('link', { name: 'Test videos' })).toHaveAttribute('href', '/mission-control/ads/review')
    expect(screen.getByRole('link', { name: 'Recipes' })).toHaveAttribute('aria-current', 'page')
    const row = screen.getByTestId(`recipe-row-${AD}`)
    expect(within(row).getByText('Allbirds')).toBeInTheDocument()
    expect(within(row).getByText('Not checked')).toBeInTheDocument()
    expect(screen.getByText('1 recipes · 0 checked · 0 kept')).toBeInTheDocument()
  })

  it('still works when the reviews table is missing (production)', async () => {
    mocks.reviewsError.value = { message: 'relation "ad_recipe_reviews" does not exist' }
    render(await RecipeListPage())
    expect(screen.getByTestId(`recipe-row-${AD}`)).toBeInTheDocument()
    expect(screen.getByText(/aren.t set up on this database yet/)).toBeInTheDocument()
  })
})

describe('Recipe check detail', () => {
  it('shows the video, a frame per shot, the lines and the form', async () => {
    render(await RecipeDetailPage({ params: Promise.resolve({ adId: AD }) }))
    expect(screen.getByLabelText('Allbirds video')).toHaveAttribute('src', expect.stringContaining('token='))
    expect(screen.getByAltText('Shot 1')).toHaveAttribute('src', expect.stringContaining(`frames/${AD}/1.jpg`))
    expect(within(screen.getByTestId('shot-2')).getByText('Creator talks to camera')).toBeInTheDocument()
    expect(screen.getByTestId('recipe-timeline')).toBeInTheDocument()
    expect(screen.getAllByText('Meet my new go-to sneakers.').length).toBeGreaterThan(0)
    expect(screen.getByRole('form', { name: 'Your review' })).toBeInTheDocument()
    expect(screen.getByText('No reviews yet.')).toBeInTheDocument()
  })
})

describe('saveRecipeReview', () => {
  it('saves a Keep as a new row with the reviewer and recipe version from the server', async () => {
    const res = await saveRecipeReview(idle, form({ verdict: 'keep', comment: 'Good' }))
    expect(res).toEqual({ status: 'saved', verdict: 'keep' })
    expect(mocks.inserts).toHaveBeenCalledWith('ad_recipe_reviews', expect.objectContaining({
      ad_item_id: AD,
      verdict: 'keep',
      comment: 'Good',
      reviewer_id: STAFF,
      recipe_updated_at: UPDATED,
      lines: expect.objectContaining({ hook: 'Meet my new go-to sneakers.' }),
    }))
    expect(mocks.writes).not.toHaveBeenCalled()
  })

  it('saves a Fix with an edited line, and refuses edits with Keep', async () => {
    const fix = await saveRecipeReview(idle, form({ verdict: 'fix', comment: 'Shorter hook', 'line.hook': 'New knit sneakers.' }))
    expect(fix).toEqual({ status: 'saved', verdict: 'fix' })
    expect(mocks.inserts.mock.calls[0][1].lines.hook).toBe('New knit sneakers.')

    const keepWithEdit = await saveRecipeReview(idle, form({ verdict: 'keep', 'line.hook': 'Sneaky edit' }))
    expect(keepWithEdit).toEqual({ status: 'error', message: 'To change lines, choose Fix. Then press Keep to approve them.' })
    expect(mocks.inserts).toHaveBeenCalledTimes(1)
  })

  it('carries the fixed lines forward when Keep is pressed after a Fix', async () => {
    const fixed = review({ verdict: 'fix', comment: 'Shorter hook', lines: { ...recipe.ourVersion, hook: 'New knit sneakers.' } })
    mocks.reviews.value = [fixed]
    const res = await saveRecipeReview(idle, form({ verdict: 'keep', basedOn: fixed.id as string }))
    expect(res.status).toBe('saved')
    expect(mocks.inserts.mock.calls[0][1].lines.hook).toBe('New knit sneakers.')
  })

  it('refuses a save when someone reviewed the recipe after the page loaded', async () => {
    mocks.reviews.value = [review()]
    const res = await saveRecipeReview(idle, form({ verdict: 'keep', basedOn: '' }))
    expect(res).toEqual({ status: 'error', message: expect.stringContaining('Someone saved a review') })
    expect(mocks.inserts).not.toHaveBeenCalled()
  })

  it('refuses to save when the reviews table is missing, without crashing', async () => {
    mocks.reviewsError.value = { message: 'relation "ad_recipe_reviews" does not exist' }
    const res = await saveRecipeReview(idle, form({ verdict: 'keep' }))
    expect(res).toEqual({ status: 'error', message: 'Recipe reviews are not set up on this database yet.' })
    expect(mocks.inserts).not.toHaveBeenCalled()
  })
})

describe('staff Ads page: only kept recipes go to the ad planner', () => {
  it('blocks the brief for a recipe that is not kept, and hides the plan_ad lines of the summary', async () => {
    render(await AdDetailPage({ params: Promise.resolve({ adId: AD }) }))
    expect(screen.getByTestId('planner-brief-blocked')).toHaveTextContent('Not approved for the ad planner')
    expect(screen.queryByTestId('planner-brief')).toBeNull()
    expect(screen.getByText(/plan_ad: shown once the recipe is kept/)).toBeInTheDocument()
    // ENG-2019: frames, timeline and beat table.
    expect(screen.getByAltText('Shot 1')).toBeInTheDocument()
    expect(screen.getByTestId('recipe-timeline')).toBeInTheDocument()
    expect(within(screen.getByTestId('beat-table')).getByText('These are the gliders.')).toBeInTheDocument()
  })

  it('offers the brief rebuilt from the approved lines once kept', async () => {
    mocks.reviews.value = [review({ lines: { ...recipe.ourVersion, hook: 'New knit sneakers.' } })]
    render(await AdDetailPage({ params: Promise.resolve({ adId: AD }) }))
    const brief = screen.getByTestId('planner-brief')
    expect(brief).toHaveTextContent('"hook": "New knit sneakers."')
    expect(screen.queryByTestId('planner-brief-blocked')).toBeNull()
  })

  it('treats a Keep from before a rebuild as not kept', async () => {
    mocks.reviews.value = [review({ recipe_updated_at: '2026-11-01T00:00:00Z' })]
    render(await AdDetailPage({ params: Promise.resolve({ adId: AD }) }))
    expect(screen.getByTestId('planner-brief-blocked')).toHaveTextContent('Check again')
  })

  it('blocks the brief when the reviews table is missing (production)', async () => {
    mocks.reviewsError.value = { message: 'relation "ad_recipe_reviews" does not exist' }
    render(await AdDetailPage({ params: Promise.resolve({ adId: AD }) }))
    expect(screen.getByTestId('planner-brief-blocked')).toBeInTheDocument()
  })
})
