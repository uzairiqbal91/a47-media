/**
 * ENG-429 — a carousel's pictures land long after its run is terminal, and the feed must notice.
 *
 * Measured on prod 2026-08-28 for `content_outputs.8cbfa17d…`: the row was INSERTed at 04:14:17,
 * its run went `completed` at 04:14:18, and the selected render variant carrying all thirteen
 * images landed at 04:18:07 — 3m49s later, as an UPDATE to a row that already existed.
 *
 * Both existing refresh triggers fire before that and cannot fire again: realtime subscribes to
 * INSERT only (deliberately, to dodge an UPDATE firehose), and the active-run poll bumps when a
 * TRACKED run leaves the in-flight set — which already happened. So the card sat blank until a hard
 * reload, indistinguishable from the ENG-427 outage where carousels genuinely produced nothing.
 *
 * These assert the REQUESTS the feed makes and the state it applies, not a rendered pixel: the
 * defect was never that the card drew wrongly, it was that the feed stopped asking the server. The
 * `active-runs` mock stays empty throughout, so anything that depends on seeing a run transition is
 * blind exactly as production was.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'

import { WorkspaceProvider } from '../WorkspaceProvider'
import { ContentFeed } from '../ContentFeed'
import { IMAGE_STATUS_MAX_IDS } from '@/lib/content/feed-image-status'
import { ACTIVE_RUNS_POLL_MS } from '../useActiveRunsPoller'
import { RENDERING_IMAGE_STATUS_POLL_MS } from '../ContentFeed'

// `WorkspaceProvider` calls `router.refresh()` to re-read the awaiting-review count from the
// server (ENG-439 U4/KTD3), so anything rendering the real provider needs a router here.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/w/ws-1',
  useSearchParams: () => new URLSearchParams(),
}))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const fakeChannel = {
  on: vi.fn(function (this: unknown) { return fakeChannel }),
  subscribe: vi.fn(function (this: unknown) { return fakeChannel }),
}
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    channel: vi.fn(() => fakeChannel),
    removeChannel: vi.fn(),
    realtime: { setAuth: vi.fn() },
    auth: { onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })) },
  }),
}))

const WS = 'ws-1'

function carouselItem(over: Record<string, unknown> = {}) {
  return {
    id: 'co-carousel',
    runId: 'run-carousel',
    title: 'Anthropic expands Mythos 5 access',
    summary: 'A summary.',
    imageUrl: null,
    thumbnailUrl: null,
    format: 'Carousel',
    formatName: 'Carousel 10',
    reviewStatus: 'draft',
    reviewedBy: null,
    reviewedAt: null,
    rejectionReason: null,
    // Fresh by default: the age gate only watches recently-created cards.
    createdAt: new Date().toISOString(),
    hasCarousel: true,
    hasAudio: false,
    hasVideo: false,
    // The state that matters: copy landed, pictures have not.
    hasImages: false,
    heroImage: null,
    versionNumber: 1,
    creator: null,
    graphicStatus: null,
    graphicError: null,
    caption: null,
    ...over,
  }
}

let items: Record<string, unknown>[] = []
let statusCalls: string[] = []
let feedCalls = 0
let imagesReady = false
let landedReviewStatus = 'draft'
let holdStatusResponse: Promise<void> | null = null
/** Knobs for round 7's findings: a refused poll, a row with no readable URL, an id with no row. */
let statusHttpStatus = 200
let readyThumbnail: string | null = 'default'
let omitFromReady: string[] = []
/** What the SERVER says the time is. The age gate must trust this over the browser clock. */
let feedDateHeader: string | null = null
/** A 200 whose body does NOT carry `ready` — a proxy, a redeploy, a route refactor. */
let statusBodyMissingReady = false
/**
 * What `content_render_variants` says (ENG-475). `null` omits the `render` map entirely, which is
 * what a pre-ENG-475 route answers — the backwards-compatible path most tests here exercise.
 */
let renderStateForAll: { state: string; renderedSlides: number; expectedSlides: number | null } | null = null

