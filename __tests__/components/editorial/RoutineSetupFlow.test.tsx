/**
 * ENG-538 — "Set up my newsroom", the wizard.
 *
 * The claim this file exists to hold honest is the TAP COUNT. "Six taps, no typing" is the reason
 * this replaces a blank automation-instruction textarea at all, and it is only true if every step
 * opens already answered — which is a property of the rendered screens, not of the draft builder
 * that `routine-draft.test.ts` covers. So the default path is walked here, click by click, and the
 * request body it produces is asserted against the defaults.
 *
 * The rest is what a client can see and reach: the read-only context blocks that stop a step being a
 * question, the unavailable feeds shown WITH their reason rather than as a tickable option, the
 * review's "Change" jumping back to the right step, and the whole thing rendering on a phone.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))

import { RoutineSetupFlow } from '@/components/editorial/RoutineSetupFlow'
import {
  MAX_PIECES_PER_DAY,
  ROUTINE_DEFAULTS,
  OFF_LIMITS_KEYS,
  WATCHED_ACCOUNTS_MAX,
  WATCHED_ACCOUNTS_READ_PER_MORNING,
} from '@/lib/editorial/types'
import { OFF_LIMITS_PROMPTS, ROUTINE_OFF_LIMITS_PREFIX } from '@/lib/editorial/off-limits'

const WS = '11111111-1111-4111-8111-111111111111'
const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

const SUGGESTIONS = [
  {
    name: 'Khaleej Times — UAE',
    feedUrl: 'https://kt.example/uae.rss',
    homepageUrl: 'https://kt.example',
    tier: 'tier1',
    jurisdiction: 'UAE',
    note: 'The UAE daily most of the team already reads.',
    feedId: null,
    enabled: false,
    recommended: true,
    reason: 'One of the UAE dailies your readers already read.',
    why: 'region',
  },
  {
    name: "What's On Dubai",
    feedUrl: 'https://whatson.example/feed/',
    homepageUrl: 'https://whatson.example',
    tier: 'tier2',
    jurisdiction: 'UAE',
    note: 'Dubai listings and lifestyle.',
    feedId: null,
    enabled: false,
    recommended: false,
    reason: 'Colour, never the lead.',
    why: 'available',
  },
]

function context(overrides: Record<string, unknown> = {}) {
  return {
    routine: null,
    beat: 'UAE business and fintech · Readers: founders and finance teams',
    primaryBeats: ['UAE business'],
    audience: {
      resolved: { region: 'UAE', label: 'UAE residents', source: 'lens' },
      inferred: { region: 'UAE', label: 'UAE residents', source: 'lens' },
    },
    suggestions: SUGGESTIONS,
    customFeeds: [],
    tier1Publications: ['The National', 'Khaleej Times'],
    hasGuideline: true,
    ownBannedBeats: ['gambling — house rule'],
    offLimitsExtra: null,
    instagramConnected: true,
    instagramUsername: '@client',
    suggestedTimezone: 'Asia/Dubai',
    watchedAccountChecks: [],
    ...overrides,
  }
}

const savedRoutine = {
  id: 'routine-1',
  client_workspace_id: WS,
  owner_user_id: USER,
  status: 'active',
  timezone: 'Asia/Riyadh',
  morning_time: '07:15:00',
  deadline_time: '10:45:00',
  // One slot per piece — the rule the Save button enforces (ENG-645).
  slot_times: ['12:00:00'],
  max_pieces: 1,
  silence_cap: 2,
  publish_enabled: true,
  platforms: ['instagram'],
  scan_platforms: ['x'],
  format_preferences: { prefer_clip_reel: false },
  off_limits: { war_conflict: false },
  cleared_footage_accounts: [],
  weekend_max_pieces: 0,
  paused_at: null,
  paused_by: null,
  pause_reason: null,
  created_by: USER,
  updated_by: USER,
  created_at: '2026-09-01T00:00:00Z',
  updated_at: '2026-09-01T00:00:00Z',
  last_morning_run_date: null,
  last_weekly_review_week: null,
}

const fetchMock = vi.fn()

function mockFetch(ctx: Record<string, unknown>) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      return {
        ok: true,
        json: async () => ({
          routine: savedRoutine,
          feedChanges: [{ name: 'Khaleej Times — UAE', action: 'added' }],
          guideline: { status: 'mirrored', lines: 4 },
          primaryBeatsWritten: false,
        }),
      }
    }
    // ENG-597 — the handle check. Routed by URL rather than by method, because "add a feed" is a
    // POST too and answering the check with a feed payload would make every Add silently fail.
    if (init?.method === 'POST' && String(url).includes('/watched-accounts/check')) {
      const handle = normaliseTestHandle(JSON.parse(String(init.body)).handle)
      const stubbed = checkResponses.get(handle)
      if (stubbed) return { ok: stubbed.ok !== false, json: async () => stubbed.body }
      return {
        ok: true,
        json: async () => ({
          handle,
          status: 'readable',
          message: `${handle} checks out.`,
          can_add: true,
          cached: false,
          checked_at: new Date().toISOString(),
          first_ok_at: new Date().toISOString(),
          detail: { username: handle.replace(/^@/, ''), private: false, postsCount: 12 },
        }),
      }
    }
    // ENG-603 (U9) — the first card. Routed by URL before the generic POST branch, for the same
    // reason the handle check is: "add a feed" is a POST too, and answering run-now with a feed
    // payload would make the first card look like it succeeded in every test.
    if (init?.method === 'POST' && String(url).includes('/today/run-now')) {
      return runNowResponse ?? { ok: true, json: async () => ({ outcome: 'proposed' }) }
    }
    if (init?.method === 'POST') {
      return feedAddResponse ?? { ok: true, json: async () => ({ feed: { id: 'new-feed' } }) }
    }
    return { ok: true, json: async () => ctx }
  })
  vi.stubGlobal('fetch', fetchMock)
}

function normaliseTestHandle(raw: string): string {
  const bare = raw.trim().replace(/^@+/, '').toLowerCase()
  return bare ? `@${bare}` : ''
}

/** ENG-603 — override for `POST /today/run-now`. Null means "it worked". Cleared between tests. */
let runNowResponse: { ok: boolean; status?: number; json: () => Promise<unknown> } | null = null

/** ENG-638 — override for `POST /feeds` (add a publication). Null means "it was added". */
let feedAddResponse: { ok: boolean; status?: number; json: () => Promise<unknown> } | null = null

/** Per-handle overrides for the check endpoint. Cleared between tests. */
const checkResponses = new Map<string, { ok?: boolean; body: Record<string, unknown> }>()

function stubCheck(handle: string, body: Record<string, unknown>, ok = true) {
  checkResponses.set(normaliseTestHandle(handle), { ok, body })
}

/**
 * Type a handle, click "Check and add", and wait for the row to appear (or not).
 *
 * ENG-597 changed the interaction model: Add no longer creates a blank row for the client to type
 * into, because a handle that reaches the list untyped-into is exactly the handle that fails inside
 * a morning run three weeks later.
 */
async function checkAndAdd(handle: string, platform: 'Instagram' | 'TikTok' = 'Instagram') {
  // ENG-598 — the platform is chosen before the handle, because it decides which account the
  // handle even refers to.
  fireEvent.click(screen.getByRole('radio', { name: platform }))
  fireEvent.change(screen.getByLabelText('Handle to check'), { target: { value: handle } })
  fireEvent.click(screen.getByRole('button', { name: /Check and add/ }))
  await waitFor(() => {
    expect(screen.queryByRole('button', { name: /Checking/ })).not.toBeInTheDocument()
  })
}

