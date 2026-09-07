/**
 * ENG-533 (ENG-529 U3) — the morning card.
 *
 * Every case below drives the REAL data path: the component fetches `GET /today`, and the fetch is
 * stubbed at the network boundary rather than the hook being mocked out. A test that replaces
 * `useTodayPlan` proves the JSX renders a shape the production read may never produce.
 *
 * `jsdom` has no CSS engine, so `lg:hidden` hides nothing and both treatments are in the tree at
 * once. Assertions that are about ONE treatment scope themselves to its container.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react'

import { TodayCard } from '../TodayCard'
import { PASSED_OVER_CAVEAT } from '../today-copy'
import { WORKSPACE_ID, PLAN_ID, item, plan, routine, view } from './today-fixtures'
import type { TodayView } from '@/lib/editorial/today-view'
import type { Json } from '@/types/database'

vi.mock('@/hooks/useIsPhoneViewport', () => ({
  useViewport: () => ({ isPhone: false, isResolved: true }),
  useIsPhoneViewport: () => false,
}))

const fetchMock = vi.fn()

/** Serve one view, then record every write the card makes against it. */
function serve(payload: TodayView, writes: { url: string; body: unknown }[] = []) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (!init || init.method !== 'POST') {
      return { ok: true, status: 200, json: async () => payload }
    }
    writes.push({ url, body: init.body ? JSON.parse(String(init.body)) : null })
    return { ok: true, status: 200, json: async () => ({ ok: true }) }
  })
  return writes
}

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
})

async function renderCard(payload: TodayView, date: string | null = null) {
  const utils = render(<TodayCard workspaceId={WORKSPACE_ID} date={date} />)
  await waitFor(() => expect(fetchMock).toHaveBeenCalled())
  return utils
}

describe('a proposed card renders the picks, their reasons and their sources', () => {
  it('shows each pick’s headline and the run’s own sentence for it', async () => {
    serve(view())
    await renderCard(view())

    expect(
      await screen.findByText('UAE banks told to publish fee tables in full'),
    ).toBeInTheDocument()
    // "Because:" is the product — it is what a client reads and disagrees with, which is why
    // `reason` is NOT NULL on the row.
    expect(
      screen.getByText(/Every client of ours has a fee page that this rule changes/),
    ).toBeInTheDocument()
  })

  it('links sources by PUBLISHER NAME, never a bare URL and never a count', async () => {
    serve(view())
    await renderCard(view())

    const source = await screen.findByRole('link', { name: 'The National' })
    expect(source).toHaveAttribute('href', 'https://example.com/a')
    expect(source).toHaveAttribute('rel', expect.stringContaining('noopener'))
    expect(screen.queryByText(/1 source/)).toBeNull()
  })

  it('says what silence will do, using the numbers the sweep itself would produce', async () => {
    // The preview comes from `decideConfirmation`, not from a second count in the browser. D5 is
    // only defensible if the client can see in advance exactly what doing nothing does.
    const { container } = await renderCardWith(view())

    // TWICE, on purpose: once under the date and once under the Confirm button. A client who has
    // scrolled to the bottom to press Confirm cannot see the header, and that sentence is what
    // they are agreeing to. Asserted as an exact count so a third copy is a failure too.
    const lines = screen.getAllByText(/Do nothing by 11:00 and 1 piece goes out; 1 is held for you\./)
    expect(lines).toHaveLength(2)
    const bar = container.querySelector('[data-testid="today-confirm-bar"]')
    expect(lines.some((line) => bar!.contains(line))).toBe(true)
  })
})