beforeEach(() => {
  vi.clearAllMocks()
  items = []
  statusCalls = []
  feedCalls = 0
  imagesReady = false
  landedReviewStatus = 'draft'
  holdStatusResponse = null
  statusHttpStatus = 200
  readyThumbnail = 'default'
  omitFromReady = []
  feedDateHeader = null
  statusBodyMissingReady = false
  renderStateForAll = null
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/api/content-feed/image-status')) {
      statusCalls.push(url)
      // Lets a test park the response mid-flight, which is the only way to exercise a race.
      if (holdStatusResponse) await holdStatusResponse
      if (statusBodyMissingReady) {
        return new Response(JSON.stringify({ message: 'ok' }), { status: 200 })
      }
      if (statusHttpStatus !== 200) {
        return new Response(JSON.stringify({ error: 'nope' }), { status: statusHttpStatus })
      }
      const ids = new URLSearchParams(url.split('?')[1]).get('ids')?.split(',') ?? []
      const ready = Object.fromEntries(
        ids
          // An id the route never mentions: no such row, or not in this workspace.
          .filter((id) => !omitFromReady.includes(id))
          .map((id) => [
            id,
            imagesReady
              ? {
                  thumbnailUrl:
                    readyThumbnail === 'default' ? `https://cdn.test/${id}/slide-1.png` : readyThumbnail,
                  reviewStatus: landedReviewStatus,
                  rejectionReason: null,
                  reviewedAt: null,
                  reviewedBy: null,
                }
              : null,
          ]),
      )
      const render = renderStateForAll
        ? Object.fromEntries(
            ids.filter((id) => !omitFromReady.includes(id)).map((id) => [id, renderStateForAll]),
          )
        : undefined
      return new Response(JSON.stringify(render ? { ready, render } : { ready }), { status: 200 })
    }
    // BEFORE the feed-list branch. `/api/content-feed/co-1/review` contains `/api/content-feed`,
    // so the list branch matched first: reviews were answered with a feed-list body and silently
    // incremented `feedCalls`, making the count an unreliable basis for any "did not refetch the
    // feed" assertion, and leaving the failure arm (which reads `data.error`) unexercised
    // (review round 9, finding 8).
    if (url.includes('/review')) {
      return new Response(JSON.stringify({ ok: true, reviewStatus: 'approved' }), { status: 200 })
    }
    if (url.includes('/api/content-feed')) {
      feedCalls += 1
      return new Response(
        JSON.stringify({ items, nextCursor: null, hasMore: false, regulated: false }),
        { status: 200, headers: feedDateHeader ? { date: feedDateHeader } : undefined },
      )
    }
    if (url.includes('/active-runs')) {
      // Deliberately empty. The run is ALREADY terminal — the whole point of ENG-429.
      return new Response(JSON.stringify({ runs: [] }), { status: 200 })
    }
    throw new Error(`unexpected fetch: ${url}`)
  }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
function feedTree(workspaceId: string) {
  return (
    <WorkspaceProvider workspace={{ id: workspaceId } as never} stats={null} isStaffViewer={false}>
      <ContentFeed statusFilter="all" formatFilter="all" />
    </WorkspaceProvider>
  )
}

function renderFeed(workspaceId: string = WS) {
  return render(feedTree(workspaceId))
}