/** `useViewport` reads `matchMedia(...).matches`; `true` is a phone. */
function setViewport(isPhone: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: isPhone,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
}

/** Wait for the first step to be on screen. */
async function ready() {
  await screen.findByRole('heading', { name: 'Your beat' })
}

beforeEach(() => {
  vi.clearAllMocks()
  checkResponses.clear()
  runNowResponse = null
  feedAddResponse = null
  // ENG-639 — the draft lives in the browser between visits; a test must not inherit another's.
  window.localStorage.clear()
  setViewport(false)
  mockFetch(context())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

/**
 * ENG-596 — the watch list is its own step, and it says its own cap.
 *
 * It used to sit at the bottom of "Formats and footage" under a heading about reels, and the only
 * cap on it was `.max(20)` on the route — so a 21st row returned 400 for the WHOLE save, with
 * nothing on screen naming the cause. A client lost every other answer on the form to a limit they
 * were never shown.
 */
describe('Accounts we watch (ENG-596)', () => {
  async function toWatchlist() {
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'Accounts we watch' })
  }

  it('sits between what we read and the ban list', async () => {
    await toWatchlist()
    expect(screen.getByText(/Step 3 of 6 · Accounts we watch/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Check and add/ })).toBeInTheDocument()
  })

  it('stops at the cap, and says so before the save does', async () => {
    await toWatchlist()
    for (let i = 0; i < WATCHED_ACCOUNTS_MAX; i += 1) await checkAndAdd(`@account${i}`)

    expect(screen.getAllByRole('button', { name: /^Remove account/ })).toHaveLength(WATCHED_ACCOUNTS_MAX)
    // ENG-597 — at the cap the whole add control is gone, not merely disabled. There is no blank
    // row left behind to type into, so a disabled button would be the only thing on screen and it
    // would say nothing about why.
    expect(screen.queryByRole('button', { name: /Check and add/ })).not.toBeInTheDocument()
    // Matched on the CAP clause, not the bare number: at ten ticked accounts the read-cap warning
    // says "10 accounts are ticked for ideas" too, and both are correct.
    expect(
      screen.getByText(new RegExp(`That is ${WATCHED_ACCOUNTS_MAX} accounts, the most you can add`)),
    ).toBeInTheDocument()
  })

  it('says how many accounts the morning ACTUALLY reads, when that is fewer than are ticked', async () => {
    /**
     * ⚠ TWO DIFFERENT NUMBERS — and after ENG-599 they are the SAME number for anyone adding
     * accounts today. `WATCHED_ACCOUNTS_MAX` (10) is how many a client may STORE;
     * `WATCHED_ACCOUNTS_READ_PER_MORNING` was 5 and Andre raised it to 10 on the measurement that
     * reading 5 left one morning in 8 with nothing on the card.
     *
     * So this warning can no longer be reached by ADDING accounts — the add control disappears at
     * the storage cap, before a client can tick an eleventh. Its one remaining case is a list that
     * predates the cap, which is A47 News: 11 stored accounts, of which the morning reads 10.
     * Built from stored context rather than by clicking, because clicking can no longer get there.
     */
    const overCap = Array.from({ length: WATCHED_ACCOUNTS_READ_PER_MORNING + 1 }, (_, i) => ({
      platform: 'instagram',
      handle: `@legacy${i}`,
      read_for_ideas: true,
      clips_allowed: false,
    }))
    mockFetch(context({ routine: { ...savedRoutine, cleared_footage_accounts: overCap } }))
    await toWatchlist()

    expect(
      screen.getByText(new RegExp(`each morning I read\\s+${WATCHED_ACCOUNTS_READ_PER_MORNING}\\s+of them`, 'i')),
    ).toBeInTheDocument()
  })

  it('no longer nags a client who is merely at the storage cap (ENG-599)', async () => {
    // With the read cap raised to equal the storage cap, ten stored accounts are ten accounts READ.
    // Telling that client "each morning I read 10 of them" as though something were being dropped
    // would be a warning about nothing.
    const atCap = Array.from({ length: WATCHED_ACCOUNTS_MAX }, (_, i) => ({
      platform: 'instagram',
      handle: `@full${i}`,
      read_for_ideas: true,
      clips_allowed: false,
    }))
    mockFetch(context({ routine: { ...savedRoutine, cleared_footage_accounts: atCap } }))
    await toWatchlist()

    expect(screen.queryByText(/each morning I read/i)).not.toBeInTheDocument()
  })

  it('a new row claims no footage licence', async () => {
    // A licence should be an act, not what happens when somebody adds an account. The note field
    // only appears once the client explicitly ticks "we may use their clips".
    await toWatchlist()
    await checkAndAdd('@variety')
    expect(screen.getByLabelText('Read posts for ideas 1')).toBeChecked()
    expect(screen.getByLabelText('We may use their clips 1')).not.toBeChecked()
    expect(screen.queryByLabelText('How do we have permission 1')).not.toBeInTheDocument()
  })
})

describe('a handle is checked before it joins the list (ENG-597)', () => {
  async function toWatchlist() {
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'Accounts we watch' })
  }

  it('adds a handle that checks out, and marks it checked', async () => {
    await toWatchlist()
    await checkAndAdd('@variety')

    expect(screen.getByText('@variety')).toBeInTheDocument()
    expect(screen.getByText(/^Checked /)).toBeInTheDocument()
    // The box is cleared so the next handle can be typed straight in.
    expect(screen.getByLabelText('Handle to check')).toHaveValue('')
  })

  it('refuses a handle that does not check out, and says why', async () => {
    stubCheck('@varietty', {
      handle: '@varietty',
      status: 'not_found',
      message: 'I could not find @varietty. Check the spelling — a renamed or deleted account looks the same to me.',
      can_add: false,
    })
    await toWatchlist()
    await checkAndAdd('@varietty')

    expect(await screen.findByText(/could not find @varietty/)).toBeInTheDocument()
    // Nothing joined the list — that is the guarantee the whole step exists for.
    expect(screen.queryByRole('button', { name: /^Remove account/ })).not.toBeInTheDocument()
    // And the handle is STILL IN THE BOX. A client told to check the spelling cannot act on that
    // if we clear the field they were asked to correct.
    expect(screen.getByLabelText('Handle to check')).toHaveValue('@varietty')
  })

  it('does not report a private account as having posted nothing', async () => {
    // The copy twin of the parse-order bug: a private account reports `postsCount: 0`, so the
    // wrong branch would tell its owner they had not posted.
    stubCheck('@someone', {
      handle: '@someone',
      status: 'private',
      message: '@someone is private, so I cannot read what they post. Pick a public account instead.',
      can_add: false,
    })
    await toWatchlist()
    await checkAndAdd('@someone')

    const refusal = await screen.findByText(/@someone is private/)
    expect(refusal).toBeInTheDocument()
    expect(refusal.textContent).not.toMatch(/posted/i)
  })

  it('does not spend a check on a handle already on the list', async () => {
    await toWatchlist()
    await checkAndAdd('@variety')
    const afterFirst = fetchMock.mock.calls.filter(([url]) =>
      String(url).includes('/watched-accounts/check'),
    ).length

    // Same account, different spelling. Every check is a paid Apify run, and
    // `stampClearedFootageAccounts` would dedupe this away server-side anyway — so paying to learn
    // what is already on the screen buys nothing.
    await checkAndAdd('VARIETY')
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).includes('/watched-accounts/check')).length,
    ).toBe(afterFirst)
    expect(await screen.findByText(/already on the list/)).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^Remove account/ })).toHaveLength(1)
  })

  it('surfaces a rate-limit refusal instead of failing silently', async () => {
    stubCheck('@variety', { error: 'That is a lot of checks at once — try again in a moment.' }, false)
    await toWatchlist()
    await checkAndAdd('@variety')

    expect(await screen.findByText(/a lot of checks at once/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Remove account/ })).not.toBeInTheDocument()
  })

  it('shows an account saved before this check existed as unverified, not as broken', async () => {
    // A47 News holds eleven accounts added before U3. Badging them as failures would tell every
    // existing client their working list was broken by a release that changed nothing about it.
    mockFetch(
      context({
        routine: {
          ...savedRoutine,
          cleared_footage_accounts: [
            { platform: 'instagram', handle: '@legacy', read_for_ideas: true, clips_allowed: false },
          ],
        },
      }),
    )
    await toWatchlist()

    expect(screen.getByText('@legacy')).toBeInTheDocument()
    expect(screen.getByText('Not checked')).toBeInTheDocument()
    expect(screen.queryByText('Checked')).not.toBeInTheDocument()
  })
})

