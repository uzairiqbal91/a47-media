/**
 * ENG-439 U7 (R13, R14, R19) — the pinned decision bar.
 *
 * The defect it removes: `AttentionPanel` returns `null` for a piece with no attention lines, and is
 * called from ONE of `DetailBody`'s four format branches. So on a phone, a carousel, a graphic or a
 * video awaiting review offered no way to decide at all, and neither did an unflagged article. The
 * bar renders from the panel's SHELL instead, which is why the four-format block at the bottom of
 * this file is the assertion that actually matters — it is the one a future edit can break silently.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, act, configure } from '@testing-library/react'
import { PhoneDecisionBar } from '../PhoneDecisionBar'

// ENG-1876: under a loaded CI worker the panel's first render after the mocked fetch can take more
// than testing-library's default 1s, so a `waitFor` that would pass simply timed out. This only
// lengthens how long a waiting assertion may poll; a real failure still fails, just later.
configure({ asyncUtilTimeout: 5000 })
import { ContentDetailPanel } from '../ContentDetailPanel'
import { setPhone } from './fixtures/viewport'

vi.mock('next/navigation', () => ({
  usePathname: () => '/w/ws-1',
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))


function renderBar(over: Partial<{ reviewStatus: string; regulated: boolean }> = {}, extra = {}) {
  return render(
    <PhoneDecisionBar
      detail={{ id: 'co-1', reviewStatus: 'pending_review', ...over }}
      workspaceId="ws-1"
      onApproved={() => {}}
      onRequestReject={() => {}}
      {...extra}
    />,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  setPhone(true)
  document.documentElement.style.removeProperty('--toaster-offset-bottom')
})
afterEach(() => {
  setPhone(false)
  vi.unstubAllGlobals()
  // The clipboard tests define their own; drop it so no later test inherits a rejecting stub.
  Reflect.deleteProperty(navigator, 'clipboard')
})

describe('when the bar appears at all (R13)', () => {
  it('offers both decisions for a piece awaiting review', () => {
    renderBar()
    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reject' })).toBeInTheDocument()
  })

  it('offers Approve but not Reject for a draft', () => {
    // Narrower on purpose: a draft can be approved as OK, but there is nothing to reject until it
    // has actually been submitted for review.
    renderBar({ reviewStatus: 'draft' })
    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull()
  })

  it.each(['approved', 'rejected', 'published'])('renders nothing for a %s piece', (reviewStatus) => {
    const { container } = renderBar({ reviewStatus })
    expect(container).toBeEmptyDOMElement()
  })

  it('renders nothing on desktop, where the card and AttentionPanel already offer the decision', () => {
    setPhone(false)
    const { container } = renderBar()
    expect(container).toBeEmptyDOMElement()
  })
})

describe('a regulated workspace (R14)', () => {
  it('states why, and points at the route that actually decides', () => {
    renderBar({ regulated: true })
    expect(screen.getByText(/through the compliance gate/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /compliance approvals/i })).toHaveAttribute(
      'href',
      '/dashboard/clients/ws-1/approvals',
    )
  })

  it('offers no Approve or Reject, which the server would 403 anyway', () => {
    renderBar({ regulated: true })
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull()
  })
})

describe('a refusal renders in place, not only as a toast (R19)', () => {
  it.each([
    [403, 'Approve through the compliance gate'],
    [422, 'Carousel QA has not run yet'],
  ])('shows the server’s reason for a %i', async (status, message) => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify({ error: message }), { status }),
    ))
    renderBar()

    screen.getByRole('button', { name: 'Approve' }).click()

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(message))
    // Still on screen and still pressable — a toast would have covered the very control the
    // operator is about to try again, then vanished.
    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument()
  })

  it('says something useful when the request never lands', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    renderBar()
    screen.getByRole('button', { name: 'Approve' }).click()
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/connection/i))
  })

  it('clears a refusal when a different piece opens', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'nope' }), { status: 403 })))
    const { rerender } = renderBar()
    screen.getByRole('button', { name: 'Approve' }).click()
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())

    rerender(
      <PhoneDecisionBar
        detail={{ id: 'co-2', reviewStatus: 'pending_review' }}
        workspaceId="ws-1"
        onApproved={() => {}}
        onRequestReject={() => {}}
      />,
    )
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('a blocked Approve says why, audibly (R16 plumbing)', () => {
  it('disables the control and ties the reason to it', () => {
    renderBar({}, { approveBlockedReason: 'Press play to enable Approve' })
    const approve = screen.getByRole('button', { name: 'Approve' })
    expect(approve).toBeDisabled()
    // Not merely placed nearby: a screen reader landing on a disabled button would otherwise hear
    // "Approve, dimmed" and nothing about how to un-dim it.
    expect(approve).toHaveAccessibleDescription('Press play to enable Approve')
  })

  it('leaves Reject alone — you may always reject something you have not watched', () => {
    renderBar({}, { approveBlockedReason: 'Press play to enable Approve' })
    expect(screen.getByRole('button', { name: 'Reject' })).toBeEnabled()
  })
})

describe('the bottom stack (KTD6)', () => {
  it('sits on its own rung, clear of the app’s tab bar', () => {
    // Rendered DOM, not a source read: the source assertions in the chrome suite were satisfied by
    // this component's own docblock, which names the rung it was failing to apply.
    const { container } = renderBar()
    const cls = container.firstElementChild?.className ?? ''
    expect(cls, 'without the rung it lands under the tab bar').toContain('above-mobile-nav-flush')
    expect(cls, 'a rung has to be out of flow to sit on it').toContain('fixed')
    // NOT `safe-bottom-inset`. The rung already lifts the bar by `+ var(--safe-bottom)`, so the
    // home indicator is under the TAB BAR, not under this. Adding the inset counted it twice.
    expect(cls, 'the safe area is counted twice').not.toContain('safe-bottom-inset')
  })

  /**
   * A ResizeObserver that actually fires.
   *
   * `vitest.setup.ts` stubs the global with a no-op — `observe() {}` — which means the entire
   * re-measurement arm is unreachable by default. A first version of the test below ran against
   * that stub and stayed green with the observer deleted, with it pointed at a detached node, and
   * with `getBoundingClientRect()` replaced by the literal the assertion expected. It proved only
   * that the effect ran once.
   */
  function installObserverSpy() {
    const watches: Array<{ cb: ResizeObserverCallback; targets: Element[] }> = []
    class FiringResizeObserver {
      private watch: { cb: ResizeObserverCallback; targets: Element[] }
      constructor(cb: ResizeObserverCallback) {
        this.watch = { cb, targets: [] }
        watches.push(this.watch)
      }
      observe(target: Element) { this.watch.targets.push(target) }
      unobserve() {}
      disconnect() { this.watch.targets = [] }
    }
    vi.stubGlobal('ResizeObserver', FiringResizeObserver)
    return {
      // Only for a target still IN the document. Firing every callback regardless of what it
      // observes let `observer.observe(document.createElement('div'))` pass — the observer existed,
      // it just was not watching the bar.
      fire: () => act(() => {
        for (const w of watches) {
          if (w.targets.some((t) => document.body.contains(t))) w.cb([], {} as ResizeObserver)
        }
      }),
      count: () => watches.filter((w) => w.targets.some((t) => document.body.contains(t))).length,
    }
  }

  function mockHeight(get: () => number) {
    return vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      () => ({ height: get(), width: 390, top: 0, left: 0, bottom: 0, right: 0, x: 0, y: 0, toJSON: () => ({}) }),
    )
  }

  const barHeight = () => document.documentElement.style.getPropertyValue('--phone-decision-bar-h')

  it('publishes its MEASURED height — and re-publishes it when the bar GROWS', () => {
    // The static 4.5rem fits only the plain two-button row. A refusal alert, the approve-blocked
    // line and the regulated branch are all taller, and a stylesheet cannot measure them — so the
    // last lines of a piece sat behind the bar in exactly those states. A refusal in particular
    // grows the bar AFTER layout, which is the case only an observer can catch.
    const observer = installObserverSpy()
    let height = 72
    const rect = mockHeight(() => height)
    try {
      const { unmount } = renderBar({}, { approveBlockedReason: 'Press play to enable Approve' })
      // Two DIFFERENT heights, so a hardcoded literal cannot satisfy the assertion.
      expect(barHeight()).toBe('72px')
      expect(observer.count(), 'nothing is observing the bar').toBeGreaterThan(0)

      height = 118
      observer.fire()
      expect(barHeight(), 'the bar grew and the clearance did not follow').toBe('118px')

      unmount()
      // Handed back, or every later surface inherits one piece's bar height.
      expect(barHeight()).toBe('')
    } finally {
      rect.mockRestore()
      vi.unstubAllGlobals()
    }
  })

  it('publishes nothing for a piece that is not awaiting a decision', () => {
    const observer = installObserverSpy()
    const rect = mockHeight(() => 118)
    try {
      renderBar({ reviewStatus: 'approved' })
      expect(barHeight()).toBe('')
      expect(observer.count(), 'an unmounted bar is still being observed').toBe(0)
    } finally {
      rect.mockRestore()
      vi.unstubAllGlobals()
    }
  })

  it('raises the toaster while mounted and gives the offset back on unmount', () => {
    // `--toaster-offset-bottom` is a `:root` variable consumed by a portalled toaster, so no
    // stylesheet rule scoped to this component can move it — the bar has to, at runtime.
    const { unmount } = renderBar()
    // Derived from `--phone-decision-bar-h`, not a second copy of the bar's height — the first
    // version hardcoded 4rem here and would have drifted the moment the bar's padding changed.
    const raised = document.documentElement.style.getPropertyValue('--toaster-offset-bottom')
    expect(raised).toContain('--phone-decision-bar-h')
    expect(raised, 'the bar height must not be restated as a literal').not.toMatch(/\b4rem\b/)
    unmount()
    expect(document.documentElement.style.getPropertyValue('--toaster-offset-bottom')).toBe('')
  })
})

