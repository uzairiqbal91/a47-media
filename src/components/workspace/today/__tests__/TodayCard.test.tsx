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
import { MAX_BACKUPS } from '@/lib/editorial/types'
import type { Json } from '@/types/database'

// ENG-1486 — a desk by default. The swap SHEET and the confirm BAR are the phone's, so the tests
// about them set `viewport.isPhone`; on a desk the swap opens inline and Confirm sits in the rail.
let viewport = { isPhone: false, isResolved: true }
vi.mock('@/hooks/useIsPhoneViewport', () => ({
  useViewport: () => viewport,
  useIsPhoneViewport: () => viewport.isPhone,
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
  viewport = { isPhone: false, isResolved: true }
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

/**
 * A pick's headline, inside the picks. ENG-1486: on a desk the rail lists what goes out by headline
 * too, so an unscoped lookup would find two.
 */
async function findInPicks(text: string) {
  return within(await screen.findByRole('region', { name: 'Today’s picks' })).getByText(text)
}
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
      await findInPicks('UAE banks told to publish fee tables in full'),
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

    // TWICE, on purpose: once under the date and once under the Confirm button (in the desk's rail,
    // ENG-1486). A client pressing Confirm may not see the header, and that sentence is what they
    // are agreeing to. Asserted as an exact count so a third copy is a failure too.
    const lines = screen.getAllByText(/Do nothing by 11:00 and 1 piece goes out; 1 is held for you\./)
    expect(lines).toHaveLength(2)
    const rail = container.querySelector('[data-testid="today-decision-rail"]')
    expect(lines.some((line) => rail!.contains(line))).toBe(true)
  })
})

describe('the risk chip', () => {
  it('is visible on a flagged pick, always — not on hover and not behind a disclosure', async () => {
    serve(view())
    await renderCard(view())

    expect(await screen.findByText(/Flagged: names a private family/)).toBeInTheDocument()
  })

  it('draws the flag on the A47 wash, never in amber (ENG-1486)', async () => {
    serve(view())
    await renderCard(view())
    const flag = await screen.findByTestId('risk-flag')
    expect(flag.className).toContain('bg-accent')
    expect(flag.className).not.toMatch(/amber/)
    expect(flag).toHaveTextContent(/^Flagged: names a private family\. It is held unless you keep it\.$/)
  })

  it('says "held unless you keep it" only while it WOULD be held', async () => {
    serve(view())
    await renderCard(view())
    expect(await screen.findByText(/held unless you keep it/)).toBeInTheDocument()
  })

  it('ENG-1007 — on a "don\'t post it" routine, never promises that Keep will send it out', async () => {
    // Every unapproved story is held at the deadline, kept or not — only Confirm sends anything.
    const holding = view({
      routine: routine({ deadline_silence_action: 'hold' }),
      preview: { willPublish: 0, willHold: 2, heldItemIds: ['pick-1', 'pick-2'] },
    })
    serve(holding)
    await renderCard(holding)

    expect(await screen.findByText(/goes out only if you confirm today’s plan/)).toBeInTheDocument()
    expect(screen.queryByText(/held unless you keep it/)).toBeNull()
    expect(screen.getAllByText('Approve by 11:00. Nothing posts without your approval.').length).toBeGreaterThan(0)
  })

  it('changes its sentence once the client has kept it', async () => {
    // The flag has not gone away; what it will DO has. Telling a client their kept piece is held
    // would be false, and telling them nothing would drop the flag they need to see.
    const kept = view({
      preview: { willPublish: 2, willHold: 0, heldItemIds: [] },
    })
    serve(kept)
    await renderCard(kept)

    expect(await screen.findByText(/have kept it, so it will go out/)).toBeInTheDocument()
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
    // ENG-1006 — the answer a person gave reads in the past tense.
    expect(within(group).getByRole('button', { name: 'dropped' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('a Keep tap visibly lands — an answered Keep reads "kept", an untouched one "keep"', async () => {
    // ENG-1006. Keep is pressed by default, so before this a tap on it changed nothing on screen:
    // on production 35 of 56 taps were exactly that, and one story was kept twice in 12 seconds.
    const answered = view({
      today: {
        plan: plan(),
        items: [
          item({ id: 'pick-1', headline: 'An answered pick', decision: 'keep', sources: [{ title: 't', url: 'https://example.com/k', publisher: 'P' }] }),
          item({ id: 'pick-2', headline: 'An untouched pick', sources: [{ title: 't', url: 'https://example.com/u', publisher: 'P' }] }),
        ],
        events: [],
      },
    })
    serve(answered)
    await renderCard(answered)

    const kept = await screen.findByRole('group', { name: /An answered pick/ })
    expect(within(kept).getByRole('button', { name: 'kept' })).toHaveAttribute('aria-pressed', 'true')
    const untouched = screen.getByRole('group', { name: /An untouched pick/ })
    expect(within(untouched).getByRole('button', { name: 'keep' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(untouched).queryByRole('button', { name: 'kept' })).toBeNull()
  })

  it('a tap after the deadline re-reads at once and shows how the day was approved (ENG-1006)', async () => {
    // The deadline approved the day between the last poll and the tap. The 409 is not the
    // person's mistake: the card re-reads straight away, the buttons go, and each story says it
    // was approved automatically — nothing is left on screen that looks like it should work.
    let locked = false
    const lockedView = view({
      today: {
        plan: plan({ status: 'confirmed', confirmation_kind: 'silence', confirmed_at: '2026-09-05T07:00:45.000Z' }),
        items: [
          item({
            id: 'pick-1',
            headline: 'UAE banks told to publish fee tables in full',
            decision: 'keep',
            auto_approved: true,
            execution_status: 'queued',
          }),
        ],
        events: [],
      },
      preview: null,
    })
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (!init || init.method !== 'POST') {
        return { ok: true, status: 200, json: async () => (locked ? lockedView : view()) }
      }
      locked = true
      return {
        ok: false,
        status: 409,
        json: async () => ({
          error: 'Today’s plan is already locked in, so this can no longer be changed — the card now shows where it stands.',
          code: 'plan_not_proposed',
        }),
      }
    })
    await renderCard(view())

    const group = await screen.findByRole('group', {
      name: /UAE banks told to publish fee tables in full/,
    })
    fireEvent.click(within(group).getByRole('button', { name: 'drop' }))

    // A neutral notice, not the red banner — nothing the person did failed.
    expect(await screen.findByRole('status')).toHaveTextContent(/already locked in/)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(
      await screen.findByText('Approved automatically at 11:00. Nobody confirmed it by the deadline.'),
    ).toBeInTheDocument()
    expect(screen.getByText('Approved automatically at 11:00.')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: /UAE banks told to publish fee tables in full/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Confirm today’s plan/ })).toBeNull()
  })

  it('a Confirm after the deadline does the same — no dead button left behind', async () => {
    let locked = false
    const lockedView = view({
      today: {
        plan: plan({ status: 'confirmed', confirmation_kind: 'silence', confirmed_at: '2026-09-05T07:00:45.000Z' }),
        items: [item({ id: 'pick-1', decision: 'keep', auto_approved: true, execution_status: 'queued' })],
        events: [],
      },
      preview: null,
    })
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (!init || init.method !== 'POST') {
        return { ok: true, status: 200, json: async () => (locked ? lockedView : view()) }
      }
      locked = true
      return {
        ok: false,
        status: 409,
        json: async () => ({ error: 'Today’s plan was already locked in — the card now shows where it stands.', code: 'not_proposed' }),
      }
    })
    render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)

    fireEvent.click(await screen.findByRole('button', { name: /Confirm today’s plan/ }))

    expect(await screen.findByRole('status')).toHaveTextContent(/already locked in/)
    await waitFor(() => expect(screen.queryByRole('button', { name: /Confirm today’s plan/ })).toBeNull())
    expect(screen.getByText(/^Approved automatically at 11:00. Nobody confirmed it/)).toBeInTheDocument()
  })

  it('closes the swap sheet when the day locked under it', async () => {
    viewport = { isPhone: true, isResolved: true }
    let locked = false
    const lockedView = view({
      today: {
        plan: plan({ status: 'confirmed', confirmation_kind: 'silence', confirmed_at: '2026-09-05T07:00:45.000Z' }),
        items: [item({ id: 'pick-1', decision: 'keep', auto_approved: true, execution_status: 'queued' })],
        events: [],
      },
      preview: null,
    })
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (!init || init.method !== 'POST') {
        return { ok: true, status: 200, json: async () => (locked ? lockedView : view()) }
      }
      locked = true
      return {
        ok: false,
        status: 409,
        json: async () => ({ error: 'Today’s plan is already locked in.', code: 'plan_not_proposed' }),
      }
    })
    await renderCard(view())

    const group = await screen.findByRole('group', { name: /UAE banks told to publish fee tables in full/ })
    fireEvent.click(within(group).getByRole('button', { name: 'swap' }))
    const sheet = await screen.findByRole('dialog')
    fireEvent.click(within(sheet).getByRole('button', { name: /A researched backup/ }))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Use this instead' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('status')).toHaveTextContent(/already locked in/)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('keeps a 409 that is NOT a lock (a taken backup) in the red banner', async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (!init || init.method !== 'POST') return { ok: true, status: 200, json: async () => view() }
      return {
        ok: false,
        status: 409,
        json: async () => ({ error: 'That backup is already standing in for another pick.', code: 'backup_unavailable' }),
      }
    })
    await renderCard(view())

    const group = await screen.findByRole('group', { name: /UAE banks told to publish fee tables in full/ })
    fireEvent.click(within(group).getByRole('button', { name: 'drop' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/already standing in/)
  })
})