describe('the default path is SEVEN taps and no typing', () => {
  // ENG-596 — one more tap than before, because the watch list is its own step now. The count is
  // asserted rather than inferred: "everything is already answered" is the whole promise of this
  // wizard, and a step that quietly demands typing breaks it without breaking a heading assertion.
  it('Next ×5, Review, Save — and the body is the defaults', async () => {
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()

    let taps = 0
    const tap = (name: RegExp | string) => {
      fireEvent.click(screen.getByRole('button', { name }))
      taps += 1
    }

    tap(/^Next$/)
    await screen.findByRole('heading', { name: 'What to read' })
    tap(/^Next$/)
    await screen.findByRole('heading', { name: 'Accounts we watch' })
    tap(/^Next$/)
    await screen.findByRole('heading', { name: 'Off limits' })
    tap(/^Next$/)
    await screen.findByRole('heading', { name: 'Formats' })
    tap(/^Next$/)
    await screen.findByRole('heading', { name: 'When' })
    tap(/^Review$/)
    await screen.findByRole('heading', { name: 'Here is what I will do' })
    tap(/^Save and start$/)

    expect(taps).toBe(7)

    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(true)
    })
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')!
    const body = JSON.parse(put[1].body as string)

    expect(body).toMatchObject({
      timezone: ROUTINE_DEFAULTS.timezone,
      morning_time: ROUTINE_DEFAULTS.morning_time,
      deadline_time: ROUTINE_DEFAULTS.deadline_time,
      slot_times: [...ROUTINE_DEFAULTS.slot_times],
      max_pieces: ROUTINE_DEFAULTS.max_pieces,
      weekend_max_pieces: ROUTINE_DEFAULTS.weekend_max_pieces,
      publish_enabled: ROUTINE_DEFAULTS.publish_enabled,
      prefer_clip_reel: true,
      off_limits: { war_conflict: true, politics_elections: true, religion_beyond_practical: true, private_individuals_crime: true },
      // Tier 1 ticked, tier 2 left alone: the beat says business, not lifestyle.
      suggestion_feed_urls: ['https://kt.example/uae.rss'],
      primary_beats: ['UAE business'],
      cleared_footage_accounts: [],
      off_limits_extra: null,
    })
  })

  it('lands on a confirmation that names what happened, not a bare tick', async () => {
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    for (const name of [/^Next$/, /^Next$/, /^Next$/, /^Next$/, /^Next$/, /^Review$/, /^Save and start$/]) {
      fireEvent.click(screen.getByRole('button', { name }))
    }
    await screen.findByRole('heading', { name: 'Your newsroom is set up' })
    expect(screen.getByText(/Added Khaleej Times/)).toBeInTheDocument()
    expect(screen.getByText(/brand book now carries 4 off-limits lines/)).toBeInTheDocument()

    // ENG-603 — the exit relabels once the first card is made, because by then it is not a
    // generic destination, it is the thing they just watched being built.
    const exit = await screen.findByRole('button', { name: /See your first card/ })
    fireEvent.click(exit)
    expect(push).toHaveBeenCalledWith(`/w/${WS}/today`)
  })
})