describe('the risk chip', () => {
  it('is visible on a flagged pick, always — not on hover and not behind a disclosure', async () => {
    serve(view())
    await renderCard(view())

    expect(await screen.findByText(/Flagged: names a private family/)).toBeInTheDocument()
  })

  it('says "held unless you keep it" only while it WOULD be held', async () => {
    serve(view())
    await renderCard(view())
    expect(await screen.findByText(/held unless you keep it/)).toBeInTheDocument()
  })

  it('changes its sentence once the client has kept it', async () => {
    // The flag has not gone away; what it will DO has. Telling a client their kept piece is held
    // would be false, and telling them nothing would drop the flag they need to see.
    const kept = view({
      preview: { willPublish: 2, willHold: 0, heldItemIds: [] },
    })
    serve(kept)
    await renderCard(kept)

    expect(await screen.findByText(/you have kept it, so it will go out/)).toBeInTheDocument()
    expect(screen.queryByText(/held unless you keep it/)).toBeNull()
  })

  it('flags a piece held by the CAP even though it carries no risk flag', async () => {
    // `willBeHeldOnSilence` reads `decideConfirmation`'s answer, not `risk_flag`. Reading the flag
    // would under-report the hold for every piece over the silence cap.
    const capped = view({ preview: { willPublish: 1, willHold: 1, heldItemIds: ['pick-1'] } })
    serve(capped)
    await renderCard(capped)

    // `pick-1` carries no `risk_flag`, so this line can only come from the preview's own answer.
    const group = await screen.findByRole('group', {
      name: /UAE banks told to publish fee tables in full/,
    })
    expect(group).toBeInTheDocument()
    expect(screen.getAllByText(/1 is held for you/).length).toBeGreaterThan(0)
  })
})