/**
 * ENG-555 — five swaps instead of two, and what the card says when there are fewer.
 *
 * Andre: "for swap content, we need at least 5 swap content. the current one is way to few." Five
 * is a TARGET. A backup is drawn only from stories that cleared gates G1-G6, so a thin day offers
 * fewer and the card says so — filling to five out of the rejected pile would hand a client a
 * one-tap swap into a story the run itself refused.
 */
describe('how many swaps the card offers', () => {
  const withBackups = (count: number) =>
    view({
      today: {
        plan: plan(),
        items: [
          item({ id: 'pick-1', kind: 'pick', headline: 'The pick' }),
          ...Array.from({ length: count }, (_, i) =>
            item({
              id: `backup-${i}`,
              kind: 'backup',
              position: i + 1,
              headline: `Backup number ${i}`,
              slot_time: null,
              slot_at: null,
            }),
          ),
        ],
        events: [],
      },
      preview: { willPublish: 1, willHold: 0, heldItemIds: [] },
    })

  it('lists every backup the run produced, not the two it used to cap at', async () => {
    const full = withBackups(MAX_BACKUPS)
    serve(full)
    await renderCard(full)

    await screen.findByText('Backup number 0')
    for (let i = 0; i < MAX_BACKUPS; i += 1) {
      expect(screen.getByText(`Backup number ${i}`)).toBeInTheDocument()
    }
  })

  it('drops the two-only wording — the heading no longer says "either"', async () => {
    const five = withBackups(MAX_BACKUPS)
    serve(five)
    await renderCard(five)

    await screen.findByText('Backup number 0')
    expect(screen.getByText('Already researched: swap any of these in')).toBeInTheDocument()
    expect(screen.queryByText(/swap either in/)).toBeNull()
  })

  it('says how many cleared when the run found fewer than it aimed for', async () => {
    const two = withBackups(2)
    serve(two)
    await renderCard(two)

    await screen.findByText('Backup number 0')
    expect(screen.getByText(/2 stories cleared the bar for a swap today/)).toBeInTheDocument()
  })

  it('says it in the singular for one', async () => {
    const one = withBackups(1)
    serve(one)
    await renderCard(one)

    await screen.findByText('Backup number 0')
    expect(screen.getByText(/One story cleared the bar for a swap today/)).toBeInTheDocument()
  })

  it('SAYS SO when nothing cleared — the case the sentence exists for', async () => {
    // Review finding: this lived inside `backups.length > 0`, so the one state it was written for
    // rendered nothing at all.
    const none = withBackups(0)
    serve(none)
    await renderCard(none)

    await findInPicks('The pick')
    expect(screen.getByText(/No story cleared the bar for a swap today/)).toBeInTheDocument()
  })

  it('stays quiet at the full target — the count already speaks for itself', async () => {
    const five = withBackups(MAX_BACKUPS)
    serve(five)
    await renderCard(five)

    await screen.findByText('Backup number 0')
    expect(screen.queryByText(/cleared the bar for a swap today/)).toBeNull()
  })
})