describe('every step shows what the platform already knows', () => {
  it('shows the resolved beat read-only rather than asking for it', async () => {
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    expect(screen.getByText(/UAE business and fintech · Readers/)).toBeInTheDocument()
    // The chips are the ONLY editable part, and they are the only UI that writes `primary_beats`.
    expect(screen.getByLabelText('Anything the beat is missing?')).toBeInTheDocument()
    expect(screen.getByText('UAE business')).toBeInTheDocument()
  })

  it('names the brand book’s trusted publications as a HINT, never as a tickable source', async () => {
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'What to read' })

    // ENG-638 — a sentence a client can act on, not the field verbatim plus "they are not feeds".
    expect(
      screen.getByText(/Your brand book names The National and Khaleej Times as trusted/),
    ).toBeInTheDocument()
    expect(screen.queryByText(/They are not feeds/)).not.toBeInTheDocument()
    // And it is not one of the checkboxes.
    const boxes = screen.getAllByRole('checkbox').map((el) => el.textContent ?? '')
    expect(boxes.some((text) => text.includes('The National and Khaleej Times'))).toBe(false)
  })

  it('hides the brand-book line when the book names no publication (regulators, registries)', async () => {
    // Fintech Futures' book lists FCA, PRA, EBA, OCC, MAS — the server sends an empty list.
    mockFetch(context({ tier1Publications: [] }))
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'What to read' })

    expect(screen.queryByText(/Your brand book names/)).not.toBeInTheDocument()
    expect(screen.queryByText(/brand notes mention/)).not.toBeInTheDocument()
  })

  it('the kind picker says what each choice DOES, without "UAE" (ENG-638)', async () => {
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'What to read' })

    expect(screen.getByRole('radio', { name: /Main news source/ })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /Lifestyle & listings/ })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /World news/ })).toBeInTheDocument()
    // The PICKER, not the page: Al Jazeera's own card calls itself a "second international wire".
    expect(screen.queryByRole('radio', { name: /UAE paper of record/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: /international wire/i })).not.toBeInTheDocument()
  })

  it('says "Added: Bloomberg (Markets), from bloomberg.com" when the catalogue knew the site (ENG-640)', async () => {
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'What to read' })

    feedAddResponse = {
      ok: true,
      json: async () => ({
        feed: { id: 'new-feed', feed_url: 'https://www.bloomberg.com/feeds/markets/news.rss' },
        discoveredFrom: 'https://www.bloomberg.com/',
        discoveredTitle: 'Bloomberg (Markets)',
      }),
    }
    fireEvent.change(screen.getByLabelText('Publication name'), { target: { value: 'Bloomberg' } })
    fireEvent.change(screen.getByLabelText('Feed link'), { target: { value: 'https://www.bloomberg.com/' } })
    fireEvent.click(screen.getByRole('button', { name: /Add publication/ }))

    expect(await screen.findByText('Added: Bloomberg (Markets), from bloomberg.com.')).toBeInTheDocument()
    expect(screen.queryByText('Couldn’t read')).not.toBeInTheDocument()
    // A UAE brand's main paper goes into the UAE pool — the tag this fixture's region decides.
    const post = fetchMock.mock.calls.find(([url, init]) => String(url).endsWith('/feeds') && init?.method === 'POST')!
    expect(JSON.parse(post[1].body as string)).toMatchObject({ jurisdiction: 'UAE' })
  })

  it('⚠ "Couldn’t read" lists only the sites THIS client pasted, with the reason (ENG-638)', async () => {
    /**
     * Until 2026-09-14 this box was a hard-coded list of seven UAE outlets — Zawya, Arabian
     * Business, WAM… — with HTTP status codes, shown as "Asked for, but not available" to every
     * workspace. Nobody had asked. It opens empty now and fills only with what the person in front
     * of the screen tried.
     */
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'What to read' })

    expect(screen.queryByText('Asked for, but not available')).not.toBeInTheDocument()
    expect(screen.queryByText('Couldn’t read')).not.toBeInTheDocument()
    expect(screen.queryByText(/Zawya|Arabian Business/)).not.toBeInTheDocument()

    const refusal =
      'wsj.com blocks automated readers. Paste its feed address if you know it, or pick a similar publication below.'
    feedAddResponse = { ok: false, status: 422, json: async () => ({ error: refusal }) }
    fireEvent.change(screen.getByLabelText('Publication name'), { target: { value: 'Wall Street Journal' } })
    fireEvent.change(screen.getByLabelText('Feed link'), { target: { value: 'https://www.wsj.com' } })
    fireEvent.click(screen.getByRole('button', { name: /Add publication/ }))

    expect(await screen.findByText('Couldn’t read')).toBeInTheDocument()
    expect(screen.getAllByText(new RegExp(refusal.slice(0, 30))).length).toBeGreaterThan(0)
    expect(screen.getByText('Wall Street Journal')).toBeInTheDocument()
    const boxes = screen.getAllByRole('checkbox').map((el) => el.textContent ?? '')
    expect(boxes.some((text) => text.includes('Wall Street Journal'))).toBe(false)
  })

  it('shows the brand book’s existing banned beats before asking about the four classes', async () => {
    // Not decoration: the save stamps `confirmed by AM` on this whole field, and that is only
    // honest if the person saving has been shown every line it covers.
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^Next$/ }))
    // ENG-596 — a third Next: the watch list is its own step between "What to read" and "Off limits".
    fireEvent.click(await screen.findByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'Off limits' })

    // ENG-644 — the lines are chips now, editable; still shown before the safeguards, and the save
    // still stamps `confirmed by AM` on a field the person saving has seen in full.
    expect(screen.getByText('What your brand book says never to cover')).toBeInTheDocument()
    expect(screen.getByText('gambling — house rule')).toBeInTheDocument()
  })

  it('shows the Instagram connection, and a way to fix it when there is none', async () => {
    mockFetch(context({ instagramConnected: false, instagramUsername: null }))
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    for (let i = 0; i < 5; i += 1) fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'When' })

    expect(screen.getByText(/Instagram is not connected, so nothing will post/)).toBeInTheDocument()
    // The link uses the ROUTE's workspace id, which is the only one available on a first run.
    expect(screen.getByRole('link', { name: 'Connect Instagram' })).toHaveAttribute(
      'href',
      `/w/${WS}/connectors`,
    )
  })
})

/** ENG-644 — the four safeguards sit collapsed under the brand book's own rules; open them. */
function openSafeguards() {
  const toggle = screen.getByRole('button', { name: /Standard safeguards/ })
  if (toggle.getAttribute('aria-expanded') !== 'true') fireEvent.click(toggle)
}

describe('the off-limits step', () => {
  it('⚠ opens with the brand book\'s own rules as editable chips, and removing one is sent to the save (ENG-644)', async () => {
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^Next$/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'Off limits' })

    expect(screen.getByText('What your brand book says never to cover')).toBeInTheDocument()
    expect(screen.getByText('gambling — house rule')).toBeInTheDocument()
    // The safeguards are there, collapsed; the brand's list is what the step opens on.
    expect(screen.getByRole('button', { name: /Standard safeguards/ })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('switch', { name: OFF_LIMITS_PROMPTS.war_conflict.title })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Remove rule gambling — house rule' }))
    fireEvent.change(screen.getByLabelText('What your brand book says never to cover'), { target: { value: 'our own funding rounds' } })
    fireEvent.click(screen.getByRole('button', { name: /^Add$/ }))
    expect(screen.getByText('our own funding rounds')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^Next$/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^Review$/ }))
    expect(screen.getByText(/Your brand book says never to cover our own funding rounds/)).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('button', { name: /^Save and start$/ }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(true))
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')!
    expect(JSON.parse(put[1].body as string).banned_beats).toEqual(['our own funding rounds'])
  })

  it('a safeguard the brand book already states shows as covered, not as a second switch (ENG-644)', async () => {
    mockFetch(context({ ownBannedBeats: ['War and armed conflict of any kind', 'gambling — house rule'] }))
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^Next$/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'Off limits' })
    openSafeguards()

    expect(screen.queryByRole('switch', { name: OFF_LIMITS_PROMPTS.war_conflict.title })).not.toBeInTheDocument()
    expect(screen.getByText('Covered by your brand book')).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: OFF_LIMITS_PROMPTS.politics_elections.title })).toBeChecked()
    // Removing the covering rule brings the switch back.
    fireEvent.click(screen.getByRole('button', { name: 'Remove rule War and armed conflict of any kind' }))
    expect(screen.getByRole('switch', { name: OFF_LIMITS_PROMPTS.war_conflict.title })).toBeChecked()
  })

  it('opens with all four classes ON, each with its plain explanation', async () => {
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^Next$/ }))
    // ENG-596 — a third Next: the watch list is its own step between "What to read" and "Off limits".
    fireEvent.click(await screen.findByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'Off limits' })
    openSafeguards()

    for (const key of OFF_LIMITS_KEYS) {
      const toggle = screen.getByRole('switch', { name: OFF_LIMITS_PROMPTS[key].title })
      expect(toggle).toBeChecked()
      expect(screen.getByText(OFF_LIMITS_PROMPTS[key].explanation)).toBeInTheDocument()
    }
  })

  it('sends the class the client switched off, and only that one', async () => {
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^Next$/ }))
    // ENG-596 — a third Next: the watch list is its own step between "What to read" and "Off limits".
    fireEvent.click(await screen.findByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'Off limits' })
    openSafeguards()

    fireEvent.click(screen.getByRole('switch', { name: OFF_LIMITS_PROMPTS.politics_elections.title }))
    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^Next$/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^Review$/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^Save and start$/ }))

    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(true)
    })
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')!
    expect(JSON.parse(put[1].body as string).off_limits).toEqual({
      war_conflict: true,
      politics_elections: false,
      religion_beyond_practical: true,
      private_individuals_crime: true,
    })
  })

  it('disables the free line and says why when there is no brand book to keep it in', async () => {
    mockFetch(context({ hasGuideline: false, ownBannedBeats: [] }))
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^Next$/ }))
    // ENG-596 — a third Next: the watch list is its own step between "What to read" and "Off limits".
    fireEvent.click(await screen.findByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'Off limits' })

    expect(screen.getByLabelText('A rule just for this routine')).toBeDisabled()
    expect(screen.getByText(/no brand book yet, so there is nowhere to keep it/)).toBeInTheDocument()
    // No brand book: no chips, and the safeguards are open rather than folded under nothing.
    expect(screen.queryByText('What your brand book says never to cover')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Standard safeguards/ })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('switch', { name: OFF_LIMITS_PROMPTS.war_conflict.title })).toBeChecked()
  })
})