describe('every control clears the 44px floor', () => {
  it('holds for both decisions and for the compliance link', () => {
    const { container } = renderBar()
    for (const el of Array.from(container.querySelectorAll<HTMLElement>('button, a'))) {
      expect(el.className, el.textContent ?? '').toContain('min-h-[44px]')
    }
    const regulated = renderBar({ regulated: true })
    expect(regulated.container.querySelector('a')?.className).toContain('min-h-[44px]')
  })
})

// ─── The wiring assertion: the shell renders it, so no format can be missed ─────────────────────

function detail(formatCategory: string) {
  return {
    id: 'co-1', title: 'A piece', summary: '', formatName: 'F', formatCategory,
    reviewStatus: 'pending_review', rejectionReason: null, content: {},
    carouselCopy: null, carouselQa: null, generatedImageUrls: [], renderVariants: [],
    audioFile: null, videoUrl: null, videoStatus: null,
    // `createdAt` after the guideline gate's ship boundary, with no verdict, is what makes
    // `guidelineCheckNeverRan` true — and therefore what makes AttentionPanel render at all. Without
    // it the duplicate-Approve test below would be comparing 1 to 1 and proving nothing.
    createdAt: '2026-08-29T00:00:00Z', guidelineVerdict: null,
  }
}

/**
 * `DetailBody` branches on DATA PRESENCE, never on `formatCategory` — carousel on slides or
 * generatedImageUrls, video on videoUrl, else text, in that order.
 *
 * The first version of this table set only `formatCategory` and therefore rendered the TEXT branch
 * four times: the one assertion KTD5 rests on proved nothing, and the mutation that removes the bar
 * from the shell still "failed four tests" because it broke that single branch four times over.
 * Each row now carries the data its branch actually keys on, and the test asserts a DOM element
 * unique to that branch — so a fixture that silently falls through to text fails loudly.
 *
 * An earlier version of this table also carried a `marker` regex per row, described here as the
 * mechanism. Nothing ever read it: the discriminators are the DOM selectors in the test's if/else,
 * which are stronger anyway (`[data-testid="slide-viewer"]` occurs exactly once in the panel). Documenting
 * a guard that does not run is how a table like this gets trusted for something it does not do.
 */