describe('the swap sheet (phone)', () => {
  beforeEach(() => {
    viewport = { isPhone: true, isResolved: true }
  })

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

  it('links each backup, so a story can be READ before it is swapped in', async () => {
    // The whole request. This is the screen where the swap is actually chosen.
    serve(view())
    await renderCard(view())

    const group = await screen.findByRole('group', {
      name: /UAE banks told to publish fee tables in full/,
    })
    fireEvent.click(within(group).getByRole('button', { name: 'swap' }))

    const sheet = await screen.findByRole('dialog')
    expect(within(sheet).getByRole('link', { name: 'Gulf News' })).toHaveAttribute(
      'href',
      'https://example.com/backup',
    )
  })

  it('puts that link OUTSIDE the selection button', async () => {
    // An <a> inside a <button> is invalid HTML and the button's click would swallow it: a client
    // trying to read the story would select it instead. This asserts the containment, because the
    // rendered output looks identical either way.
    serve(view())
    await renderCard(view())

    const group = await screen.findByRole('group', {
      name: /UAE banks told to publish fee tables in full/,
    })
    fireEvent.click(within(group).getByRole('button', { name: 'swap' }))

    const sheet = await screen.findByRole('dialog')
    const link = within(sheet).getByRole('link', { name: 'Gulf News' })
    expect(link.closest('button')).toBeNull()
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

describe('the desk’s inline swap (ENG-1486)', () => {
  it('opens under the pick, lists ONLY backups, and links each one', async () => {
    serve(view())
    await renderCard(view())

    const group = await screen.findByRole('group', { name: /UAE banks told to publish fee tables in full/ })
    fireEvent.click(within(group).getByRole('button', { name: 'swap' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    const inline = await screen.findByRole('region', { name: /Swap “UAE banks told to publish fee tables in full”/ })
    expect(within(group).getByRole('button', { name: 'swap' })).toHaveAttribute('aria-expanded', 'true')
    expect(within(inline).getByText('A researched backup')).toBeInTheDocument()
    expect(within(inline).queryByText('A second story about a named family')).toBeNull()
    expect(within(inline).queryByText('A story only one outlet carries')).toBeNull()
    // The address is printed too, so the client sees where the story comes from before pressing.
    expect(within(inline).getByRole('link', { name: 'Gulf News · example.com/backup ↗' })).toHaveAttribute('href', 'https://example.com/backup')
  })

  it('swaps in with one press of the row’s own button', async () => {
    const writes: { url: string; body: unknown }[] = []
    serve(view(), writes)
    await renderCard(view())

    const group = await screen.findByRole('group', { name: /UAE banks told to publish fee tables in full/ })
    fireEvent.click(within(group).getByRole('button', { name: 'swap' }))
    const inline = await screen.findByRole('region', { name: /Swap “UAE banks/ })
    fireEvent.click(within(inline).getByRole('button', { name: 'Swap in' }))

    await waitFor(() => expect(writes).toHaveLength(1))
    expect(writes[0].body).toMatchObject({ decision: 'swap', itemId: 'pick-1', swappedWithItemId: 'backup-1' })
  })

  it('shows each story’s picture once the pictures route answers, and lays out without one before', async () => {
    fetchMock.mockImplementation(async (url: string) => ({
      ok: true,
      status: 200,
      json: async () =>
        String(url).includes('/today/pictures')
          ? { pictures: { 'https://example.com/a': 'https://cdn.example.com/a.jpg', 'https://example.com/backup': 'https://cdn.example.com/b.jpg' } }
          : view(),
    }))
    const { container } = render(<TodayCard workspaceId={WORKSPACE_ID} date={null} />)
    await findInPicks('UAE banks told to publish fee tables in full')

    await waitFor(() => expect(container.querySelector('[data-testid="pick-picture"]')).toHaveAttribute('src', 'https://cdn.example.com/a.jpg'))
    // Only pick-1 has a picture; pick-2 is laid out without one.
    expect(container.querySelectorAll('[data-testid="pick-picture"]')).toHaveLength(1)
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/today/pictures'))).toHaveLength(1)
  })
})

describe('the Confirm button', () => {
  it('is ONE button on the page, in the rail on a desk', async () => {
    const { container } = await renderCardWith(view())

    const rail = container.querySelector('[data-testid="today-decision-rail"]')
    expect(rail).toBeTruthy()
    expect(container.querySelector('[data-testid="today-confirm-bar"]')).toBeNull()
    const confirms = screen.getAllByRole('button', { name: /Confirm today’s plan/ })
    expect(confirms).toHaveLength(1)
    expect(rail!.contains(confirms[0])).toBe(true)
  })

  it('lists what goes out, at what time, in the rail', async () => {
    const { container } = await renderCardWith(view())
    const rail = container.querySelector('[data-testid="today-decision-rail"]') as HTMLElement
    expect(within(rail).getByText('13:00')).toBeInTheDocument()
    expect(within(rail).getByText('UAE banks told to publish fee tables in full')).toBeInTheDocument()
    expect(within(rail).getByText(/held if nobody answers/)).toBeInTheDocument()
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

    // Twice: the header and the one story — ENG-1006 puts the approval on each story too.
    expect(await screen.findAllByText('Approved by Amna at 09:12.')).toHaveLength(2)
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

/**
 * ENG-1006 — Asad tapped Approve after the deadline had already approved the day and read the card
 * as broken. Each story now says how it was approved, where its buttons used to be.
 */
describe('after the deadline, each story says how it was approved', () => {
  const autoApproved = view({
    today: {
      plan: plan({ status: 'executing', confirmation_kind: 'silence', confirmed_at: '2026-09-05T05:45:47.000Z' }),
      items: [
        item({ id: 'pick-1', headline: 'Went ahead', decision: 'keep', auto_approved: true, execution_status: 'queued' }),
        item({
          id: 'pick-2',
          position: 2,
          headline: 'Flagged and held',
          decision: 'keep',
          auto_approved: true,
          risk_flag: true,
          risk_note: 'names a private family',
          execution_status: 'held',
          held_reason: 'risk_flagged_on_silence',
        }),
      ],
      events: [],
    },
    preview: null,
  })

  it('names the time in the routine’s zone, in the header and on the story', async () => {
    serve(autoApproved)
    await renderCard(autoApproved)

    // 05:45:47 UTC is 09:45 in Dubai — the card's clock is the plan's zone, like every other time on it.
    expect(
      await screen.findByText('Approved automatically at 09:45. Nobody confirmed it by the deadline.'),
    ).toBeInTheDocument()
    const story = screen.getByText('Went ahead').closest('article')!
    expect(within(story).getByText('Approved automatically at 09:45.')).toBeInTheDocument()
    // "Went out" was the old sentence, and it was false: nothing goes out at the deadline.
    expect(screen.queryByText(/Went out as proposed/)).toBeNull()
  })

  it('does not call a story approved when the deadline held it instead', async () => {
    serve(autoApproved)
    await renderCard(autoApproved)

    const held = (await screen.findByText('Flagged and held')).closest('article')!
    expect(within(held).queryByText(/Approved automatically/)).toBeNull()
    expect(within(held).getByText(/needs a person to say yes/)).toBeInTheDocument()
  })

  it('does not call a piece approved when our checks refused to approve it', async () => {
    // `checks_need_review`'s own sentence says "it was not approved automatically"; the card must
    // not say the opposite one line above it.
    const checks = view({
      today: {
        plan: plan({ status: 'executing', confirmation_kind: 'silence', confirmed_at: '2026-09-05T05:45:47.000Z' }),
        items: [
          item({ id: 'pick-1', headline: 'Checks held it', decision: 'keep', auto_approved: true, execution_status: 'held', held_reason: 'checks_need_review' }),
        ],
        events: [],
      },
      preview: null,
    })
    serve(checks)
    await renderCard(checks)

    const story = (await screen.findByText('Checks held it')).closest('article')!
    expect(within(story).queryByText(/^Approved automatically/)).toBeNull()
    expect(within(story).getByText(/not approved automatically/)).toBeInTheDocument()
  })

  it('credits a Keep the person gave before the deadline locked the day', async () => {
    const kept = view({
      today: {
        plan: plan({ status: 'executing', confirmation_kind: 'silence', confirmed_at: '2026-09-05T05:45:47.000Z' }),
        items: [
          item({ id: 'pick-1', headline: 'Kept by hand', decision: 'keep', decided_by: 'u1', auto_approved: false, execution_status: 'queued' }),
        ],
        events: [],
      },
      preview: null,
    })
    serve(kept)
    await renderCard(kept)

    const story = (await screen.findByText('Kept by hand')).closest('article')!
    expect(within(story).getByText('Kept, then approved automatically at 09:45.')).toBeInTheDocument()
  })

  it('turns a held piece’s link into the next action: open it', async () => {
    const heldForReview = view({
      today: {
        plan: plan({ status: 'executing', confirmation_kind: 'human', confirmed_at: '2026-09-05T05:12:00.000Z' }),
        items: [
          item({
            id: 'pick-1',
            decision: 'keep',
            execution_status: 'held',
            held_reason: 'painted_words_mismatch',
            content_output_id: 'e700c5cf-8206-41d2-a9d9-0115250eb581',
          }),
        ],
        events: [],
      },
      preview: null,
      confirmedByName: 'Asad',
    })
    const writes = serve(heldForReview)
    await renderCard(heldForReview)

    // Approved, THEN held at its slot by a slide check — both facts, in that order.
    expect(await screen.findAllByText('Approved by Asad at 09:12.')).toHaveLength(2)
    expect(screen.getByText(/do not match its copy/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open the piece' })).toHaveAttribute(
      'href',
      `/w/${WORKSPACE_ID}/library?piece=e700c5cf-8206-41d2-a9d9-0115250eb581`,
    )
    expect(screen.queryByRole('link', { name: 'See the piece' })).toBeNull()

    // ENG-1712 — and the person's yes, right here: the piece page has no Approve for it.
    fireEvent.click(screen.getByRole('button', { name: 'Looks right — post it' }))
    await waitFor(() => expect(writes.map((write) => write.url)).toEqual([`/api/w/${WORKSPACE_ID}/today/items/pick-1/release`]))
  })

  it('ENG-1712 — no "post it" on a story held for anything but a look (no Instagram connected)', async () => {
    const noConnection = view({
      today: {
        plan: plan({ status: 'executing', confirmation_kind: 'human', confirmed_at: '2026-09-05T05:12:00.000Z' }),
        items: [item({ id: 'pick-1', decision: 'keep', execution_status: 'held', held_reason: 'no_connection', content_output_id: 'e700c5cf-8206-41d2-a9d9-0115250eb581' })],
        events: [],
      },
      preview: null,
    })
    serve(noConnection)
    await renderCard(noConnection)
    expect(await screen.findByRole('link', { name: 'Open the piece' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Looks right — post it' })).toBeNull()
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

  it('links a made piece into Library so the slides can be opened', async () => {
    const made = withStatus({
      id: 'pick-1',
      execution_status: 'made',
      content_output_id: 'e700c5cf-8206-41d2-a9d9-0115250eb581',
    })
    serve(made)
    await renderCard(made)

    expect(await screen.findByRole('link', { name: 'See the piece' })).toHaveAttribute(
      'href',
      `/w/${WORKSPACE_ID}/library?piece=e700c5cf-8206-41d2-a9d9-0115250eb581`,
    )
    // ENG-1849 — a made carousel opens straight at its "Fix slides" panel.
    expect(screen.getByRole('link', { name: 'Fix slides' })).toHaveAttribute(
      'href',
      `/w/${WORKSPACE_ID}/library?piece=e700c5cf-8206-41d2-a9d9-0115250eb581#fix-slides`,
    )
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
    // ENG-1849 — a posted carousel can no longer be fixed.
    expect(screen.queryByRole('link', { name: 'Fix slides' })).toBeNull()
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

  it('ENG-1862 — offers "Take back approval" on a made piece and calls the take-back route', async () => {
    const madePiece = withStatus({ id: 'pick-1', execution_status: 'made', content_output_id: 'e700c5cf-8206-41d2-a9d9-0115250eb581' })
    const writes: { url: string; body: unknown }[] = []
    serve(madePiece, writes)
    await renderCard(madePiece)

    fireEvent.click(await screen.findByRole('button', { name: 'Take back approval' }))
    await waitFor(() => expect(writes).toHaveLength(1))
    expect(writes[0].url).toBe(`/api/w/${WORKSPACE_ID}/today/items/pick-1/take-back`)
  })

  it('ENG-1862 — a taken-back piece says who took it back, and offers no second take-back', async () => {
    const takenBack = withStatus({
      id: 'pick-1',
      execution_status: 'held',
      held_reason: 'approval_taken_back',
      content_output_id: 'e700c5cf-8206-41d2-a9d9-0115250eb581',
      approval_taken_back_at: '2026-09-05T06:42:00.000Z',
      approval_taken_back_by: 'user-amna',
    })
    serve(takenBack)
    await renderCard(takenBack)

    expect(await screen.findByRole('button', { name: 'Looks right — post it' })).toBeInTheDocument()
    expect(screen.getByText(/^Approval taken back at /)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Take back approval' })).toBeNull()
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

    // The chip must name the gate the RUN applied. The fixture's story failed G2 (source-strength),
    // so the chip says so — and the run's own sentence sits under it saying the same thing. When
    // these two disagreed, both were on screen, contradicting each other, every morning.
    expect(await screen.findByText('The sourcing is not strong enough')).toBeInTheDocument()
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

/**
 * ENG-554 — every list that shows a story links back to where it came from.
 *
 * The data was never missing. `morning-validate.ts` calls `sourcesForCandidate` for picks,
 * rejections AND parked stories, and a backup is built by the same pick path — so all four lists
 * carried `sources` from the day the card shipped, and three of them simply never read it. Andre
 * asked for the swap and passed-over links after two days of live cards.
 */
describe('every list links back to the story', () => {
  /**
   * The card's OUTBOUND links — the source chips — and nothing else.
   *
   * ENG-560 added a "Routine settings" link to the same card, so `queryByRole('link')` no longer
   * distinguishes "no source chip was rendered" from "the card has navigation on it". An `http`
   * href is the property every one of these tests is actually about.
   */
  const outboundLinks = () =>
    screen
      .queryAllByRole('link')
      .filter((el) => (el.getAttribute('href') ?? '').startsWith('http'))

  it('a backup is clickable — it is a story that may go out instead of a pick', async () => {
    serve(view())
    await renderCard(view())

    await screen.findByText('A researched backup')
    const link = screen.getByRole('link', { name: 'Gulf News' })
    expect(link).toHaveAttribute('href', 'https://example.com/backup')
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'))
  })

  it('a passed-over story is clickable, because the client is invited to disagree with it', async () => {
    serve(view())
    await renderCard(view())

    await screen.findByText('A story only one outlet carries')
    expect(screen.getByRole('link', { name: 'Khaleej Times' })).toHaveAttribute(
      'href',
      'https://example.com/rejected',
    )
  })

  it('a parked story is clickable', async () => {
    serve(view())
    await renderCard(view())

    await screen.findByText('A story held for Thursday')
    expect(screen.getByRole('link', { name: 'Zawya' })).toHaveAttribute(
      'href',
      'https://example.com/parked',
    )
  })

  it('calls a passed-over link "Read it", not "Sources"', async () => {
    // The caveat above that list says it is a judgement the client may disagree with. Calling the
    // link a source of something we are not making would name the wrong act.
    serve(view())
    await renderCard(view())

    const passedOver = await screen.findByRole('region', { name: 'Passed over' })
    expect(within(passedOver).getByText('Read it')).toBeInTheDocument()
    expect(within(passedOver).queryByText('Sources')).toBeNull()
  })

  it('renders no chip at all for a story with no usable source, rather than an empty link', async () => {
    // A link a client cannot click looks like something already checked.
    const bare = view({
      today: {
        plan: plan(),
        items: [
          item({ id: 'backup-1', kind: 'backup', headline: 'No sources here', sources: [] }),
        ],
        events: [],
      },
      preview: null,
    })
    serve(bare)
    await renderCard(bare)

    await screen.findByText('No sources here')
    expect(screen.queryByRole('link', { name: 'Gulf News' })).toBeNull()
  })

  it('drops a SCHEMELESS url instead of opening an in-app 404', async () => {
    // Review finding: the first version's `hostOf` catch returned the raw URL, so `example.com/x`
    // rendered as its own label with an href the browser resolved against the app — a new tab onto
    // our own 404. `hostnameOf` returns '' for anything that is not valid http(s), so it is dropped.
    const schemeless = view({
      today: {
        plan: plan(),
        items: [
          item({
            id: 'backup-1',
            kind: 'backup',
            headline: 'A schemeless source',
            sources: [{ title: 'x', url: 'example.com/story', publisher: null }],
          }),
        ],
        events: [],
      },
      preview: null,
    })
    serve(schemeless)
    await renderCard(schemeless)

    await screen.findByText('A schemeless source')
    expect(screen.queryByText('example.com/story')).toBeNull()
    // Scoped to OUTBOUND links: ENG-560 put a "Routine settings" link on this card, so a bare
    // `queryByRole('link')` now finds the card's own navigation and asserts nothing about sources.
    expect(outboundLinks()).toHaveLength(0)
  })

  it('drops a WHITESPACE-only url rather than rendering an invisible clickable chip', async () => {
    // `execution-directive.ts` reads the same column and rejects `!url.trim()`, so a chip rendered
    // from whitespace would claim a source the dispatcher would refuse the piece for lacking.
    const blank = view({
      today: {
        plan: plan(),
        items: [
          item({
            id: 'backup-1',
            kind: 'backup',
            headline: 'A blank source',
            sources: [{ title: 'x', url: '   ', publisher: '  ' }],
          }),
        ],
        events: [],
      },
      preview: null,
    })
    serve(blank)
    await renderCard(blank)

    await screen.findByText('A blank source')
    expect(outboundLinks()).toHaveLength(0)
  })

  it('refuses a javascript: url', async () => {
    const nasty = view({
      today: {
        plan: plan(),
        items: [
          item({
            id: 'backup-1',
            kind: 'backup',
            headline: 'A nasty source',
            sources: [{ title: 'x', url: 'javascript:alert(1)', publisher: 'Looks Real' }],
          }),
        ],
        events: [],
      },
      preview: null,
    })
    serve(nasty)
    await renderCard(nasty)

    await screen.findByText('A nasty source')
    expect(screen.queryByText('Looks Real')).toBeNull()
  })

  it('calls a BACKUP link "Read it" too — the same row says the same thing in both places', async () => {
    // Review finding: the card's backup list took the default "Sources" while the swap sheet passed
    // "Read it", so one story was described two ways on two surfaces.
    serve(view())
    await renderCard(view())

    const backups = await screen.findByRole('region', { name: 'Backups' })
    expect(within(backups).getByText('Read it')).toBeInTheDocument()
    expect(within(backups).queryByText('Sources')).toBeNull()
  })

  it('skips a malformed source entry instead of rendering a dead link', async () => {
    const malformed = view({
      today: {
        plan: plan(),
        items: [
          item({
            id: 'backup-1',
            kind: 'backup',
            headline: 'One good, one broken',
            sources: [
              { title: 'no url at all', publisher: 'Ghost Outlet' },
              { title: 'fine', url: 'https://example.com/ok', publisher: 'Real Outlet' },
            ],
          }),
        ],
        events: [],
      },
      preview: null,
    })
    serve(malformed)
    await renderCard(malformed)

    await screen.findByText('One good, one broken')
    expect(screen.getByRole('link', { name: 'Real Outlet' })).toBeInTheDocument()
    expect(screen.queryByText('Ghost Outlet')).toBeNull()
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

  it('⚠ a BUSY watch list is not a quiet day, and must not be called one', async () => {
    /**
     * ENG-606. Found on production 2026-09-10: THR's card said "Nothing worth posting today" while
     * `context.passed_over` held EIGHT stories from the client's own watched accounts, three of
     * them Deadline exclusives. Nothing was citable, so nothing was makeable — but the client had
     * personally watched their accounts break those stories that morning, which makes "nothing
     * worth posting" a claim about the world they can disprove from their own phone.
     *
     * Two different days wear this state and they had one sentence between them.
     */
    const busy = view({
      today: {
        plan: plan({
          status: 'empty',
          thin_day: true,
          thin_day_reason: 'nothing cleared the source test.',
          context: { unverified_social_count: 3 } as Json,
        }),
        items: [],
        events: [],
      },
      preview: null,
    })
    serve(busy)
    await renderCard(busy)

    expect(await screen.findByText('Nothing I can make today')).toBeInTheDocument()
    expect(screen.queryByText('Nothing worth posting today')).toBeNull()
    // Both facts, and the reason survives alongside the new one.
    expect(screen.getByText(/nothing cleared the source test\./)).toBeInTheDocument()
    expect(screen.getByText(/3 stories nobody has reported yet/)).toBeInTheDocument()
    // And the line under the date agrees with the screen below it. These are two renderers of one
    // fact and they have disagreed before — the header used to say "nothing worth posting" over a
    // screen explaining why something could not be made.
    expect(
      screen.getByText(/3 stories on your watch list nobody has reported/),
    ).toBeInTheDocument()
  })

  it('one unreported story is singular — a client counts them', async () => {
    const one = view({
      today: {
        plan: plan({
          status: 'empty',
          thin_day: true,
          thin_day_reason: 'nothing cleared the source test.',
          context: { unverified_social_count: 1 } as Json,
        }),
        items: [],
        events: [],
      },
      preview: null,
    })
    serve(one)
    await renderCard(one)

    expect(await screen.findByText(/1 story nobody has reported yet/)).toBeInTheDocument()
  })

  it('a genuinely quiet day keeps the original sentence — zero is a real answer', async () => {
    // The other half of the distinction. A day where nothing is citable AND the watch list found
    // nothing is a real day off, and rewording it would trade one wrong sentence for another.
    const quiet = view({
      today: {
        plan: plan({
          status: 'empty',
          thin_day: true,
          thin_day_reason: 'nothing cleared the source test.',
          context: { unverified_social_count: 0 } as Json,
        }),
        items: [],
        events: [],
      },
      preview: null,
    })
    serve(quiet)
    await renderCard(quiet)

    expect(await screen.findByText('Nothing worth posting today')).toBeInTheDocument()
    expect(screen.queryByText(/nobody has reported yet/)).toBeNull()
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

    await findInPicks('UAE banks told to publish fee tables in full')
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

  it('⚠ SHOWS THE WATCHED-ACCOUNT NOTE — a topic count is not an answer about the accounts', async () => {
    /**
     * Found on production 2026-09-10, on this exact panel.
     *
     * ENG-599 built the watched step's reporting and recorded it in `daily_plans.context`; this
     * reader spent `note` only on the failure branches, so a morning where @forbes could not be
     * read at all displayed as "Watched accounts: 22 topics." and nothing else. That is the
     * conflation the unit was built to end — an account with 55,960 posts returning nothing has to
     * read differently from an account that was quiet.
     */
    await openReceipt(
      withReceipt({
        ...CONTEXT,
        scan_summaries: [
          {
            platform: 'instagram_watch',
            platform_label: 'Watched accounts',
            status: 'found',
            topics_found: 22,
            note: 'read 4 of 5 watched account(s); 1 could not be read (@forbes); 2 post(s) below the trending bar',
          },
        ],
      }),
    )

    expect(await screen.findByText(/22 topics/)).toBeInTheDocument()
    expect(screen.getByText(/could not be read \(@forbes\)/)).toBeInTheDocument()
    expect(screen.getByText(/below the trending bar/)).toBeInTheDocument()
  })

  it('shows the note even when the watched step found NOTHING — that is when it matters most', async () => {
    // `topics_found: 0` is the silence the note exists to explain. Rendering "read, nothing
    // trending" alone here tells a client their accounts were quiet when none of them were read.
    await openReceipt(
      withReceipt({
        ...CONTEXT,
        scan_summaries: [
          {
            platform: 'instagram_watch',
            platform_label: 'Watched accounts',
            status: 'found',
            topics_found: 0,
            note: 'read 0 of 3 watched account(s); 3 could not be read (@a, @b, @c)',
          },
        ],
      }),
    )

    expect(await screen.findByText(/read, nothing trending/)).toBeInTheDocument()
    expect(screen.getByText(/3 could not be read/)).toBeInTheDocument()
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

/**
 * ENG-559 — a run of thin days is a different fact from a thin day.
 *
 * Shahroz Personal Branding has beat `consulting` and is fed UAE general news; it returned "nothing
 * worth posting" two days running, and each statement was TRUE. The morning run explains why in the
 * model's own words and the card shows that sentence — but no single run can see that the same
 * thing happened yesterday, so without this the client is told "a quiet day" every day forever.
 */
describe('a run of thin days', () => {
  // Dates must be CONSECUTIVE and must start at the card's own `planDate`, because the count walks
  // days now rather than rows. `view()`'s planDate is 2026-09-05.
  const thinHistory = (count: number) =>
    Array.from({ length: 7 }, (_, i) => {
      const date = new Date('2026-09-05T00:00:00.000Z')
      date.setUTCDate(date.getUTCDate() - i)
      return {
        planDate: date.toISOString().slice(0, 10),
        status: (i < count ? 'empty' : 'completed') as 'empty' | 'completed',
        confirmationKind: null,
        confirmedByName: null,
        pieces: i < count ? 0 : 3,
        thinDay: i < count,
        thinReason: i < count ? ('nothing_worth_posting' as const) : null,
      }
    })

  const thinDayView = (runLength: number, thinReason = 'nothing_worth_posting') =>
    view({
      today: {
        plan: plan({
          status: 'empty',
          thin_day: true,
          thin_day_reason: 'Nothing matched the beat.',
          context: { thin_reason: thinReason },
        } as never),
        items: [],
        events: [],
      },
      preview: null,
      history: thinHistory(runLength),
    })

  it('⚠ translates a stored reason that still carries our labels — rows written before ENG-608', async () => {
    const leaked = view({
      today: {
        plan: plan({
          status: 'empty',
          thin_day: true,
          thin_day_reason: 'Nothing clears the weekend bar — P5+P6 falls short across the board.',
          context: { thin_reason: 'model_declined' },
        } as never),
        items: [],
        events: [],
      },
      preview: null,
      history: thinHistory(1),
    })
    serve(leaked)
    await renderCard(leaked)

    await screen.findByText('Nothing worth posting today')
    expect(screen.getByText(/season plus saveability falls short across the board/)).toBeInTheDocument()
    expect(screen.queryByText(/P5\+P6/)).toBeNull()
  })

  it('says nothing extra on the FIRST thin day — a quiet day is a real result', async () => {
    const one = thinDayView(1)
    serve(one)
    await renderCard(one)

    await screen.findByText('Nothing worth posting today')
    expect(screen.queryByText(/days running with nothing to post/)).toBeNull()
  })

  it('still says nothing on the second — two is a coincidence', async () => {
    const two = thinDayView(2)
    serve(two)
    await renderCard(two)

    await screen.findByText('Nothing worth posting today')
    expect(screen.queryByText(/days running with nothing to post/)).toBeNull()
  })

  it('names the pattern on the third, and points at the feeds', async () => {
    const three = thinDayView(3)
    serve(three)
    await renderCard(three)

    expect(await screen.findByText('3 days running with nothing to post.')).toBeInTheDocument()
    expect(
      screen.getByText(/publications this newsroom reads do not cover what it writes about/),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Check which publications you read' }),
    ).toHaveAttribute('href', `/w/${WORKSPACE_ID}/today/setup`)
  })

  it('keeps the run’s OWN reason as the body — the warning adds to it, never replaces it', async () => {
    const three = thinDayView(3)
    serve(three)
    await renderCard(three)

    expect(await screen.findByText('Nothing matched the beat.')).toBeInTheDocument()
  })

  it('stays silent when the workspace has NO FEEDS — that is a setup step, not a coverage problem', async () => {
    // Review finding: the warning read `thin_day` alone, so a workspace with nothing switched on
    // was told its publications do not cover its beat.
    const noFeeds = thinDayView(5, 'no_feeds')
    serve(noFeeds)
    await renderCard(noFeeds)

    await screen.findByText('Nothing worth posting today')
    expect(screen.queryByText(/days running with nothing to post/)).toBeNull()
  })

  it('stays silent after a feed OUTAGE that has recovered', async () => {
    // Three days of `feeds_unreadable` is not evidence about coverage, and `feedsUnreadable` reads
    // CURRENT status — so a recovered outage suppressed nothing and sent the client to change
    // publications that had simply been down.
    const outage = thinDayView(5, 'feeds_unreadable')
    serve(outage)
    await renderCard(outage)

    await screen.findByText('Nothing worth posting today')
    expect(screen.queryByText(/days running with nothing to post/)).toBeNull()
  })

  it('stays silent when the feeds are simply unreadable — that has its own screen', async () => {
    const broken = view({
      today: null,
      preview: null,
      feedHealth: { enabled: 2, failing: 2, unreadable: true, firstError: 'ETIMEDOUT' },
      history: thinHistory(5),
    })
    serve(broken)
    await renderCard(broken)

    await screen.findByText('Your news feeds could not be read')
    expect(screen.queryByText(/days running with nothing to post/)).toBeNull()
  })

  it('⚠ a first card whose feeds have not been READ yet says so, and sends the client nowhere (ENG-611)', async () => {
    /**
     * ENG-603 makes the first card the moment setup is saved; every feed the client just added
     * sits at `last_fetch_status: null` until the next ingest tick. That is a wait — not "nothing
     * worth posting" (a claim about the world), not "could not be read" (our problem), and not a
     * reason to change publications.
     */
    const waiting = view({
      today: {
        plan: plan({
          status: 'empty',
          thin_day: true,
          thin_day_reason:
            'Your 3 news sources were added too recently to have been read yet. The next read is within 30 minutes; tomorrow\'s card will have stories in it.',
          context: { thin_reason: 'feeds_not_yet_read' },
        } as never),
        items: [],
        events: [],
      },
      preview: null,
      history: [
        { ...thinHistory(1)[0], thinReason: 'feeds_not_yet_read' as const },
        ...thinHistory(5).slice(1),
      ],
    })
    serve(waiting)
    await renderCard(waiting)

    await screen.findByText('Your news sources haven’t been read yet')
    expect(screen.getByText(/added too recently to have been read yet/)).toBeInTheDocument()
    expect(screen.queryByText('Nothing worth posting today')).toBeNull()
    // The header and the history strip are two MORE renderers of the same day. On production the
    // first version of this screen sat under a header reading "Nothing worth posting today." and
    // above a strip row reading "Nothing worth posting" — two statements a client has to compare.
    expect(screen.getByText('Waiting for the first read of your news sources.')).toBeInTheDocument()
    expect(screen.queryByText('Nothing worth posting today.')).toBeNull()
    expect(screen.getByText('Sources not read yet')).toBeInTheDocument()
    expect(screen.queryByText('Your news feeds could not be read')).toBeNull()
    // Five thin days in the history and still no "check which publications you read".
    expect(screen.queryByText(/days running with nothing to post/)).toBeNull()
    expect(screen.queryByRole('link', { name: /Check which publications you read/ })).toBeNull()
  })
})

/**
 * ENG-560 — the settings had no door.
 *
 * `todaySetupHref` shipped with two callers, both inside empty states: "no routine yet" and "every
 * feed is broken". A client whose newsroom was WORKING could not reach its own settings, and every
 * "I can't change the feeds / the times / the off-limits topics" report was this one omission.
 *
 * `today-date-param-has-a-reader.test.ts` was green throughout, because it only asserts the helper
 * is referenced SOMEWHERE in the card — the two empty-state links satisfy that. So the assertion
 * that matters is this one: the link is reachable from the state a client is actually in.
 */
describe('the routine settings door', () => {
  it('is on the ordinary working card, not only in an empty state', async () => {
    serve(view())
    await renderCard(view())

    await findInPicks('UAE banks told to publish fee tables in full')
    expect(screen.getByRole('link', { name: 'Routine settings' })).toHaveAttribute(
      'href',
      `/w/${WORKSPACE_ID}/today/setup`,
    )
  })

  it('is there on a thin day, which is exactly when the feeds need changing', async () => {
    const thin = view({
      today: { plan: plan({ status: 'empty', thin_day: true, thin_day_reason: 'quiet.' }), items: [], events: [] },
      preview: null,
    })
    serve(thin)
    await renderCard(thin)

    await screen.findByText('Nothing worth posting today')
    expect(screen.getByRole('link', { name: 'Routine settings' })).toBeInTheDocument()
  })

  it('is there on a paused routine, so a client can adjust before restarting', async () => {
    const paused = view({ routine: routine({ status: 'paused', pause_reason: 'Away' }) })
    serve(paused)
    await renderCard(paused)

    expect(screen.getByRole('link', { name: 'Routine settings' })).toBeInTheDocument()
  })

  it('is absent when there is no routine — "Set up my newsroom" is that state’s one action', async () => {
    const none = view({ routine: null, today: null, preview: null, planDate: null })
    serve(none)
    await renderCard(none)

    await screen.findByText('No newsroom set up yet')
    expect(screen.queryByRole('link', { name: 'Routine settings' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Set up my newsroom' })).toBeInTheDocument()
  })
})

describe('a paused routine', () => {
  it('says nothing will publish, and offers to start it again instead of decisions', async () => {
    const paused = view({
      routine: routine({ status: 'paused', pause_reason: 'Away until Monday' }),
    })
    serve(paused)
    await renderCard(paused)

    expect(await screen.findByText(/Paused. Nothing will publish\./)).toBeInTheDocument()
    expect(screen.getByText(/Reason given: Away until Monday/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Start it again/ })).toBeInTheDocument()
    // A control that does nothing is worse than one that is not there.
    expect(screen.queryByRole('button', { name: /Confirm today’s plan/ })).toBeNull()
  })

  it('offers the pause switch while the routine is running', async () => {
    const writes: { url: string; body: unknown }[] = []
    serve(view(), writes)
    await renderCard(view())

    fireEvent.click(await screen.findByRole('button', { name: /I’m away, pause the routine/ }))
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

    fireEvent.click(await screen.findByRole('button', { name: /I’m away, pause the routine/ }))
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
    await findInPicks('UAE banks told to publish fee tables in full')
    expect(screen.queryByText(/No Instagram account is connected/)).toBeNull()
  })
})

describe('the footage line on a clip reel', () => {
  it('tells the client what to do and by when', async () => {
    serve(view())
    await renderCard(view())

    expect(
      await screen.findByText(/Paste a link or upload one before 11:00, or it becomes a carousel/),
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
        { planDate: '2026-09-04', status: 'completed', confirmationKind: 'human', confirmedByName: 'Amna', pieces: 3, thinDay: false, thinReason: null },
        { planDate: '2026-09-03', status: 'completed', confirmationKind: 'silence', confirmedByName: null, pieces: 2, thinDay: false, thinReason: null },
        { planDate: '2026-09-02', status: 'empty', confirmationKind: null, confirmedByName: null, pieces: 0, thinDay: true, thinReason: 'nothing_worth_posting' },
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

describe('the head start (ENG-606 step 4)', () => {
  /**
   * The sentence the watch list exists for. A story nobody had reported on Wednesday comes back as
   * an ordinary makeable piece on Friday, and the card says who had it first.
   */
  const credited = (headStart: { accounts: string[]; firstBy: string; hours: number; publisher: string }) =>
    view({
      today: {
        plan: plan(),
        items: [
          item({
            id: 'pick-1',
            headline: 'Jenny Slate joins Dylan O’Brien in Hulu comedy pilot',
            reason: 'A casting story your readers follow.',
            // A real source: this is the point of step 4 — the story is MAKEABLE now.
            sources: [{ url: 'https://gulfnews.com/entertainment/lex', title: 'Gulf News' }],
            material: { head_start: headStart },
          }),
        ],
        events: [],
      },
    })

  it('credits the accounts that had it first', async () => {
    const v = credited({ accounts: ['@deadline', '@variety'], firstBy: '@deadline', hours: 48, publisher: 'Gulf News' })
    serve(v)
    await renderCard(v)

    expect(
      await screen.findByText('2 of your accounts had this 2 days before Gulf News.'),
    ).toBeInTheDocument()
    // Still an ordinary pick: it has a source and it can be made.
    expect(screen.getAllByRole('button', { name: /^keep$/i })[0]).not.toBeDisabled()
  })

  it('⚠ says nothing when the measured head start is zero', async () => {
    /**
     * `headStartHours` returns null when the ARTICLE came first, and the run records no credit at
     * all — so a zero here means a corrupt row. "0 hours before Gulf News" would tell a client they
     * broke a story they in fact followed.
     */
    const v = credited({ accounts: ['@deadline'], firstBy: '@deadline', hours: 0, publisher: 'Gulf News' })
    serve(v)
    await renderCard(v)

    await findInPicks('Jenny Slate joins Dylan O’Brien in Hulu comedy pilot')
    expect(screen.queryByText(/before Gulf News/)).not.toBeInTheDocument()
  })

  it('leaves an ordinary pick uncredited', async () => {
    serve(view())
    await renderCard(view())
    await findInPicks('UAE banks told to publish fee tables in full')
    expect(screen.queryByText(/had this .* before /)).not.toBeInTheDocument()
  })
})

describe('a pick with nothing to cite (ENG-606)', () => {
  /**
   * ⚠ This block replaced U7b's, which asserted a capability that never once rendered.
   *
   * U7b showed a picked social candidate as "Nobody has reported this yet — your watched accounts
   * have it". No social candidate could ever be picked: gate G2 refused all of them in three
   * production runs, and the client got a blank day over three Deadline exclusives instead. Those
   * stories now have their own section (`TodayUnreportedStories`) and never enter this pipeline.
   *
   * What survives, and what these tests now hold, is the ordinary sourceless case — which is real,
   * has always been real, and is what `execution-dispatch.ts` refuses hours later if a client keeps
   * it. The refusal was always right; saying so upfront is the product.
   */
  const unmakeableView = () =>
    view({
      today: {
        plan: plan(),
        items: [
          item({
            id: 'pick-1',
            headline: 'A story with nothing to cite',
            reason: 'It matters, but the link is missing.',
            sources: [],
          }),
        ],
        events: [],
      },
    })

  it('says there is no source, and claims nothing about where it came from', async () => {
    /**
     * The bug that shaped U7b and still matters. Its first version keyed the wording off "no
     * sources", so a legitimately flagged pick with a missing link would have been described to a
     * client as coming from accounts they watch. A claim about a story's ORIGIN cannot be carried
     * by a count of its sources.
     */
    serve(unmakeableView())
    await renderCard(unmakeableView())

    const note = await screen.findByText(/no source to cite/i)
    expect(note).toBeInTheDocument()
    expect(screen.queryByText(/watched accounts have it/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Nobody has reported this yet/i)).not.toBeInTheDocument()
    // It says what we cannot do, without claiming the story is untrue.
    expect(note.textContent).not.toMatch(/false|untrue|wrong/i)
  })

  it('switches KEEP off, because keep is what sends it to a failure', async () => {
    serve(unmakeableView())
    await renderCard(unmakeableView())
    await screen.findByText(/no source to cite/i)
    expect(screen.getByRole('button', { name: /^keep$/i })).toBeDisabled()
  })

  it('leaves swap and drop available — both are still useful here', async () => {
    serve(unmakeableView())
    await renderCard(unmakeableView())
    await screen.findByText(/no source to cite/i)
    expect(screen.getByRole('button', { name: /^swap$/i })).not.toBeDisabled()
    expect(screen.getByRole('button', { name: /^drop$/i })).not.toBeDisabled()
  })

  it('⚠ STILL shows the editorial flag on a pick that is both risky and unmakeable', async () => {
    /**
     * U7b suppressed the risk chip whenever its own box appeared, and gated that suppression on the
     * social origin precisely so this case survived. With the social branch gone the suppression
     * goes too — a story can be both genuinely risky AND have nothing to cite, and hiding its
     * editorial warning because of a missing link is how a flagged piece stops looking flagged.
     */
    const risky = view({
      today: {
        plan: plan(),
        items: [
          item({
            id: 'pick-1',
            headline: 'A risky story with nothing to cite',
            reason: 'It matters, but the link is missing.',
            sources: [],
            risk_flag: true,
            risk_note: 'names a private individual.',
          }),
        ],
        events: [],
      },
    })
    serve(risky)
    await renderCard(risky)

    expect(await screen.findByText(/no source to cite/i)).toBeInTheDocument()
    expect(screen.getByText(/^Flagged:/)).toBeInTheDocument()
    expect(screen.getByText(/names a private individual/)).toBeInTheDocument()
  })

  it('leaves an ordinary sourced pick completely alone', async () => {
    /**
     * ⚠ Asserted per-pick, not per-document. The default fixture ALREADY contains `pick-2`, a
     * legitimately flagged sourceless pick — the very fixture that caught U7b about to tell a
     * client their watched accounts had it. So "no source to cite" appears on this screen exactly
     * once, on the pick that earns it, and a document-wide `queryByText` proves nothing.
     */
    serve(view())
    await renderCard(view())
    await findInPicks('UAE banks told to publish fee tables in full')

    // Once — pick-2's — never the sourced pick's.
    expect(screen.getAllByText(/no source to cite/i)).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: /^keep$/i })[0]).not.toBeDisabled()
    // And nothing anywhere claims the watch list, which is now structurally impossible here.
    expect(screen.queryByText(/watched accounts have it/i)).not.toBeInTheDocument()
  })
})

// ENG-1498 — Asad (20 Oct): "I want to know exactly which is on." Said on the card, every day.
describe('the auto-post line', () => {
  it('says auto-post is on, with the deadline, when silence posts', async () => {
    serve(view())
    await renderCard(view())
    const line = await screen.findByTestId('auto-post-line')
    expect(line.textContent).toMatch(/Auto-post is on\. If nobody approves by 11:00, today’s plan posts by itself\./)
  })

  it('says auto-post is off on a "don\'t post it" routine', async () => {
    const holding = view({
      routine: routine({ deadline_silence_action: 'hold' }),
      preview: { willPublish: 0, willHold: 2, heldItemIds: ['pick-1', 'pick-2'] },
    })
    serve(holding)
    await renderCard(holding)
    const line = await screen.findByTestId('auto-post-line')
    expect(line.textContent).toMatch(/Auto-post is off\. Nothing posts until someone approves it\./)
  })

  it('is not shown while the routine is paused', async () => {
    const paused = view({ routine: routine({ status: 'paused' }) })
    serve(paused)
    await renderCard(paused)
    await screen.findByText(/This routine is paused/)
    expect(screen.queryByTestId('auto-post-line')).toBeNull()
  })
})

describe('ENG-1504 (Amna, 20 Oct, D6) — a swapped pick shows the story that replaced it, with its own sources', () => {
  it('the swapped-in story\'s link is its "Sources"; the swapped-out story\'s link is only to read', async () => {
    const base = view()
    const items = base.today!.items.map((row) => row.id === 'pick-1'
      ? { ...row, decision: 'swap' as const, swapped_with_item_id: 'backup-1' }
      : row)
    const swapped = { ...base, today: { ...base.today!, items } } as TodayView
    serve(swapped)
    await renderCard(swapped)
    const box = await screen.findByTestId('swapped-for')
    expect(within(box).getByText('A researched backup')).toBeInTheDocument()
    expect(within(box).getByText('Sources')).toBeInTheDocument()
    expect(within(box).getByRole('link', { name: /Gulf News|The backup story/ }).getAttribute('href')).toBe('https://example.com/backup')
    const original = screen.getAllByRole('link').find((link) => link.getAttribute('href') === 'https://example.com/a')!
    expect(original.closest('p')?.textContent).toMatch(/^Read it/)
  })
})