describe('pieces a day, and the posting times that follow (ENG-645)', () => {
  async function toFormats() {
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    for (let i = 0; i < 4; i += 1) fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'Formats' })
  }

  it('offers 1 to the ceiling with what each day costs, from the balance', async () => {
    await toFormats()
    const pieces = screen.getByLabelText('Pieces a day') as HTMLSelectElement
    expect(pieces).toHaveValue(String(ROUTINE_DEFAULTS.max_pieces))
    expect(pieces.options).toHaveLength(MAX_PIECES_PER_DAY)
    // The default routine scans x and reddit: 3 × 6 + 2.
    expect(within(pieces).getByRole('option', { name: '3 — about 20 credits a day' })).toBeInTheDocument()
    expect(within(pieces).getByRole('option', { name: `${MAX_PIECES_PER_DAY} — about ${MAX_PIECES_PER_DAY * 6 + 2} credits a day` })).toBeInTheDocument()
    expect(pieces).toHaveAccessibleDescription(/taken from your balance, not the workspace/)

    const weekend = screen.getByLabelText('Pieces on Saturday and Sunday') as HTMLSelectElement
    expect(weekend.options).toHaveLength(MAX_PIECES_PER_DAY + 1)
    expect(within(weekend).getByRole('option', { name: '0 — nothing that day' })).toBeInTheDocument()
  })

  it('⚠ picking more pieces fills the When step with one time per piece, spread between the first and last, each editable', async () => {
    await toFormats()
    fireEvent.change(screen.getByLabelText('Pieces a day'), { target: { value: String(MAX_PIECES_PER_DAY) } })
    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'When' })

    const slots = screen.getAllByLabelText(/^Posting time \d+$/) as HTMLInputElement[]
    expect(slots).toHaveLength(MAX_PIECES_PER_DAY)
    expect(slots[0]).toHaveValue('13:00')
    expect(slots[MAX_PIECES_PER_DAY - 1]).toHaveValue('21:00')
    // The list is full, so there is nothing more to add — and every time is a control.
    expect(screen.queryByRole('button', { name: /Add a posting time/ })).not.toBeInTheDocument()
    fireEvent.change(slots[1], { target: { value: '14:30' } })
    expect(slots[1]).toHaveValue('14:30')

    fireEvent.click(screen.getByRole('button', { name: /^Review$/ }))
    await screen.findByRole('heading', { name: 'Here is what I will do' })
    expect(screen.getByText(new RegExp(`I will propose up to ${MAX_PIECES_PER_DAY} pieces a day`))).toBeInTheDocument()
    expect(screen.queryByText(/You asked for .* but gave/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Save and start$/ }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(true))
    const body = JSON.parse(fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')![1].body as string)
    expect(body.max_pieces).toBe(MAX_PIECES_PER_DAY)
    expect(body.slot_times).toHaveLength(MAX_PIECES_PER_DAY)
    expect(body.slot_times[1]).toBe('14:30')
  })

  it('⚠ refuses to save more pieces than posting times, in plain English, on the review and on the button', async () => {
    await toFormats()
    fireEvent.change(screen.getByLabelText('Pieces a day'), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'When' })
    expect(screen.getAllByLabelText(/^Posting time \d+$/)).toHaveLength(5)
    // The client removes two by hand. Nothing puts them back.
    fireEvent.click(screen.getByRole('button', { name: 'Remove posting time 5' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove posting time 4' }))
    expect(screen.getAllByLabelText(/^Posting time \d+$/)).toHaveLength(3)

    fireEvent.click(screen.getByRole('button', { name: /^Review$/ }))
    await screen.findByRole('heading', { name: 'Here is what I will do' })
    const sentence = 'You asked for 5 pieces a day but gave 3 posting times. Add 2 more, or ask for fewer pieces.'
    expect(screen.getByText(sentence)).toBeInTheDocument()
    const save = screen.getByRole('button', { name: /^Save and start$/ })
    expect(save).toBeDisabled()
    expect(save).toHaveAttribute('title', sentence)
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false)
  })
})

describe('the review page', () => {
  async function toReview() {
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    for (let i = 0; i < 5; i += 1) fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^Review$/ }))
    await screen.findByRole('heading', { name: 'Here is what I will do' })
  }

  it('describes the routine in sentences a client can read', async () => {
    await toReview()
    expect(screen.getByText(/I will weigh UAE business alongside the beat I already know/)).toBeInTheDocument()
    expect(screen.getByText(/Each morning I will read Khaleej Times — UAE/)).toBeInTheDocument()
    expect(
      screen.getByText(/The card lands at 08:30 Dubai time and you have until 11:00/),
    ).toBeInTheDocument()
    expect(screen.getByText(/Posting to Instagram at 13:00, 17:00 and 21:00\./)).toBeInTheDocument()
    expect(screen.getByText(/^I will not touch war and active conflict/)).toBeInTheDocument()
  })

  it('jumps back to the step that owns a sentence rather than restarting', async () => {
    await toReview()
    const offLimits = screen.getByText(/^I will not touch war and active conflict/).closest('li')!
    fireEvent.click(within(offLimits).getByRole('button', { name: /Change/ }))
    await screen.findByRole('heading', { name: 'Off limits' })
  })

  it('shows the save failure in place, keeping every answer', async () => {
    await toReview()
    fetchMock.mockImplementationOnce(async () => ({
      ok: false,
      json: async () => ({ error: 'Too many saves at once — try again in a moment.' }),
    }))
    fireEvent.click(screen.getByRole('button', { name: /^Save and start$/ }))
    expect(await screen.findByText(/Too many saves at once/)).toBeInTheDocument()
    // Still on the review, with the sentences intact — nothing to re-answer.
    expect(screen.getByRole('heading', { name: 'Here is what I will do' })).toBeInTheDocument()
  })
})

describe('the EDIT path', () => {
  it('opens pre-filled from the saved routine and offers to update it', async () => {
    mockFetch(
      context({ routine: savedRoutine, offLimitsExtra: 'our own funding rounds', hasGuideline: true }),
    )
    render(<RoutineSetupFlow workspaceId={WS} />)
    await screen.findByRole('heading', { name: 'Your daily routine' })
    expect(screen.getByText(/Saving updates the routine you already have/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^Next$/ }))
    // ENG-596 — a third Next: the watch list is its own step between "What to read" and "Off limits".
    fireEvent.click(await screen.findByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'Off limits' })
    openSafeguards()

    // The stored object has only `war_conflict: false`; the three it does not mention default to ON.
    expect(screen.getByRole('switch', { name: OFF_LIMITS_PROMPTS.war_conflict.title })).not.toBeChecked()
    expect(
      screen.getByRole('switch', { name: OFF_LIMITS_PROMPTS.politics_elections.title }),
    ).toBeChecked()
    // The free line comes back out of the brand book — otherwise saving would delete it.
    expect(screen.getByLabelText('A rule just for this routine')).toHaveValue(
      'our own funding rounds',
    )

    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'Formats' })
    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'When' })
    // Seconds stripped, so the time controls can show the stored value at all.
    expect(screen.getByLabelText('Morning card lands at')).toHaveValue('07:15')
    expect(screen.getByLabelText('Answer by')).toHaveValue('10:45')

    fireEvent.click(screen.getByRole('button', { name: /^Review$/ }))
    await screen.findByRole('heading', { name: 'Here is what I will do' })
    expect(screen.getByRole('button', { name: /^Save changes$/ })).toBeInTheDocument()
  })

  it('warns on the review that a paused routine is not running', async () => {
    mockFetch(context({ routine: { ...savedRoutine, status: 'paused' } }))
    render(<RoutineSetupFlow workspaceId={WS} />)
    await screen.findByRole('heading', { name: 'Your daily routine' })
    for (let i = 0; i < 5; i += 1) fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^Review$/ }))
    expect(await screen.findByText(/This routine is paused/)).toBeInTheDocument()
  })
})