describe('ENG-429 — the feed keeps asking while a carousel has no pictures', () => {
  it('polls image status while a carousel card is missing its images, with no run in flight', async () => {
    items = [carouselItem()]
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    await vi.advanceTimersByTimeAsync(16_000)
    await waitFor(() => expect(statusCalls.length).toBeGreaterThan(0))
  })

  /**
   * THE regression the first attempt shipped. Its budget was 40 polls (3m20s) counted from the
   * card's INSERT — which precedes the run's completion — so it expired 29.5 SECONDS BEFORE the
   * 04:18:07 write it was built to catch, on the exact production row cited. Its own test asserted
   * only that polling stops, so it certified the bug instead of catching it.
   */
  it('is still polling past the 3m49s gap that was actually measured', async () => {
    items = [carouselItem()]
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    await vi.advanceTimersByTimeAsync(230_000) // 3m50s
    const byTheMeasuredGap = statusCalls.length
    await vi.advanceTimersByTimeAsync(20_000)
    expect(statusCalls.length).toBeGreaterThan(byTheMeasuredGap)
  })

  /**
   * THE regression review round 2 found, and the one the previous test suite could not see.
   *
   * The first version patched `hasImages` — a field the feed route writes and NOTHING that draws
   * reads. The card's picture comes solely from `thumbnailUrl`. So the poll fired, the answer
   * arrived, state updated, and the card stayed grey: the exact symptom, with the watcher then
   * tearing down because the id had left the pending set.
   *
   * Asserting the REQUEST could never catch that, and the earlier suite said so out loud — "not a
   * rendered pixel". The defect WAS the rendered pixel.
   */
  it('renders the picture once it lands, without a reload', async () => {
    items = [carouselItem()]
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))
    // Nothing to look at yet.
    expect(document.querySelector('img')).toBeNull()

    imagesReady = true
    await vi.advanceTimersByTimeAsync(16_000)

    await waitFor(() => {
      const img = document.querySelector('img')
      expect(img).not.toBeNull()
      expect(img?.getAttribute('src')).toContain('slide-1.png')
    })
  })

  it('applies the images to the card and stops asking', async () => {
    items = [carouselItem()]
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    imagesReady = true
    await vi.advanceTimersByTimeAsync(16_000)
    await waitFor(() => expect(statusCalls.length).toBeGreaterThan(0))

    const settled = statusCalls.length
    await vi.advanceTimersByTimeAsync(40_000)
    expect(statusCalls.length).toBe(settled)
  })

  /**
   * The signal must stay private. `ChatPanel` reads every `feedRefreshKey` change as "a piece
   * landed" and settles the oldest RUNNING tool part as done, so a heartbeat on that channel would
   * mark a live generation complete. This watcher must never refetch the whole feed.
   */
  it('never triggers a general feed refetch', async () => {
    items = [carouselItem()]
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    const afterMount = feedCalls
    await vi.advanceTimersByTimeAsync(40_000)
    expect(statusCalls.length).toBeGreaterThan(0)
    expect(feedCalls).toBe(afterMount)
  })

  it('does not poll a carousel that already has its images', async () => {
    items = [carouselItem({ hasImages: true })]
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    await vi.advanceTimersByTimeAsync(40_000)
    expect(statusCalls).toEqual([])
  })

  it('does not poll a non-carousel piece that has no images', async () => {
    items = [carouselItem({ hasCarousel: false, format: 'Text', formatName: 'Text Post' })]
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    await vi.advanceTimersByTimeAsync(40_000)
    expect(statusCalls).toEqual([])
  })

  /**
   * ENG-475 REPLACES THE AGE GATE. This test asserted the opposite until 2026-09-01: an hours-old
   * imageless carousel was never polled at all, not even on a fresh mount.
   *
   * The gate existed because `hasCarousel && !hasImages` cannot tell a slow render from a dead one,
   * so age was the only available proxy. It was a bad proxy in both directions — it silenced the
   * 3.4% of prod renders that legitimately take longer than ten minutes (p90 7.8m, max 71.6m), and
   * it left every genuinely dead card grey with nothing said.
   *
   * Now the row is ASKED ABOUT, once, and the recorded state ends it. That is strictly better than
   * both: the operator gets an answer instead of a guess, and the poll still stops.
   */
  it('asks about an hours-old imageless carousel, then retires it on a failed state', async () => {
    const hoursAgo = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString()
    items = [carouselItem({ createdAt: hoursAgo })]
    renderStateForAll = { state: 'failed', renderedSlides: 0, expectedSlides: 5 }
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    // Asked at all — the behaviour the age gate made impossible.
    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    await waitFor(() => expect(statusCalls.length).toBeGreaterThan(0))

    // And the operator is TOLD, rather than left with the format name on a grey card.
    // getAllByText: the state shows in TWO places on a card with no thumbnail — the chip beside the
    // format badge, and the empty picture slot. The chip is the load-bearing one, because a carousel
    // mid-render usually DOES have a thumbnail (the scraped article image), which takes the image
    // branch and never renders the slot's label at all.
    await waitFor(() => expect(screen.getAllByText(/render failed/i).length).toBeGreaterThan(0))

    // Then it stops: a terminal answer needs no further asking.
    const afterAnswer = statusCalls.length
    await vi.advanceTimersByTimeAsync(60_000)
    expect(statusCalls.length).toBe(afterAnswer)
  })

  /**
   * The other half of the same swap: a row the server says is LIVE outlives any clock.
   *
   * This is the case ENG-429's ten-minute window silenced — a healthy render slower than the
   * window, reported as nothing at all.
   */
  it('keeps polling a rendering carousel long past the old ten-minute window', async () => {
    items = [carouselItem()]
    renderStateForAll = { state: 'rendering', renderedSlides: 2, expectedSlides: 5 }
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    // Progress is named, not merely spun.
    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    await waitFor(() => expect(screen.getAllByText(/drawing 2\/5/i).length).toBeGreaterThan(0))

    // Twenty minutes in — past both the old age window and its derived poll budget.
    await vi.advanceTimersByTimeAsync(20 * 60 * 1000)
    const atTwentyMinutes = statusCalls.length
    await vi.advanceTimersByTimeAsync(30_000)
    expect(statusCalls.length).toBeGreaterThan(atTwentyMinutes)
  })

  /**
   * ENG-848 (C1) — a card the server calls RENDERING is asked about every 3 s, so the finished deck
   * shows within seconds of its render completing instead of up to 15 s later. A card whose state
   * is unknown keeps the 15 s cadence.
   */
  it('asks every few seconds while the server says the card is rendering, and shows the deck when it lands', async () => {
    items = [carouselItem()]
    renderStateForAll = { state: 'rendering', renderedSlides: 1, expectedSlides: 5 }
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    await waitFor(() => expect(statusCalls.length).toBe(1))
    await vi.advanceTimersByTimeAsync(RENDERING_IMAGE_STATUS_POLL_MS + 50)
    await waitFor(() => expect(statusCalls.length).toBe(2))

    imagesReady = true
    renderStateForAll = { state: 'ready', renderedSlides: 5, expectedSlides: 5 }
    await vi.advanceTimersByTimeAsync(RENDERING_IMAGE_STATUS_POLL_MS + 50)
    await waitFor(() => expect(document.querySelector('img[src="https://cdn.test/co-carousel/slide-1.png"]')).not.toBeNull())
    const settled = statusCalls.length
    await vi.advanceTimersByTimeAsync(60_000)
    expect(statusCalls.length).toBe(settled)
  })

  it('keeps the slow cadence while the render state is unknown', async () => {
    items = [carouselItem()]
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    await waitFor(() => expect(statusCalls.length).toBe(1))
    await vi.advanceTimersByTimeAsync(RENDERING_IMAGE_STATUS_POLL_MS * 3)
    expect(statusCalls.length).toBe(1)
  })

  /**
   * ENG-475 review F1 — progress must advance while state stays `rendering`.
   *
   * The first patch compared only `.state`, so "Drawing 0/5" never became "Drawing 3/5" for the
   * life of a healthy render. The chip still said work was happening, but the fraction the PR
   * promised was frozen.
   */
  it('updates the Drawing n/m chip when slide progress advances', async () => {
    items = [carouselItem()]
    renderStateForAll = { state: 'rendering', renderedSlides: 0, expectedSlides: 5 }
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    await waitFor(() => expect(screen.getAllByText(/drawing 0\/5/i).length).toBeGreaterThan(0))

    renderStateForAll = { state: 'rendering', renderedSlides: 3, expectedSlides: 5 }
    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    await waitFor(() => expect(screen.getAllByText(/drawing 3\/5/i).length).toBeGreaterThan(0))
  })

  /**
   * The bound that REPLACED the age bound, on a chain already running.
   *
   * ENG-429 needed the age check re-applied inside the tick, because nothing re-renders a card whose
   * images never land, so a row admitted just under the window would otherwise poll well past it.
   * With no clock left, the equivalent guarantee is that an UNKNOWN row still exhausts a budget —
   * the one state where we are back to guessing, and so the one that still needs a bound.
   */
  it('still bounds a row whose state never becomes known', async () => {
    // No `render` map at all: a pre-ENG-475 route, or one whose variant query is failing.
    const { toast } = await import('sonner')
    renderStateForAll = null
    items = [carouselItem()]
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    // The unknown budget is deliberately the SAME ten minutes ENG-429 allowed — this must not
    // become a tighter bound than the code it replaces.
    await vi.advanceTimersByTimeAsync(9 * 60 * 1000)
    const beforeExhaustion = statusCalls.length
    expect(beforeExhaustion).toBeGreaterThan(0)

    await vi.advanceTimersByTimeAsync(5 * 60 * 1000)
    const exhausted = statusCalls.length
    await vi.advanceTimersByTimeAsync(60_000)
    expect(statusCalls.length).toBe(exhausted)
    // Cause 5: giving up watching must say so — same idea as useInFlightRunWatcher's toast.
    expect(toast.error).toHaveBeenCalledWith(
      expect.stringMatching(/still waiting on images after 10 minutes/i),
    )
  })

  /**
   * ENG-429 review round 3, finding 2 — the picture and the review state land TOGETHER.
   *
   * `select_content_render_variant` writes the images AND resets `review_status` to `draft`,
   * nulling `reviewed_at`/`reviewed_by`/`rejection_reason`. An operator can reject a carousel while
   * its render is still pending, because reject is not QA-gated (only approve is). Patching the
   * thumbnail alone would then draw a fresh image under a stale "Rejected" badge — a card that
   * looks more current than it is, which is its own kind of lie.
   */
  it('clears a stale rejection when the render lands and the server resets it', async () => {
    items = [carouselItem({ reviewStatus: 'rejected', rejectionReason: 'off-brand' })]
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    imagesReady = true
    landedReviewStatus = 'draft'
    await vi.advanceTimersByTimeAsync(16_000)

    await waitFor(() => expect(document.querySelector('img')).not.toBeNull())
    expect(screen.queryByText(/off-brand/i)).toBeNull()
  })

  /**
   * ENG-429 review rounds 4 and 6 — a local review decision beats an in-flight snapshot.
   *
   * Two rounds were spent on this race and NOTHING covered it: round 6 mutation-tested the guard and
   * found that deleting it left all eleven tests green. I had skipped the test on the grounds that
   * driving a reject needs a Radix dialog, which has flaked all night in this worktree — but a
   * `draft` card exposes Approve as a plain button, so that excuse did not survive contact.
   *
   * The race: the poll GETs the row while it is `draft`, the operator approves, the card paints
   * `approved`, and the older response lands still carrying `review_status: 'draft'` — reverting the
   * badge to something the operator already changed, until a reload.
   */
  it('does not let an in-flight snapshot revert a review made while it was pending', async () => {
    items = [carouselItem()]
    let release: (() => void) | undefined
    holdStatusResponse = new Promise<void>((resolve) => { release = resolve })
    imagesReady = true
    landedReviewStatus = 'draft'

    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    // The poll is issued; its response is parked.
    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    await waitFor(() => expect(statusCalls.length).toBeGreaterThan(0))
    vi.useRealTimers()

    // The operator approves while it is still in flight.
    fireEvent.click(await screen.findByRole('button', { name: /approve/i }))
    await waitFor(() => expect(screen.queryByText(/Approved/i)).not.toBeNull())

    // The stale snapshot lands: it must paint the picture and leave the decision alone.
    release?.()
    await waitFor(() => expect(document.querySelector('img')).not.toBeNull())
    expect(screen.queryByText(/Approved/i)).not.toBeNull()
  })

  /** A render that never lands must stop costing requests rather than poll for the life of the tab. */
  it('gives up after a bounded number of attempts', async () => {
    items = [carouselItem()]
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    // The budget is derived from the window now: 10 min / 5s = 120 polls, so both bounds land
    // together at 600s. Past that, nothing more may be asked.
    await vi.advanceTimersByTimeAsync(5_000 * 125)
    const exhausted = statusCalls.length
    await vi.advanceTimersByTimeAsync(5_000 * 20)
    expect(statusCalls.length).toBe(exhausted)
  })

  /**
   * Review round 7, finding 2 — the last hole in the race the epoch guard closes.
   *
   * `hasImages` is what RETIRES the watcher. Applying it while the epoch guard was suppressing the
   * review half stranded the card on a state the server had already moved past: approve lands, the
   * render write then resets the row to `draft` (`select_content_render_variant`), this response
   * predates the approve so its review fields are correctly refused — and nothing ever asks again.
   * The card reads "Approved" while the row is `draft`, and the next Publish 400s unexplained.
   */
  it('keeps watching a card whose review fields it had to refuse', async () => {
    items = [carouselItem()]
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))
    await screen.findByText('Anthropic expands Mythos 5 access')

    // Park the response, then decide locally while it is in flight.
    let release!: () => void
    holdStatusResponse = new Promise<void>((r) => { release = r })
    imagesReady = true
    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    await waitFor(() => expect(statusCalls.length).toBe(1))

    fireEvent.click(screen.getByRole('button', { name: /approve/i }))
    await waitFor(() => expect(screen.getByText(/approved/i)).toBeTruthy())

    release()
    await vi.advanceTimersByTimeAsync(0)

    // The suppressed card must still be asked about. Before the fix the id left the pending set on
    // that same response and was never queried again.
    const before = statusCalls.length
    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    expect(statusCalls.length).toBeGreaterThan(before)
    expect(statusCalls[statusCalls.length - 1]).toContain('co-carousel')
  })

  /**
   * Round 7, finding 3 — readiness and drawability are different questions.
   *
   * A row whose slides landed but from which no URL string can be read (a position-aligned array
   * with a withheld first slide, an element written as an object by a path other than
   * `select_content_render_variant`) used to answer "not ready" and poll its entire budget out,
   * while the feed route reported `hasImages: true` for the very same row.
   */
  it('stops watching a card whose slides landed even when no picture can be drawn', async () => {
    items = [carouselItem()]
    readyThumbnail = null
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    imagesReady = true
    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    await waitFor(() => expect(statusCalls.length).toBeGreaterThan(0))

    const settled = statusCalls.length
    await vi.advanceTimersByTimeAsync(30_000)
    expect(statusCalls.length).toBe(settled)
  })

  /**
   * Round 7, finding 6 — "no row" and "not ready yet" were the same answer on the wire.
   *
   * A hard-deleted piece, or a stale entry the page-1 merge structurally cannot shrink away, keeps
   * its place in the pending set and burns all 120 attempts on a question that can never be
   * answered — no server log, no client warning.
   */
  it('gives up on an id the route does not answer for at all', async () => {
    items = [carouselItem()]
    omitFromReady = ['co-carousel']
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    await waitFor(() => expect(statusCalls.length).toBe(1))

    await vi.advanceTimersByTimeAsync(60_000)
    expect(statusCalls.length).toBe(1)
  })

  /**
   * Round 7, finding 4 — the age gate compared a SERVER timestamp to the BROWSER clock.
   *
   * On a machine running fifteen minutes fast, every freshly-created row read as already past the
   * ten-minute window: the watcher never started and ENG-429 reproduced exactly as before, on the
   * one machine that could not tell. The correction comes from the feed response's `Date` header.
   */
  it('still watches a fresh card on a browser clock running fifteen minutes fast', async () => {
    const SKEW_MS = 15 * 60 * 1000
    // The row is fresh BY THE SERVER'S CLOCK, which is what stamped it.
    const serverNowMs = Date.now() - SKEW_MS
    items = [carouselItem({ createdAt: new Date(serverNowMs - 30_000).toISOString() })]
    feedDateHeader = new Date(serverNowMs).toUTCString()
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    await vi.advanceTimersByTimeAsync(16_000)
    await waitFor(() => expect(statusCalls.length).toBeGreaterThan(0))
  })

  /**
   * Round 7, finding 8 — the one-warning latch silenced every LATER failure too.
   *
   * A transient 500 in the first minute muted the session-rotation 403s that followed for the next
   * nine, reinstating for every failure after the first exactly the silence the warning exists to
   * break.
   */
  it('warns again about a new failure after a poll has succeeded in between', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    items = [carouselItem()]
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    statusHttpStatus = 500
    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    await waitFor(() => expect(warn).toHaveBeenCalledTimes(1))

    statusHttpStatus = 200
    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    await waitFor(() => expect(statusCalls.length).toBeGreaterThan(1))

    statusHttpStatus = 403
    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    await waitFor(() => expect(warn).toHaveBeenCalledTimes(2))
    expect(warn.mock.calls[1][1]).toBe('HTTP 403')
    warn.mockRestore()
  })

  /**
   * Round 7, finding 9 — a duplicated item halved its own budget.
   *
   * `loadMore` appends a page without de-duping, so a row that shifts across the `created_at`
   * cursor boundary can appear twice. Each tick then charged that id twice, spending a ten-minute
   * budget in five — giving up before the 3m49s write this whole fix exists to catch.
   */
  it('asks about a duplicated card once per poll, not twice', async () => {
    items = [carouselItem(), carouselItem()]
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    await waitFor(() => expect(statusCalls.length).toBeGreaterThan(0))
    const ids = new URLSearchParams(statusCalls[0].split('?')[1]).get('ids')!.split(',')
    expect(ids).toEqual(['co-carousel'])
  })

  /**
   * Round 7, finding 7 — nothing exercised either side's cap.
   *
   * Deleting the client's `.slice(0, AWAITING_IMAGE_MAX_WATCHED)` left all 25 tests green, even
   * though the PR's own docblock says that exact drift caused the round-2 bug: ids past the cap
   * were never in the answer, never marked landed, and ticked their budget to exhaustion anyway.
   */
  it('never asks about more ids than the route will answer for', async () => {
    items = Array.from({ length: IMAGE_STATUS_MAX_IDS + 12 }, (_, i) =>
      carouselItem({
        id: `co-${i}`,
        runId: `run-${i}`,
        createdAt: new Date(Date.now() - i * 1000).toISOString(),
      }),
    )
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    await waitFor(() => expect(statusCalls.length).toBeGreaterThan(0))
    const ids = new URLSearchParams(statusCalls[0].split('?')[1]).get('ids')!.split(',')
    expect(ids.length).toBe(IMAGE_STATUS_MAX_IDS)
    // NEWEST first, so the cap drops the pieces least likely to be mid-render.
    expect(ids).toContain('co-0')
    expect(ids).not.toContain(`co-${IMAGE_STATUS_MAX_IDS + 11}`)
  })

  /**
   * Review round 8, finding 1 — the round-7 retirement rule was wired to a fail-DANGEROUS default.
   *
   * `ready ?? {}` on a 200 whose body never carried the field made `answered` empty, so every
   * watched card was retired on the FIRST poll — permanently, for the life of the mount, and in
   * silence, because `res.ok` had already suppressed the warning. A proxy's JSON body, a stale tab
   * polling a renamed field after a redeploy, or a refactor of the route all reach it.
   */
  it('does not retire every card when a 200 arrives without a `ready` body', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    items = [carouselItem()]
    statusBodyMissingReady = true
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    await waitFor(() => expect(statusCalls.length).toBe(1))
    expect(warn).toHaveBeenCalledTimes(1)

    // Still asking. Before the fix the card was retired here and never polled again.
    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    expect(statusCalls.length).toBeGreaterThan(1)
    warn.mockRestore()
  })

  /**
   * Round 8, finding 6 — de-duplication ran BELOW the cap, so duplicates ate watch slots.
   *
   * Round 7 collapsed duplicates inside the tick, which stopped the double charge but not the
   * double slot: with N duplicated pending carousels the client watched 50−N distinct pieces, and
   * the surplus were never asked about at all — not starved, not retired, just absent from a
   * request the route would happily have answered.
   */
  it('fills its whole watch quota with distinct pieces when the list has duplicates', async () => {
    const distinct = Array.from({ length: IMAGE_STATUS_MAX_IDS }, (_, i) =>
      carouselItem({
        id: `co-${i}`,
        runId: `run-${i}`,
        createdAt: new Date(Date.now() - i * 1000).toISOString(),
      }),
    )
    // Ten of them appear twice, as a cursor-boundary re-append would produce.
    items = [...distinct, ...distinct.slice(0, 10)]
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    await waitFor(() => expect(statusCalls.length).toBeGreaterThan(0))
    const ids = new URLSearchParams(statusCalls[0].split('?')[1]).get('ids')!.split(',')
    expect(new Set(ids).size).toBe(IMAGE_STATUS_MAX_IDS)
    // The oldest distinct piece must still make the cut — it only lost its slot to a duplicate.
    expect(ids).toContain(`co-${IMAGE_STATUS_MAX_IDS - 1}`)
  })

  /**
   * Round 8, finding 5 — a refusal that will not heal must reach the operator, not a console.
   *
   * A rotated session, a revoked staff grant or a workspace archived mid-session 403s every poll.
   * The card is then identical to one still rendering, and the only trace was a `console.warn` for
   * whoever was already debugging. Transient 5xx stay quiet: the budget outlives them.
   */
  it('tells the operator when the poll is refused for good, and stays quiet on a blip', async () => {
    const { toast } = await import('sonner')
    items = [carouselItem()]
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    statusHttpStatus = 500
    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    await waitFor(() => expect(statusCalls.length).toBe(1))
    expect(toast.error).not.toHaveBeenCalled()

    statusHttpStatus = 200
    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    statusHttpStatus = 403
    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
  })

  /**
   * Review round 9, finding 3 — the latch was re-armed one line too early.
   *
   * Round 8 cleared it on `res.ok`, immediately above the `!ready` check it had just added. So the
   * 200-without-`ready` branch cleared the latch and then took it again on the very same tick,
   * warning once every 5 seconds for the life of the mount: precisely the console firehose the
   * latch exists to prevent, in the branch that introduced it.
   */
  it('says the same thing once when every poll answers 200 without a body', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    items = [carouselItem()]
    statusBodyMissingReady = true
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS * 6)
    await waitFor(() => expect(statusCalls.length).toBeGreaterThan(5))
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  /**
   * Round 9, finding 4 — the operator signal covered only 401/403.
   *
   * A tab left open across a deploy that lowers the id cap 400s on every poll; a workspace archived
   * or renamed mid-session 404s. Both are permanent, both leave a card identical to one still
   * rendering, and both were console-only. Anything below 500 will not heal on its own.
   */
  it('tells the operator about a 400 that will never succeed', async () => {
    const { toast } = await import('sonner')
    items = [carouselItem()]
    statusHttpStatus = 400
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
  })

  /**
   * Round 9, finding 4 — and a 200 that carries no answer is just as permanent.
   *
   * The code itself calls it a failure, and its docblock says every cause of it blanks the whole
   * feed for the life of the mount. That is not something to leave in a console.
   */
  it('tells the operator when the answer arrives with no body at all', async () => {
    const { toast } = await import('sonner')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    items = [carouselItem()]
    statusBodyMissingReady = true
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    warn.mockRestore()
  })

  /**
   * Round 9, finding 4 — a transient 5xx must NOT reach the operator.
   *
   * The budget outlives a blip, and a toast per blip is its own firehose. This is the half of the
   * rule that stops the fix for finding 4 from becoming a nuisance.
   */
  it('stays quiet at the operator level about a transient server error', async () => {
    const { toast } = await import('sonner')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    items = [carouselItem()]
    statusHttpStatus = 500
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    await vi.advanceTimersByTimeAsync(30_000)
    await waitFor(() => expect(warn).toHaveBeenCalledTimes(1))
    expect(toast.error).not.toHaveBeenCalled()
    warn.mockRestore()
  })


  /**
   * Review round 9, finding 10 — a workspace switch used to spend the budget of rows it left behind.
   *
   * The watcher re-ran the instant `workspace.id` changed, still holding the PREVIOUS workspace's
   * pending ids, because the feed refetch had not landed yet — and if that refetch failed, it never
   * would. The route correctly said nothing about ids belonging to another workspace, and round 7's
   * retirement rule read that silence as "these rows are gone" and marked every one exhausted.
   * Since the attempt map is deliberately never pruned (KNOWN LIMIT 5), coming back left those
   * carousels never polled again, and the operator was returned to the hard reload this PR removes.
   *
   * A workspace switch is a different boundary from "the row scrolled out of view": different rows
   * entirely, so clearing there costs nothing and restores nothing to a stuck row.
   */
  it('gives a carousel a fresh budget when the operator switches workspace and returns', async () => {
    items = [carouselItem()]
    // Standing in for "the ids belong to a workspace this route has never heard of".
    omitFromReady = ['co-carousel']
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { rerender } = renderFeed()
    await waitFor(() => expect(feedCalls).toBeGreaterThan(0))

    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    await waitFor(() => expect(statusCalls.length).toBe(1))
    // Retired: unmentioned means "no such row".
    await vi.advanceTimersByTimeAsync(30_000)
    expect(statusCalls.length).toBe(1)

    rerender(feedTree('ws-2'))
    await vi.advanceTimersByTimeAsync(1_000)
    rerender(feedTree(WS))
    // Back home, and the row is answerable again.
    omitFromReady = []

    await vi.advanceTimersByTimeAsync(ACTIVE_RUNS_POLL_MS)
    await waitFor(() => expect(statusCalls.length).toBeGreaterThan(1))
  })
})