const FORMAT_BRANCHES = [
  { name: 'text', data: { content: { body: 'One paragraph.' } } },
  { name: 'carousel', data: { generatedImageUrls: ['https://example.com/s1.png'] } },
  { name: 'video', data: { videoUrl: 'https://example.com/v.mp4' } },
] as const

describe('the shell renders the bar for EVERY format (KTD5)', () => {
  it.each(FORMAT_BRANCHES.map((b) => b.name))(
    'a %s piece awaiting review can be decided on a phone',
    async (name) => {
      const branch = FORMAT_BRANCHES.find((b) => b.name === name)!
      vi.stubGlobal('fetch', vi.fn(async () =>
        new Response(JSON.stringify({ ...detail(name), ...branch.data }), { status: 200 }),
      ))
      const { container } = render(
        <ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />,
      )
      await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument())

      // The guard: prove we are in THIS branch, not the text branch wearing its name.
      if (name === 'video') {
        expect(container.querySelector('video'), 'video branch did not render').toBeTruthy()
      } else if (name === 'carousel') {
        expect(container.querySelector('[data-testid="slide-viewer"]'), 'carousel branch did not render').toBeTruthy()
      } else if (name === 'graphic') {
        expect(container.querySelector('img[src="https://example.com/g.png"]'), 'graphic branch did not render').toBeTruthy()
      } else {
        expect(container.textContent, 'text branch did not render').toContain('One paragraph.')
      }
    },
  )

  it('suppresses AttentionPanel’s own Approve so a phone shows only one', async () => {
    // AttentionPanel renders its own `Approve as OK` inline, `h-7` (28px), scrolled away inside the
    // body. Below `lg` that pair is wrapped so the pinned bar is the single decision surface —
    // two Approve buttons on one screen, with nothing saying which is real, is worse than either.
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify(detail('text')), { status: 200 }),
    ))
    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument())

    // Guard first: if AttentionPanel did not render, everything below is vacuous. This exact test
    // WAS vacuous until the fixture gained `createdAt` — it passed with the suppression removed.
    const asOK = screen.getByText(/Approve as OK/).closest('button')
    expect(asOK, 'AttentionPanel did not render — the assertion below would prove nothing').toBeTruthy()
    expect(asOK!.closest('.max-lg\\:hidden')).toBeTruthy()
  })
})