describe('the phone', () => {
  it('renders the whole flow — there is no desktop handoff on this surface', async () => {
    setViewport(true)
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    expect(screen.queryByText(/bigger screen/i)).not.toBeInTheDocument()
    expect(screen.getByRole('progressbar')).toBeInTheDocument()
    expect(screen.getByText(/Step 1 of 6 · Your beat/)).toBeInTheDocument()
  })
})

describe('failing to load', () => {
  it('says so instead of showing an empty interview', async () => {
    // An empty setup screen reads as "you have no routine", which is a different and much worse
    // claim than "we could not read it" — and it offers to create a routine that already exists.
    fetchMock.mockImplementation(async () => ({
      ok: false,
      json: async () => ({ error: 'Could not load your newsroom settings.' }),
    }))
    vi.stubGlobal('fetch', fetchMock)
    render(<RoutineSetupFlow workspaceId={WS} />)
    expect(await screen.findByText('Could not load your newsroom settings.')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Your beat' })).not.toBeInTheDocument()
  })
})

describe('the off-limits mirror prefix', () => {
  it('is the marker the setup screen filters the client’s own lines by', () => {
    // A cheap guard on the one string the read-only block and the mirror must agree about.
    expect(ROUTINE_OFF_LIMITS_PREFIX).toBe('Routine off-limits: ')
  })
})

describe('blank rows are not accounts (ENG-596)', () => {
  it('cannot produce a blank row at all', async () => {
    /**
     * ENG-596 made the cap count what the SAVE stores, so ten clicks of "Add an account" could no
     * longer lock a client out while storing nothing. ENG-597 removed the shape entirely: a row
     * only exists once a handle has checked out, so there is no control that makes an empty one.
     *
     * Kept as a test rather than deleted with the old control. The property it protects — the cap
     * a client is held to is the cap the server counts — is still the property, and a future step
     * that reintroduces a blank row would sail past every other assertion in this file.
     */
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'Accounts we watch' })

    // The one control that adds anything demands a handle first.
    expect(screen.getByRole('button', { name: /Check and add/ })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: /Check and add/ }))
    expect(screen.queryByRole('button', { name: /^Remove account/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/the most you can add/)).not.toBeInTheDocument()
  })
})

describe('the check badge means a check happened (ENG-597)', () => {
  it('does not badge an account as Checked when no vendor token ran the check', async () => {
    // `not_configured` is addable — nothing ran, so nothing was claimed about the account — but a
    // "Checked" badge on it would be the screen asserting a check that never happened, which is
    // the exact false confidence this unit removes.
    stubCheck('@variety', {
      handle: '@variety',
      status: 'not_configured',
      message: 'I cannot check accounts right now, so @variety has been added unchecked.',
      can_add: true,
    })
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'Accounts we watch' })

    fireEvent.change(screen.getByLabelText('Handle to check'), {
      target: { value: '@variety' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Check and add/ }))
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Checking/ })).not.toBeInTheDocument()
    })

    expect(screen.getByText('@variety')).toBeInTheDocument()
    expect(screen.queryByText(/^Checked/)).not.toBeInTheDocument()
    expect(screen.getByText('Not checked')).toBeInTheDocument()
  })

  it('a SAVED account opens with its stored check result, however old (ENG-1008)', async () => {
    // Found on Andre's 1 Oct demo: every saved account showed "Not checked" though each had a
    // stored readable check — the badge lived only in the sitting it was earned in.
    const at = '2026-09-23T05:06:29.445+00:00'
    const day = new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
    const account = (handle: string) => ({
      handle, platform: 'instagram', read_for_ideas: true, clips_allowed: false, added_by: USER, added_at: at,
    })
    mockFetch(context({
      routine: { ...savedRoutine, cleared_footage_accounts: [account('@lovindubai'), account('@timeoutdubai'), account('@gulfmoments')] },
      watchedAccountChecks: [
        { platform: 'instagram', handle: '@lovindubai', status: 'readable', checkedAt: at },
        { platform: 'instagram', handle: '@timeoutdubai', status: 'private', checkedAt: at },
      ],
    }))
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'Accounts we watch' })

    expect(screen.getByText(`Checked ${day}`)).toBeInTheDocument()
    expect(screen.getByText(`Private when checked · ${day}`)).toBeInTheDocument()
    // Exactly one account has no stored check.
    expect(screen.getAllByText('Not checked')).toHaveLength(1)
  })
})

describe('a watched account names its platform (ENG-598)', () => {
  async function toWatchlist() {
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'Accounts we watch' })
  }

  it('asks the check endpoint about the platform the client picked', async () => {
    await toWatchlist()
    await checkAndAdd('@varietymagazine', 'TikTok')

    const call = fetchMock.mock.calls.find(([url]) => String(url).includes('/watched-accounts/check'))!
    expect(JSON.parse(String(call[1].body))).toMatchObject({
      handle: '@varietymagazine',
      platform: 'tiktok',
    })
  })

  it('sends the platform with the save, so it is never inferred server-side', async () => {
    await toWatchlist()
    await checkAndAdd('@varietymagazine', 'TikTok')

    for (const name of [/^Next$/, /^Next$/, /^Next$/, /^Review$/, /^Save/]) {
      fireEvent.click(await screen.findByRole('button', { name }))
    }
    await waitFor(() => {
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(true)
    })
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')!
    expect(JSON.parse(put[1].body as string).cleared_footage_accounts).toEqual([
      expect.objectContaining({ handle: '@varietymagazine', platform: 'tiktok' }),
    ])
  })

  it('lets the same handle exist on both platforms', async () => {
    /**
     * MEASURED 2026-09-10: `@variety` is Variety magazine on Instagram and an unrelated individual
     * with seven followers on TikTok. A duplicate check keyed on the handle alone would refuse the
     * second as "already on the list" — refusing a different account because it shares a spelling.
     */
    await toWatchlist()
    await checkAndAdd('@variety', 'Instagram')
    await checkAndAdd('@variety', 'TikTok')

    expect(screen.getAllByRole('button', { name: /^Remove account/ })).toHaveLength(2)
    expect(screen.queryByText(/already on the list/)).not.toBeInTheDocument()
  })

  it('names the platform on every row, including the default one', async () => {
    // A list where only TikTok is labelled reads as though the others are platformless, and the
    // handle alone does not say which service it belongs to.
    await toWatchlist()
    await checkAndAdd('@deadline', 'Instagram')
    await checkAndAdd('@varietymagazine', 'TikTok')

    // Scoped to the ROWS. The picker above them carries the same two words, so an unscoped query
    // would pass on the control alone and prove nothing about the list.
    const rowLabel = (handle: string) =>
      screen.getByText(handle).parentElement?.textContent ?? ''
    expect(rowLabel('@deadline')).toContain('Instagram')
    expect(rowLabel('@varietymagazine')).toContain('TikTok')
  })
})