describe('Keep / Swap / Drop', () => {
  it('offers all three per pick, with Keep pressed by default', async () => {
    serve(view())
    await renderCard(view())

    const group = await screen.findByRole('group', {
      name: /UAE banks told to publish fee tables in full/,
    })
    expect(within(group).getByRole('button', { name: 'keep' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(within(group).getByRole('button', { name: 'drop' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  it('calls the decide API with the plan, the item and the decision', async () => {
    const writes: { url: string; body: unknown }[] = []
    serve(view(), writes)
    await renderCard(view())

    const group = await screen.findByRole('group', {
      name: /UAE banks told to publish fee tables in full/,
    })
    fireEvent.click(within(group).getByRole('button', { name: 'drop' }))

    await waitFor(() => expect(writes).toHaveLength(1))
    expect(writes[0].url).toBe(`/api/w/${WORKSPACE_ID}/today/decide`)
    expect(writes[0].body).toMatchObject({
      planId: PLAN_ID,
      itemId: 'pick-1',
      decision: 'drop',
      swappedWithItemId: null,
    })
  })

  it('shows the decision the SERVER recorded, not an optimistic guess', async () => {
    // The store CASes on the plan being proposed; a tap that lands late records nothing. Painting
    // the new state before the response would show a client a decision the database refused.
    const dropped = view({
      today: {
        plan: plan(),
        items: [item({ id: 'pick-1', decision: 'drop', headline: 'A dropped pick' })],
        events: [],
      },
    })
    serve(dropped)
    await renderCard(dropped)

    const group = await screen.findByRole('group', { name: /A dropped pick/ })
    expect(within(group).getByRole('button', { name: 'drop' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('surfaces a 409 as a sentence rather than a silent no-op', async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (!init || init.method !== 'POST') {
        return { ok: true, status: 200, json: async () => view() }
      }
      return {
        ok: false,
        status: 409,
        json: async () => ({ error: 'Today’s plan is already locked in — reload to see where it stands.' }),
      }
    })
    await renderCard(view())

    const group = await screen.findByRole('group', {
      name: /UAE banks told to publish fee tables in full/,
    })
    fireEvent.click(within(group).getByRole('button', { name: 'drop' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/already locked in/)
  })
})

describe('the swap sheet', () => {
  it('lists ONLY backups — never another pick, and never a rejected story', async () => {
    serve(view())
    await renderCard(view())

    const group = await screen.findByRole('group', {
      name: /UAE banks told to publish fee tables in full/,
    })
    fireEvent.click(within(group).getByRole('button', { name: 'swap' }))

    const sheet = await screen.findByRole('dialog')
    expect(within(sheet).getByText('A researched backup')).toBeInTheDocument()
    expect(within(sheet).queryByText('A second story about a named family')).toBeNull()
    expect(within(sheet).queryByText('A story only one outlet carries')).toBeNull()
  })

  it('states the consequence — the pick being replaced will not be made', async () => {
    serve(view())
    await renderCard(view())

    const group = await screen.findByRole('group', {
      name: /UAE banks told to publish fee tables in full/,
    })
    fireEvent.click(within(group).getByRole('button', { name: 'swap' }))

    const sheet = await screen.findByRole('dialog')
    expect(within(sheet).getByText(/will not be made/)).toBeInTheDocument()
  })

  it('selecting is not committing — the API is called only on "Use this instead"', async () => {
    const writes: { url: string; body: unknown }[] = []
    serve(view(), writes)
    await renderCard(view())

    const group = await screen.findByRole('group', {
      name: /UAE banks told to publish fee tables in full/,
    })
    fireEvent.click(within(group).getByRole('button', { name: 'swap' }))

    const sheet = await screen.findByRole('dialog')
    fireEvent.click(within(sheet).getByRole('button', { name: /A researched backup/ }))
    expect(writes).toHaveLength(0)

    fireEvent.click(within(sheet).getByRole('button', { name: 'Use this instead' }))
    await waitFor(() => expect(writes).toHaveLength(1))
    expect(writes[0].body).toMatchObject({ decision: 'swap', swappedWithItemId: 'backup-1' })
  })
})

describe('the Confirm button', () => {
  it('is the ONLY filled primary control on the screen, and it is inside the sticky bar', async () => {
    const { container } = await renderCardWith(view())

    const bar = container.querySelector('[data-testid="today-confirm-bar"]')
    expect(bar).toBeTruthy()
    const confirms = screen.getAllByRole('button', { name: /Confirm today’s plan/ })
    expect(confirms).toHaveLength(1)
    expect(bar!.contains(confirms[0])).toBe(true)
  })

  it('is gone once the plan is confirmed — a locked day has nothing left to confirm', async () => {
    const confirmed = view({
      today: {
        plan: plan({ status: 'confirmed', confirmation_kind: 'human', confirmed_at: '2026-09-05T05:12:00.000Z' }),
        items: [item({ id: 'pick-1', decision: 'keep', execution_status: 'queued' })],
        events: [],
      },
      preview: null,
      confirmedByName: 'Amna',
    })
    serve(confirmed)
    await renderCard(confirmed)

    await screen.findByText(/Confirmed by Amna at 09:12\./)
    expect(screen.queryByRole('button', { name: /Confirm today’s plan/ })).toBeNull()
  })

  it('is gone on a past card, which is read-only', async () => {
    serve(view({ historical: true }))
    await renderCard(view({ historical: true }), '2026-09-04')

    await screen.findByText('That day')
    expect(screen.queryByRole('button', { name: /Confirm today’s plan/ })).toBeNull()
  })

  it('posts the plan id and nothing else', async () => {
    const writes: { url: string; body: unknown }[] = []
    serve(view(), writes)
    await renderCard(view())

    fireEvent.click(await screen.findByRole('button', { name: /Confirm today’s plan/ }))
    await waitFor(() => expect(writes).toHaveLength(1))
    expect(writes[0].url).toBe(`/api/w/${WORKSPACE_ID}/today/confirm`)
    expect(writes[0].body).toEqual({ planId: PLAN_ID })
  })
})

describe('after confirmation, each piece shows what happened to it', () => {
  const withStatus = (patch: Parameters<typeof item>[0]) =>
    view({
      today: { plan: plan({ status: 'executing', confirmation_kind: 'human' }), items: [item(patch)], events: [] },
      preview: null,
    })

  it('says "held" in words, with the reason a person can act on', async () => {
    const held = withStatus({
      id: 'pick-1',
      execution_status: 'held',
      held_reason: 'risk_flagged_on_silence',
    })
    serve(held)
    await renderCard(held)

    expect(await screen.findByText(/needs a person to say yes/)).toBeInTheDocument()
  })

  it('names the slot for a scheduled piece', async () => {
    const scheduled = withStatus({ id: 'pick-1', execution_status: 'scheduled' })
    serve(scheduled)
    await renderCard(scheduled)

    expect(await screen.findByText('Scheduled for 13:00.')).toBeInTheDocument()
  })

  it('links a published piece and offers no Drop', async () => {
    const published = withStatus({
      id: 'pick-1',
      execution_status: 'published',
      published_at: '2026-09-05T09:02:00.000Z',
      published_url: 'https://instagram.com/p/abc',
    })
    serve(published)
    await renderCard(published)

    expect(await screen.findByRole('link', { name: 'See the post' })).toHaveAttribute(
      'href',
      'https://instagram.com/p/abc',
    )
    // Drop stays available UNTIL published. A control here would offer to un-publish something.
    expect(screen.queryByRole('button', { name: 'Drop this one' })).toBeNull()
  })

  it('offers Drop right up to publication, and calls the drop route', async () => {
    const making = withStatus({ id: 'pick-1', execution_status: 'making' })
    const writes: { url: string; body: unknown }[] = []
    serve(making, writes)
    await renderCard(making)

    fireEvent.click(await screen.findByRole('button', { name: 'Drop this one' }))
    await waitFor(() => expect(writes).toHaveLength(1))
    expect(writes[0].url).toBe(`/api/w/${WORKSPACE_ID}/today/items/pick-1/drop`)
  })

  it('says when the delivered format is not the planned one', async () => {
    // D12 makes this a RESULT, not a detail: a clip reel is roughly 100x a carousel's reach on this
    // account, so a plan that said clip_reel and produced a carousel must be visible.
    const mismatched = withStatus({
      id: 'pick-1',
      format: 'clip_reel',
      format_delivered: 'carousel',
      execution_status: 'made',
    })
    serve(mismatched)
    await renderCard(mismatched)

    expect(await screen.findByText(/Planned as a clip reel, made as a carousel\./)).toBeInTheDocument()
  })
})

describe('the passed-over list', () => {
  it('carries the always-on caveat, exactly as the leads panel does', async () => {
    serve(view())
    await renderCard(view())
    expect(await screen.findByText(PASSED_OVER_CAVEAT)).toBeInTheDocument()
  })

  it('names the gate in words and shows the run’s own reason', async () => {
    serve(view())
    await renderCard(view())

    expect(await screen.findByText('Only one source carries it')).toBeInTheDocument()
    expect(screen.getByText(/Only one outlet has it and it names no source\./)).toBeInTheDocument()
  })

  it('shows an UNKNOWN gate code rather than dropping the row’s explanation', async () => {
    // The morning run owns this vocabulary and ships separately. A code this file has not heard of
    // must still render — a passed-over story with no explanation is worse than one explained in a
    // word the client has to ask about.
    const future = view({
      today: {
        plan: plan(),
        items: [
          item({
            id: 'rejected-9',
            kind: 'rejected',
            rejection_gate: 'G9',
            rejection_reason: 'A gate that did not exist when the card was written.',
            headline: 'A future rejection',
          }),
        ],
        events: [],
      },
    })
    serve(future)
    await renderCard(future)

    expect(await screen.findByText('G9')).toBeInTheDocument()
    expect(screen.getByText(/A gate that did not exist when the card was written\./)).toBeInTheDocument()
  })
})

describe('the three empties are three different screens', () => {
  it('no routine → the setup interview, and no card at all', async () => {
    const none = view({ routine: null, today: null, preview: null, planDate: null })
    serve(none)
    await renderCard(none)

    expect(await screen.findByText('No newsroom set up yet')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Set up my newsroom' })).toHaveAttribute(
      'href',
      `/w/${WORKSPACE_ID}/today/setup`,
    )
  })

  it('a thin day says nothing was worth posting, and gives the run’s reason', async () => {
    const thin = view({
      today: {
        plan: plan({ status: 'empty', thin_day: true, thin_day_reason: 'nothing cleared the source test.' }),
        items: [],
        events: [],
      },
      preview: null,
    })
    serve(thin)
    await renderCard(thin)

    expect(await screen.findByText('Nothing worth posting today')).toBeInTheDocument()
    // The reason appears ONCE — on the thin-day screen. The header's status line deliberately
    // omits it, because two statements of the same fact a few lines apart read as two facts.
    expect(screen.getAllByText(/nothing cleared the source test\./)).toHaveLength(1)
  })

  it('unreadable feeds is NOT "nothing worth posting" — it names the failure and its fix', async () => {
    const broken = view({
      today: null,
      preview: null,
      feedHealth: { enabled: 2, failing: 2, unreadable: true, firstError: 'connect ETIMEDOUT' },
    })
    serve(broken)
    await renderCard(broken)

    expect(await screen.findByText('Your news feeds could not be read')).toBeInTheDocument()
    expect(screen.getByText(/connect ETIMEDOUT/)).toBeInTheDocument()
    expect(screen.queryByText('Nothing worth posting today')).toBeNull()
  })

  it('one dead feed among several is NOT unreadable', async () => {
    const partly = view({ feedHealth: { enabled: 3, failing: 1, unreadable: false, firstError: 'boom' } })
    serve(partly)
    await renderCard(partly)

    await screen.findByText('UAE banks told to publish fee tables in full')
    expect(screen.queryByText('Your news feeds could not be read')).toBeNull()
  })

  it('a FAILED morning run is not a thin day — the two say different things', async () => {
    const failed = view({
      today: { plan: plan({ status: 'failed', failure_reason: 'the model returned nothing usable' }), items: [], events: [] },
      preview: null,
    })
    serve(failed)
    await renderCard(failed)

    expect(
      await screen.findByText(/Today’s card could not be made: the model returned nothing usable/),
    ).toBeInTheDocument()
    expect(screen.queryByText('Nothing worth posting today')).toBeNull()
  })
})

/**
 * ENG-556 — the card accounts for its own morning.
 *
 * Andre: "I noticed that there wasn't any research done on the social media Instagram posts.
 * What's the reason for this?" He had to ask, and the answer existed — Instagram was measured on
 * 2026-09-03 and marked unreadable — but it lived in a code comment.
 */
describe('what we looked at this morning', () => {
  const CONTEXT = {
    candidate_count: 71,
    candidates_capped: false,
    feeds_read: [
      { name: 'Gulf News', slug: 'gulfnews', articles: 25, status: 'ok: 25 items' },
      { name: 'Khaleej Times — UAE', slug: 'kt', articles: 25, status: 'ok: 25 items' },
      { name: 'Al Jazeera English', slug: 'aj', articles: 0, status: 'ok: 25 items' },
    ],
    scan_summaries: [
      { platform: 'x', status: 'found', topics_found: 4 },
      { platform: 'reddit', status: 'nothing_found', topics_found: 0 },
    ],
    unsearched_platforms: [
      {
        platform: 'instagram',
        label: 'Instagram',
        reason: 'Instagram cannot be read for story discovery. Its posts are images and video behind a login.',
      },
    ],
  }

  // `context as Json`, not `{ context } as never`: `as never` made the whole argument assignable
  // to anything, so a renamed or retyped `daily_plans.context` would still compile and these seven
  // tests would fail at assertion time with an opaque "button not found".
  const withReceipt = (context: unknown = CONTEXT) =>
    view({
      today: { plan: plan({ context: context as Json }), items: [], events: [] },
      preview: null,
    })

  async function openReceipt(payload: ReturnType<typeof view>) {
    serve(payload)
    await renderCard(payload)
    fireEvent.click(await screen.findByRole('button', { name: /What we looked at this morning/ }))
  }

  it('is collapsed by default — it is the reasoning behind the card, not the card', async () => {
    const v = withReceipt()
    serve(v)
    await renderCard(v)

    expect(
      await screen.findByRole('button', { name: /What we looked at this morning/ }),
    ).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Gulf News')).toBeNull()
  })

  it('names every publication read and what each gave', async () => {
    await openReceipt(withReceipt())

    expect(await screen.findByText('Gulf News')).toBeInTheDocument()
    expect(screen.getAllByText('25 stories')).toHaveLength(2)
  })

  it('shows a feed that gave NOTHING — that is what tells a quiet day from a dead feed', async () => {
    await openReceipt(withReceipt())

    expect(await screen.findByText('Al Jazeera English')).toBeInTheDocument()
    expect(screen.getByText('nothing new')).toBeInTheDocument()
  })

  it('ANSWERS THE INSTAGRAM QUESTION on the card, in the reason we measured', async () => {
    // The complaint this whole unit exists for.
    await openReceipt(withReceipt())

    expect(await screen.findByText('Instagram:')).toBeInTheDocument()
    expect(screen.getByText(/images and video behind a login/)).toBeInTheDocument()
  })

  it('reports a scan that ran and found nothing differently from one that broke', async () => {
    await openReceipt(withReceipt())

    expect(await screen.findByText('X: 4 topics.')).toBeInTheDocument()
    expect(screen.getByText('Reddit: read, nothing trending.')).toBeInTheDocument()
  })

  it('says when the read hit its ceiling, so a full pack is not mistaken for the whole world', async () => {
    // `candidate_count` is the FILTERED list and the cap is measured on the raw read, so the two
    // numbers can differ — the sentence used to name this count as "its ceiling", which is a
    // contradiction inside itself whenever a row was dropped for a missing url.
    await openReceipt(withReceipt({ ...CONTEXT, candidate_count: 38, candidates_capped: true }))

    expect(await screen.findByText(/38 stories/)).toBeInTheDocument()
    expect(screen.getByText(/crowd out a quieter one/)).toBeInTheDocument()
  })

  it('says a FAILED feed could not be read, never that its paper was quiet', async () => {
    // `status` was threaded from the database through the pack and the plan context and then never
    // rendered, so a 503 from Gulf News displayed as "nothing new" — and on a feeds-unreadable day
    // the card and the receipt contradicted each other on the same screen.
    await openReceipt(
      withReceipt({
        ...CONTEXT,
        feeds_read: [{ name: 'Gulf News', slug: 'gulfnews', articles: 0, status: 'failed: 503' }],
      }),
    )

    expect(await screen.findByText('could not be read')).toBeInTheDocument()
    expect(screen.queryByText('nothing new')).toBeNull()
  })

  it.each([
    ['platform_unreadable', /not searched/],
    ['no_subject', /has not said what it covers/],
    ['uncorroborated', /could not evidence/],
  ])('does NOT report %s as "read, nothing trending"', async (status, needle) => {
    // All three carry zero topics. Collapsing them asserts the platform was quiet, which is false
    // for every one of them — and `uncorroborated` reached production saying exactly that about an
    // X scan that had found five real banking topics it could not cite.
    await openReceipt(
      withReceipt({
        ...CONTEXT,
        scan_summaries: [{ platform: 'x', platform_label: 'X', status, topics_found: 0 }],
      }),
    )

    expect(await screen.findByText(needle)).toBeInTheDocument()
    expect(screen.queryByText('X: read, nothing trending.')).toBeNull()
  })

  it('uses the label the run recorded, not one title-cased on the client', async () => {
    // `charAt(0).toUpperCase()` produced "Tiktok" and "Linkedin" beside the spec's own correct
    // labels in the "Not searched" list directly below.
    await openReceipt(
      withReceipt({
        ...CONTEXT,
        scan_summaries: [
          { platform: 'tiktok', platform_label: 'TikTok', status: 'nothing_found', topics_found: 0 },
        ],
      }),
    )

    expect(await screen.findByText('TikTok: read, nothing trending.')).toBeInTheDocument()
  })

  it('drops a scan entry with no platform instead of narrating it', async () => {
    await openReceipt(
      withReceipt({
        ...CONTEXT,
        scan_summaries: [{}, [], { platform: 'x', platform_label: 'X', status: 'found', topics_found: 2 }],
      }),
    )

    expect(await screen.findByText('X: 2 topics.')).toBeInTheDocument()
    expect(screen.queryByText(/A platform/)).toBeNull()
  })

  it('renders NOTHING for a plan written before this shipped', async () => {
    // Every key absent. A card that predates the receipt is not an empty state worth a heading.
    const old = withReceipt({})
    serve(old)
    await renderCard(old)

    expect(screen.queryByRole('button', { name: /What we looked at this morning/ })).toBeNull()
  })

  it('survives a malformed context instead of taking the card down with it', async () => {
    const junk = withReceipt({ feeds_read: 'not an array', scan_summaries: [null, 42] })
    serve(junk)
    await renderCard(junk)

    expect(screen.queryByRole('button', { name: /What we looked at this morning/ })).toBeNull()
  })
})

describe('a paused routine', () => {
  it('says nothing will publish, and offers to start it again instead of decisions', async () => {
    const paused = view({
      routine: routine({ status: 'paused', pause_reason: 'Away until Monday' }),
    })
    serve(paused)
    await renderCard(paused)

    expect(await screen.findByText(/Paused — nothing will publish\./)).toBeInTheDocument()
    expect(screen.getByText(/Reason given: Away until Monday/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Start it again/ })).toBeInTheDocument()
    // A control that does nothing is worse than one that is not there.
    expect(screen.queryByRole('button', { name: /Confirm today’s plan/ })).toBeNull()
  })

  it('offers the pause switch while the routine is running', async () => {
    const writes: { url: string; body: unknown }[] = []
    serve(view(), writes)
    await renderCard(view())

    fireEvent.click(await screen.findByRole('button', { name: /I’m away — pause the routine/ }))
    const sheet = await screen.findByRole('dialog')
    fireEvent.change(within(sheet).getByLabelText(/Why\?/), { target: { value: 'Boarding' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Pause it' }))

    await waitFor(() => expect(writes).toHaveLength(1))
    expect(writes[0].url).toBe(`/api/w/${WORKSPACE_ID}/today/routine/pause`)
    expect(writes[0].body).toEqual({ paused: true, reason: 'Boarding' })
  })

  it('says pausing stops today as well, before the client commits to it', async () => {
    serve(view())
    await renderCard(view())

    fireEvent.click(await screen.findByRole('button', { name: /I’m away — pause the routine/ }))
    const sheet = await screen.findByRole('dialog')
    expect(within(sheet).getByText(/Anything already lined up for today is stopped/)).toBeInTheDocument()
  })
})

describe('no Instagram connected', () => {
  it('says so, and says everything else still runs', async () => {
    const noIg = view({ instagramConnected: false })
    serve(noIg)
    await renderCard(noIg)

    expect(await screen.findByText(/No Instagram account is connected/)).toBeInTheDocument()
    // NOT "nothing will happen" — the pieces are still made and wait.
    expect(screen.getByText(/the pieces get made and wait for you/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Connect Instagram/ })).toHaveAttribute(
      'href',
      `/w/${WORKSPACE_ID}/connectors`,
    )
  })

  it('says nothing when it IS connected', async () => {
    serve(view())
    await renderCard(view())
    await screen.findByText('UAE banks told to publish fee tables in full')
    expect(screen.queryByText(/No Instagram account is connected/)).toBeNull()
  })
})

describe('the footage line on a clip reel', () => {
  it('tells the client what to do and by when', async () => {
    serve(view())
    await renderCard(view())

    expect(
      await screen.findByText(/paste a link or upload one before 11:00, or it becomes a carousel/),
    ).toBeInTheDocument()
  })

  it('refuses to call an unlicensed clip usable', async () => {
    const unlicensed = view({
      today: {
        plan: plan(),
        items: [
          item({
            id: 'pick-1',
            format: 'clip_reel',
            slide_count: null,
            material: { footage: { status: 'unlicensed', source_account: 'someone' } },
          }),
        ],
        events: [],
      },
    })
    serve(unlicensed)
    await renderCard(unlicensed)

    expect(await screen.findByText(/no permission is recorded, so we cannot use it/)).toBeInTheDocument()
  })

  it('posts a pasted link to the footage route', async () => {
    const writes: { url: string; body: unknown }[] = []
    serve(view(), writes)
    await renderCard(view())

    fireEvent.click(await screen.findByRole('button', { name: 'Add a clip' }))
    fireEvent.change(screen.getByLabelText(/Paste a link/), {
      target: { value: 'https://example.com/clip.mp4' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Use' }))

    await waitFor(() => expect(writes).toHaveLength(1))
    expect(writes[0].url).toBe(`/api/w/${WORKSPACE_ID}/today/items/pick-2/footage`)
    expect(writes[0].body).toEqual({ clipUrl: 'https://example.com/clip.mp4' })
  })

  it('says the upload ceiling BEFORE the tap, not as a 413 afterwards', async () => {
    serve(view())
    await renderCard(view())

    fireEvent.click(await screen.findByRole('button', { name: 'Add a clip' }))
    expect(screen.getByRole('button', { name: /upload one \(under 4 MB\)/ })).toBeInTheDocument()
  })
})

describe('the history strip', () => {
  it('lists past days with who confirmed them, linking through ?date=', async () => {
    const withHistory = view({
      history: [
        { planDate: '2026-09-04', status: 'completed', confirmationKind: 'human', confirmedByName: 'Amna', pieces: 3, thinDay: false },
        { planDate: '2026-09-03', status: 'completed', confirmationKind: 'silence', confirmedByName: null, pieces: 2, thinDay: false },
        { planDate: '2026-09-02', status: 'empty', confirmationKind: null, confirmedByName: null, pieces: 0, thinDay: true },
      ],
    })
    serve(withHistory)
    await renderCard(withHistory)

    const strip = await screen.findByRole('region', { name: 'Recent cards' })
    const links = within(strip).getAllByRole('link')
    expect(links[0]).toHaveAttribute('href', `/w/${WORKSPACE_ID}/today?date=2026-09-04`)
    expect(within(strip).getByText(/3 pieces · Amna/)).toBeInTheDocument()
    // The number §7 says will tell us whether D5 was wrong, said in words a client understands.
    expect(within(strip).getByText(/2 pieces · nobody answered/)).toBeInTheDocument()
    expect(within(strip).getByText(/Nothing worth posting/)).toBeInTheDocument()
  })
})

describe('the timezone fallback is explained rather than hidden', () => {
  it('says the card is not filed under today’s date when the lookup fell back', async () => {
    const fell = view({ fromFallback: true })
    serve(fell)
    await renderCard(fell)

    expect(await screen.findByText(/The routine’s time zone changed/)).toBeInTheDocument()
  })
})

/** `render` + wait, returning the container for the one case that needs to scope by DOM. */
async function renderCardWith(payload: TodayView) {
  serve(payload)
  const utils = render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)
  await waitFor(() => expect(fetchMock).toHaveBeenCalled())
  await screen.findByRole('button', { name: /Confirm today’s plan/ })
  return utils
}