// ─── ENG-439 U8 (R15) — the article excerpt, in the panel ──────────────────────────────────────

const LONG_BODY = ['Para one.', 'Para two.', 'Para three.', 'Para four.', 'Para five.'].join('\n\n')

function textDetail(body: string, over: Record<string, unknown> = {}) {
  return { ...detail('text'), content: { body }, ...over }
}

function renderArticle(body: string) {
  vi.stubGlobal('fetch', vi.fn(async () =>
    new Response(JSON.stringify(textDetail(body)), { status: 200 }),
  ))
  return render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
}

/** The body a PHONE is shown. Two things would otherwise match: the whole-document twin that sits
 *  in `hidden lg:block` for the desktop, and the full markdown the copy and download controls carry
 *  as props — the latter is how the first version of this assertion "found" paragraph four inside an
 *  excerpt that had correctly cut it. */
function renderedBody(container: HTMLElement): string {
  return container.querySelector('.lg\\:hidden .text-sm')?.textContent ?? ''
}

describe('a long article on a phone (R15)', () => {
  it('shows the opening and says how much is left', async () => {
    const { container } = renderArticle(LONG_BODY)
    // `renderedBody` reads the FIRST `.text-sm` element, which is the excerpt alone — the
    // remainder is a sibling inside `hidden lg:block`. That is what makes the negative assertion
    // below meaningful in jsdom, which applies no CSS and would otherwise see the whole article.
    await waitFor(() => expect(screen.getByText(/first 3 of 5 paragraphs/i)).toBeInTheDocument())

    expect(renderedBody(container)).toContain('Para three.')
    expect(renderedBody(container)).not.toContain('Para four.')
  })

  it('counts the paragraphs rather than printing a fixed pair', async () => {
    // LONG_BODY is literally 3-of-5, so `/first 3 of 5 paragraphs/` is satisfied by a hardcoded
    // string. A second body of a different length is what makes the denominator a computation.
    const EIGHT = Array.from({ length: 8 }, (_, i) => `Block ${i + 1}.`).join('\n\n')
    renderArticle(EIGHT)
    await waitFor(() => expect(screen.getByText(/first 3 of 8 paragraphs/i)).toBeInTheDocument())
  })

  it('finishes the job here rather than dead-ending', async () => {
    // R15 asks for a link to the piece on a desktop. There is no such link to give — an open piece
    // is `openId` state with no URL, and making it addressable was U12, deferred. A link to the
    // workspace would land the reader on the feed with the piece still to find. So the control
    // continues in place, and the desk is offered as advice rather than as a broken errand.
    renderArticle(LONG_BODY)
    await waitFor(() => expect(screen.getByRole('button', { name: /show the rest/i })).toBeInTheDocument())

    // ENG-1876: a bare `.click()` left the re-render to be found by a 1s poll, which a loaded CI
    // worker missed. Inside `act` the expand is flushed before the next line, so nothing is timed.
    act(() => { fireEvent.click(screen.getByRole('button', { name: /show the rest/i })) })

    // The remainder leaves its desktop-only wrapper rather than a second copy appearing.
    expect(screen.queryByText(/first 3 of 5/i)).toBeNull()
    expect(screen.getByText('Para five.')).toBeInTheDocument()
    expect(
      screen.getByText('Para five.').closest('.hidden'),
      'the rest is still hidden after asking for it',
    ).toBeNull()
  })

  it('clears the failure the moment a retry starts, not 4s later', async () => {
    // The other half of the staleness fix, and the one a user actually hits: fail once, fix the
    // permission, tap again. Without the clear-on-entry the notice sits under a copy that has just
    // SUCCEEDED, until the old timer happens to fire.
    let fail = true
    const writeText = vi.fn(() => (fail ? Promise.reject(new Error('denied')) : Promise.resolve()))
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

    renderArticle(LONG_BODY)
    await waitFor(() => expect(screen.getByRole('button', { name: /copy a link/i })).toBeInTheDocument())
    // ENG-1876: the handler awaits the clipboard promise, so each tap is flushed with an async
    // `act` (which drains that promise) instead of being found later by a timed poll.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /copy a link/i })) })
    expect(screen.getByRole('status')).toBeInTheDocument()

    fail = false
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /copy a link/i })) })

    expect(screen.getByRole('button', { name: /link copied/i })).toBeInTheDocument()
    expect(screen.queryByRole('status'), 'a successful copy still showed the old failure').toBeNull()
  })

  it('expires the clipboard failure rather than letting it go stale', async () => {
    // The notice describes ONE tap. Left standing it survived a successful retry and an inline
    // edit that replaced the body, describing something that had not just happened. A first
    // version of this test changed pieces instead — which puts the panel back through `loading`
    // and unmounts this subtree, resetting every flag whether the code says so or not. It passed
    // with the fix deleted.
    vi.useFakeTimers()
    try {
      const writeText = vi.fn().mockRejectedValue(new Error('denied'))
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

      renderArticle(LONG_BODY)
      await vi.waitFor(() => expect(screen.getByRole('button', { name: /copy a link/i })).toBeInTheDocument())
      fireEvent.click(screen.getByRole('button', { name: /copy a link/i }))
      await vi.waitFor(() => expect(screen.getByRole('status')).toBeInTheDocument())

      await act(async () => { vi.advanceTimersByTime(4000) })

      expect(screen.queryByRole('status'), 'the failure notice never expires').toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('offers nothing to expand when the piece is already whole', async () => {
    renderArticle('Only one paragraph.')
    await waitFor(() => expect(screen.getByText('Only one paragraph.')).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: /show the rest/i })).toBeNull()
  })

  it('puts the flags ABOVE the body, not below it', async () => {
    // A flag the reviewer has to scroll past the article to find is not surfaced. The fixture's
    // null verdict plus a post-boundary createdAt is what makes AttentionPanel render.
    const { container } = renderArticle(LONG_BODY)
    await waitFor(() => expect(screen.getByText(/first 3 of 5 paragraphs/i)).toBeInTheDocument())

    const html = container.innerHTML
    expect(html.indexOf('Edit the piece')).toBeGreaterThan(-1)
    expect(html.indexOf('Edit the piece')).toBeLessThan(html.indexOf('Para one.'))
  })
})