/**
 * ENG-603 (U9) — a card on Save.
 *
 * Andre, 2026-09-10: *"when the user clicks save and start, a today's card should be generated
 * regardless of what time it is. This is so that the user can see something happening right away
 * after onboarding."*
 *
 * A client who finished setup at 3pm previously saw nothing until tomorrow — the product looked
 * inert at the exact moment they were deciding whether it works.
 */
describe('the first card is made on Save (ENG-603)', () => {
  const finishSetup = async () => {
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    for (const name of [/^Next$/, /^Next$/, /^Next$/, /^Next$/, /^Next$/, /^Review$/, /^Save and start$/]) {
      fireEvent.click(screen.getByRole('button', { name }))
    }
    await screen.findByRole('heading', { name: 'Your newsroom is set up' })
  }

  it('calls the SAME route the cron path uses, and says what is happening', async () => {
    // Held open so the running state can be observed rather than raced past.
    let release!: () => void
    runNowResponse = {
      ok: true,
      json: async () => ({ outcome: 'proposed' }),
    }
    const held = new Promise<void>((resolve) => { release = resolve })
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST' && String(url).includes('/today/run-now')) {
        await held
        return { ok: true, json: async () => ({ outcome: 'proposed' }) }
      }
      if (init?.method === 'PUT') {
        return {
          ok: true,
          json: async () => ({ routine: savedRoutine, feedChanges: [], guideline: { status: 'no_guideline' } }),
        }
      }
      return { ok: true, json: async () => context({}) }
    })

    await finishSetup()

    // ⚠ A real sentence with a real number — "a dead spinner" is the thing this replaces.
    expect(await screen.findByText(/Reading your sources and choosing today’s stories/)).toBeInTheDocument()
    expect(screen.getByText(/about a minute/)).toBeInTheDocument()
    // And the exit is never hidden behind it: a saved routine plus a working Today page is a
    // recoverable state, not a trap.
    expect(screen.getByRole('button', { name: /Go to Today/ })).toBeInTheDocument()

    release()
    expect(await screen.findByRole('button', { name: /See your first card/ })).toBeInTheDocument()

    const call = fetchMock.mock.calls.find(([u, i]) =>
      (i as RequestInit | undefined)?.method === 'POST' && String(u).includes('/today/run-now'))
    expect(call).toBeDefined()
    expect(String(call![0])).toBe(`/api/w/${WS}/today/run-now`)
  })

  it('⚠ treats 409 as SUCCESS — the card exists, which is the point', async () => {
    // "Today already has a plan" means the client has their card. Showing an error for a card they
    // already have would be a false alarm on the one screen that must inspire confidence.
    runNowResponse = { ok: false, status: 409, json: async () => ({ error: 'Today already has a plan.' }) }
    await finishSetup()

    expect(await screen.findByRole('button', { name: /See your first card/ })).toBeInTheDocument()
    expect(screen.queryByText(/could not be made/)).not.toBeInTheDocument()
  })

  it('fails VISIBLY with a way to try again, never a blank screen', async () => {
    runNowResponse = { ok: false, status: 500, json: async () => ({ error: 'The morning run broke.' }) }
    await finishSetup()

    expect(await screen.findByText(/Your first card could not be made/)).toBeInTheDocument()
    expect(screen.getByText(/The morning run broke\./)).toBeInTheDocument()
    // ⚠ It says the routine is safe. A failed first card must not read as a failed setup.
    expect(screen.getByText(/routine is saved either way/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Go to Today/ })).toBeInTheDocument()

    // Retry calls it again and can recover.
    runNowResponse = { ok: true, json: async () => ({ outcome: 'proposed' }) }
    fireEvent.click(screen.getByRole('button', { name: /Try again/ }))
    expect(await screen.findByRole('button', { name: /See your first card/ })).toBeInTheDocument()
  })

  it('⚠ an EDIT never makes a card — only "Save and start" does', async () => {
    /**
     * Editing a routine at lunchtime must not re-plan the day. Today's card may already carry the
     * client's decisions, and `run-now` would 409 anyway — but firing it at all would show an
     * existing client a progress line about a card they are not getting.
     */
    mockFetch(context({ routine: savedRoutine }))
    render(<RoutineSetupFlow workspaceId={WS} />)
    await screen.findByRole('heading', { name: 'Your daily routine' })
    for (let i = 0; i < 5; i += 1) fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^Review$/ }))
    fireEvent.click(await screen.findByRole('button', { name: /^Save changes$/ }))

    await screen.findByRole('heading', { name: 'Routine updated' })
    expect(screen.getByText(/next morning card will use these settings/)).toBeInTheDocument()
    expect(screen.queryByText(/Reading your sources/)).not.toBeInTheDocument()
    expect(
      fetchMock.mock.calls.some(([u, i]) =>
        (i as RequestInit | undefined)?.method === 'POST' && String(u).includes('/today/run-now')),
    ).toBe(false)
  })
})

describe('who the newsroom writes for, on step 1 (ENG-641)', () => {
  it('shows the inferred audience with where it came from, and saves what the client was shown', async () => {
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()

    expect(screen.getByLabelText('Who the newsroom writes for')).toHaveValue('UAE residents')
    expect(screen.getByLabelText('Where the readers are')).toHaveValue('UAE')
    expect(screen.getByText(/Read from your brand book\./)).toBeInTheDocument()
    // Untouched, so no way back to offer.
    expect(screen.queryByText(/Back to what your brand book says/)).not.toBeInTheDocument()

    for (const name of [/^Next$/, /^Next$/, /^Next$/, /^Next$/, /^Next$/, /^Review$/]) {
      fireEvent.click(screen.getByRole('button', { name }))
    }
    expect(await screen.findByText('I write for UAE residents, in the UAE.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Save and start$/ }))
    await screen.findByRole('heading', { name: 'Your newsroom is set up' })

    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')!
    const body = JSON.parse(put[1].body as string)
    expect(body).toMatchObject({ audience_label: 'UAE residents', audience_region: 'UAE' })
  })

  it('⚠ an edit is visible, reversible, and reaches the save — a wrong inference is a one-click fix', async () => {
    mockFetch(
      context({
        audience: {
          resolved: { region: 'MY', label: 'Founders', source: 'timezone' },
          inferred: { region: 'MY', label: 'Founders', source: 'timezone' },
        },
      }),
    )
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()

    // A time-zone guess says so, in words that ask to be checked.
    expect(screen.getByText(/guess from your time zone — check it/)).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Who the newsroom writes for'), { target: { value: 'UK and global fintech professionals' } })
    fireEvent.change(screen.getByLabelText('Where the readers are'), { target: { value: 'UK' } })
    expect(screen.getByText(/Back to what your brand book says/)).toBeInTheDocument()

    for (const name of [/^Next$/, /^Next$/, /^Next$/, /^Next$/, /^Next$/, /^Review$/]) {
      fireEvent.click(screen.getByRole('button', { name }))
    }
    expect(await screen.findByText('I write for UK and global fintech professionals, in the UK.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /^Save and start$/ }))
    await screen.findByRole('heading', { name: 'Your newsroom is set up' })

    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')!
    expect(JSON.parse(put[1].body as string)).toMatchObject({ audience_label: 'UK and global fintech professionals', audience_region: 'UK' })
  })

  it('"Back to what your brand book says" restores the inference', async () => {
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    fireEvent.change(screen.getByLabelText('Who the newsroom writes for'), { target: { value: 'Someone else' } })
    fireEvent.click(screen.getByText(/Back to what your brand book says/))
    expect(screen.getByLabelText('Who the newsroom writes for')).toHaveValue('UAE residents')
    expect(screen.queryByText(/Back to what your brand book says/)).not.toBeInTheDocument()
  })
})

describe('leaving before Save keeps the answers (ENG-639)', () => {
  /**
   * Found 2026-09-14: Andre walked all six steps on Fintech Futures, set a beat, closed the tab,
   * and `primary_beats` was `[]` with no routine row. The draft lived in component state and was
   * written once, at the end.
   */
  async function addBeat(text: string) {
    fireEvent.change(screen.getByLabelText('Anything the beat is missing?'), { target: { value: text } })
    fireEvent.click(screen.getByRole('button', { name: /^Add$/ }))
    expect(await screen.findByText(text)).toBeInTheDocument()
  }

  it('⚠ set a beat, close the tab, come back: the beat is there and the flow is on step 1', async () => {
    const first = render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    await addBeat('football and the Premier League')
    // Walk on a step, so "resumes at step 1" is a claim and not the default.
    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'What to read' })
    first.unmount()

    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    expect(screen.getByText('football and the Premier League')).toBeInTheDocument()
    expect(screen.getByText('UAE business')).toBeInTheDocument()
    expect(screen.getByTestId('routine-setup-resumed')).toHaveTextContent(/Picked up where you left off/)
    expect(screen.getByText(/Step 1 of 6/)).toBeInTheDocument()
  })

  it('⚠ a draft never creates a routine, a plan or a run — only Save talks to the server', async () => {
    const first = render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    await addBeat('football and the Premier League')
    first.unmount()
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()

    const writes = fetchMock.mock.calls.filter(([, init]) => init && (init as RequestInit).method && (init as RequestInit).method !== 'GET')
    expect(writes).toEqual([])
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/today/run-now'))).toBe(false)
  })

  it('a successful Save clears the browser copy, so the next visit opens from the saved routine', async () => {
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    await addBeat('football and the Premier League')
    expect(window.localStorage.getItem(`a47:routine-draft:${WS}`)).not.toBeNull()

    for (const name of [/^Next$/, /^Next$/, /^Next$/, /^Next$/, /^Next$/, /^Review$/, /^Save and start$/]) {
      fireEvent.click(screen.getByRole('button', { name }))
    }
    await screen.findByRole('heading', { name: 'Your newsroom is set up' })
    expect(window.localStorage.getItem(`a47:routine-draft:${WS}`)).toBeNull()
  })

  it('a copy drafted against an older save is not laid over the newer one', async () => {
    const older = { ...savedRoutine, updated_at: '2026-09-01T00:00:00Z' }
    mockFetch(context({ routine: older }))
    const first = render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    await addBeat('football and the Premier League')
    first.unmount()

    // Saved from another device in between: `updated_at` moved on.
    mockFetch(context({ routine: { ...savedRoutine, updated_at: '2026-09-02T00:00:00Z' } }))
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    expect(screen.queryByText('football and the Premier League')).not.toBeInTheDocument()
    expect(screen.queryByTestId('routine-setup-resumed')).not.toBeInTheDocument()
  })

  it('opens without the draft when storage is unavailable', async () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError')
    })
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })
    try {
      render(<RoutineSetupFlow workspaceId={WS} />)
      await ready()
      await addBeat('football and the Premier League')
      expect(screen.getByText('football and the Premier League')).toBeInTheDocument()
    } finally {
      getItem.mockRestore()
      setItem.mockRestore()
    }
  })
})

describe('step 2 recommends what to read, from the beat as typed (ENG-610)', () => {
  const GUARDIAN_PL = 'https://www.theguardian.com/football/premierleague/rss'

  /** Fintech Futures as the server would send it: UK, a fintech beat, no feeds held yet. */
  function fintechFutures() {
    return context({
      beat: 'Payments; Banking licences; Stablecoins · Readers: Mid-career product and strategy professionals at banks and fintechs',
      primaryBeats: ['fintech and digital banking'],
      audience: {
        resolved: { region: 'UK', label: 'Product people at banks', source: 'guideline' },
        inferred: { region: 'UK', label: 'Product people at banks', source: 'guideline' },
      },
      tier1Publications: [],
      // The server's list is the recommendation for the saved state; the flow re-judges it live.
      suggestions: [
        { name: 'Finextra', feedUrl: 'https://www.finextra.com/rss/headlines.aspx', homepageUrl: 'https://www.finextra.com', tier: 'tier1', jurisdiction: 'GLOBAL', note: 'Finextra.', feedId: null, enabled: false, recommended: true, reason: 'Covers fintech and banking — your beat.', why: 'beat' },
      ],
    })
  }

  it('⚠ a paper a UK brand pastes is tagged GLOBAL, never UAE — the pool boundary follows the region (ENG-642)', async () => {
    mockFetch(fintechFutures())
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()
    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'What to read' })

    fireEvent.change(screen.getByLabelText('Publication name'), { target: { value: 'City A.M.' } })
    fireEvent.change(screen.getByLabelText('Feed link'), { target: { value: 'https://www.cityam.com/feed/' } })
    fireEvent.click(screen.getByRole('button', { name: /Add publication/ }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) => String(url).endsWith('/feeds') && init?.method === 'POST')).toBe(true))

    const post = fetchMock.mock.calls.find(([url, init]) => String(url).endsWith('/feeds') && init?.method === 'POST')!
    expect(JSON.parse(post[1].body as string)).toMatchObject({ tier: 'tier1', jurisdiction: 'GLOBAL' })
  })

  it('⚠ add "football and the Premier League" on step 1 → The Guardian\'s Premier League feed is on step 2, ticked, with its reason — before any save', async () => {
    mockFetch(fintechFutures())
    render(<RoutineSetupFlow workspaceId={WS} />)
    await ready()

    fireEvent.change(screen.getByLabelText('Anything the beat is missing?'), { target: { value: 'football and the Premier League' } })
    fireEvent.click(screen.getByRole('button', { name: /^Add$/ }))
    expect(await screen.findByText('football and the Premier League')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
    await screen.findByRole('heading', { name: 'What to read' })
    const card = screen.getByText('The Guardian (Premier League)').closest('button')!
    expect(card).toHaveAttribute('aria-checked', 'true')
    expect(within(card).getByText('Covers football — your beat.')).toBeInTheDocument()
    expect(screen.getByText('Finextra').closest('button')).toHaveAttribute('aria-checked', 'true')
    expect(screen.queryByText(/Khaleej Times/)).not.toBeInTheDocument()

    // And the save asks for it by its allowlisted URL, so the server adds the row.
    for (const heading of ['Accounts we watch', 'Off limits', 'Formats', 'When']) {
      fireEvent.click(screen.getByRole('button', { name: /^Next$/ }))
      await screen.findByRole('heading', { name: heading })
    }
    fireEvent.click(screen.getByRole('button', { name: /^Review$/ }))
    await screen.findByRole('heading', { name: 'Here is what I will do' })
    expect(screen.getByText(/Each morning I will read/)).toHaveTextContent('The Guardian (Premier League)')
    fireEvent.click(screen.getByRole('button', { name: /^Save and start$/ }))
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(true))
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')!
    expect(JSON.parse(put[1].body as string).suggestion_feed_urls).toContain(GUARDIAN_PL)
  })
})