describe('the body is never cut into two markdown documents (R15)', () => {
  // A reference-style link is the cheapest proof: its `[f1]: …` definition is a separate block, so
  // it lands past the cut. Rendering the opening and the remainder as two adjacent documents made
  // this render as the literal text `[the filing][f1]` — and because the remainder was what desktop
  // showed, it broke the DESKTOP article, which had been whole before. Footnotes, straddling code
  // fences and list indentation all fail the same way; this one stands for the class.
  const LINK_BODY = [
    'Para one cites [the filing][f1].',
    'Para two.',
    'Para three.',
    'Para four.',
    '[f1]: https://example.com/filing',
  ].join('\n\n')

  const LINK = 'a[href="https://example.com/filing"]'

  it('resolves the link on a desktop', async () => {
    setPhone(false)
    const { container } = renderArticle(LINK_BODY)
    await waitFor(() => expect(container.querySelectorAll('p').length).toBeGreaterThan(0))

    const whole = container.querySelector('.hidden.lg\\:block')!
    expect(
      whole.querySelector(LINK),
      'the article was rendered as two documents, so the link lost its definition',
    ).toBeTruthy()
    expect(whole.textContent).not.toContain('[the filing][f1]')
  })

  it('resolves it in the phone EXCERPT too — the definition travels with the cut', async () => {
    const { container } = renderArticle(LINK_BODY)
    await waitFor(() => expect(screen.getByRole('button', { name: /show the rest/i })).toBeInTheDocument())

    const phone = container.querySelector('.lg\\:hidden .text-sm')!
    expect(phone.querySelector(LINK), 'the excerpt lost the link’s definition').toBeTruthy()
    expect(phone.textContent).not.toContain('[the filing][f1]')
    expect(phone.textContent, 'the cut stopped holding').not.toContain('Para four.')
  })
})

describe('the same article on a desktop', () => {
  it('renders in full from the first paint, with the excerpt control hidden by CSS', async () => {
    // jsdom applies no CSS, so `lg:hidden` hides nothing and the control is still in the DOM —
    // asserting its ABSENCE is not available here. What is assertable, and is the thing that broke,
    // is that the desktop is never served a cut body: the remainder is present, and the two
    // treatments are chosen by class rather than by a JS measurement that lands a render late.
    // The old gate made this test race that effect and fail about one run in five.
    setPhone(false)
    const { container } = renderArticle(LONG_BODY)
    await waitFor(() => expect(screen.getAllByText('Para one.').length).toBeGreaterThan(0))

    // Scoped to the desktop twin: both treatments are in the DOM, because jsdom applies no CSS.
    const whole = container.querySelector('.hidden.lg\\:block')
    expect(whole, 'the whole article is not in a desktop-only wrapper').toBeTruthy()
    expect(whole!.textContent, 'the desktop was served a cut body').toContain('Para five.')
    const control = screen.getByRole('button', { name: /show the rest/i })
    expect(control.closest('.lg\\:hidden'), 'the control is shown on a desktop').toBeTruthy()
  })
})

// ─── ENG-439 U9 (R16) — video: plays in place, and unlocks Approve once started ────────────────

function renderVideo(over: Record<string, unknown> = {}) {
  vi.stubGlobal('fetch', vi.fn(async () =>
    new Response(JSON.stringify({
      ...detail('video'),
      videoUrl: 'https://example.com/v.mp4',
      summary: 'Three things change for broker advertising in January.',
      ...over,
    }), { status: 200 }),
  ))
  return render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
}

describe('a video piece on a phone (R16)', () => {
  it('plays in place rather than taking over the screen', async () => {
    // `playsInline` is the whole of it: without the attribute iOS Safari goes fullscreen the moment
    // playback starts, which is the consumer-feed behaviour the settled design rejected.
    const { container } = renderVideo()
    await waitFor(() => expect(container.querySelector('video')).toBeInTheDocument())
    expect(container.querySelector('video')).toHaveAttribute('playsInline')
  })

  it('shows the caption above the video, so you know what you are about to watch', async () => {
    const { container } = renderVideo()
    await waitFor(() => expect(container.querySelector('video')).toBeInTheDocument())

    const html = container.innerHTML
    expect(html.indexOf('Three things change')).toBeLessThan(html.indexOf('<video'))
  })

  it('holds Approve until playback starts, and says why', async () => {
    renderVideo()
    // The bar and the video branch resolve off the same viewport effect but in different
    // components, so waiting for the <video> and then querying the bar is a race.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument())

    const approve = screen.getByRole('button', { name: 'Approve' })
    expect(approve).toBeDisabled()
    expect(approve).toHaveAccessibleDescription(/press play/i)
  })

  it('unlocks on the first play, and stays unlocked after a pause', async () => {
    const { container } = renderVideo()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled())

    container.querySelector('video')!.dispatchEvent(new Event('play'))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled())

    container.querySelector('video')!.dispatchEvent(new Event('pause'))
    expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled()
  })

  it('never gates Reject — you may always reject something you have not watched', async () => {
    renderVideo()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reject' })).toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Reject' })).toBeEnabled()
  })

  it('leaves the gate off other formats entirely', async () => {
    // A carousel or an article has nothing to watch, so its Approve must not inherit a video's rule.
    vi.stubGlobal('fetch', vi.fn(async () =>
      new Response(JSON.stringify(detail('carousel')), { status: 200 }),
    ))
    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled())
  })
})
