/**
 * ENG-370 U3 — the card's first component test, and it exists for the state that has no badge.
 *
 * The three card states are easy to confuse and mean genuinely different things:
 *
 *   Awaiting clearance   a rule WAS broken (filled, red)
 *   Missed writing rules a rule WAS missed, advisory (amber outline)
 *   Not checked yet      NOTHING is known either way (dashed, hollow)
 *
 * The last one is the point of the unit: on a card that shows nothing for both, "nobody checked
 * this" and "this passed" look identical, and the person deciding to publish cannot tell them
 * apart. So the assertions below are as much about what does NOT render as about what does.
 */
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ContentFeedItem, renderPlaceholderLabel, type FeedItem } from './ContentFeedItem'

function item(over: Partial<FeedItem> = {}): FeedItem {
  return {
    id: 'co-1',
    runId: 'run-1',
    title: 'A held-back piece',
    summary: 'Summary',
    imageUrl: null,
    thumbnailUrl: null,
    format: 'Article',
    formatName: 'Article',
    reviewStatus: 'draft',
    reviewedBy: null,
    reviewedAt: null,
    rejectionReason: null,
    createdAt: '2026-08-19T00:00:00Z',
    hasCarousel: false,
    hasAudio: false,
    hasVideo: false,
    hasImages: false,
    heroImage: null,
    versionNumber: 1,
    ...over,
  }
}

function renderCard(over: Partial<FeedItem> = {}) {
  return render(
    <ContentFeedItem
      item={item(over)}
      workspaceId="ws-1"
      onApprove={() => {}}
      onReject={() => {}}
      onOpen={() => {}}
    />,
  )
}

describe('every badge explanation reaches a touchscreen (ENG-439 R14)', () => {
  /**
   * `title=` is a HOVER affordance. It never fires on a touchscreen, so on a phone each of these
   * badges was three or four words with no way to learn what they meant. Each now renders its
   * explanation as visible text below the chip, hidden from `lg` up where the tooltip works.
   *
   * The existing tests above all read `.getAttribute('title')`, which means deleting every visible
   * explanation leaves them green — this is the assertion that notices.
   */
  const CASES = [
    { flag: 'awaitingGuidelineClearance', chip: 'Awaiting clearance', says: /standing editorial rule/i },
    { flag: 'notCheckedYet', chip: 'Not checked yet', says: /neither passed nor failed/i },
    { flag: 'requirementsFlagged', chip: 'Missed writing rules', says: /automatic fix couldn.t repair it/i },
  ] as const

  it.each(CASES.map((c) => c.chip))('%s explains itself in visible text', (chip) => {
    const testCase = CASES.find((c) => c.chip === chip)!
    renderCard({ [testCase.flag]: true, requirementsStatus: 'flagged' })

    const badge = screen.getByText(chip)
    const explanation = badge.parentElement?.querySelector('.lg\\:hidden')
    expect(explanation, `${chip} has no visible explanation — a phone gets the words alone`).toBeTruthy()
    expect(explanation!.textContent ?? '', chip).toMatch(testCase.says)
    // Not an empty element standing in for one: the tooltip's words have to actually be there.
    expect((explanation!.textContent ?? '').trim().length, chip).toBeGreaterThan(20)
  })

  it('a broken client rule names the rule on the card, in visible text and the tooltip (ENG-1821)', () => {
    renderCard({ brokenLessons: ['Every story needs a clear Malaysia angle.', 'Do not repeat a fact.'] })
    const badge = screen.getByText('Breaks a client rule')
    expect(badge.getAttribute('title')).toMatch(/This breaks your rule: "Every story needs a clear Malaysia angle\." \(and 1 more\)\. We couldn.t fix it automatically/)
    expect(badge.parentElement!.querySelector('.lg\\:hidden')!.textContent).toMatch(/Malaysia angle/)
  })

  it('no broken client rule, no badge (ENG-1821)', () => {
    renderCard({ brokenLessons: [] })
    expect(screen.queryByText('Breaks a client rule')).toBeNull()
    renderCard({})
    expect(screen.queryByText('Breaks a client rule')).toBeNull()
  })

  it('the computed explanation follows the STATUS, rather than being one fixed string', () => {
    // This is the only badge whose words are computed (`requirementsFlagTitle`), so it is the one
    // that can drift. A `/\S/` assertion let the whole explanation be replaced with Lorem ipsum.
    renderCard({ requirementsFlagged: true, requirementsStatus: 'unchecked' })
    const unchecked = screen.getByText('Missed writing rules').parentElement!.querySelector('.lg\\:hidden')
    expect(unchecked!.textContent).toMatch(/could not be checked/i)

    renderCard({ requirementsFlagged: true, requirementsStatus: 'flagged' })
    const flagged = screen.getAllByText('Missed writing rules').pop()!.parentElement!.querySelector('.lg\\:hidden')
    expect(flagged!.textContent).toMatch(/automatic fix couldn.t repair it/i)
  })

  it('keeps the tooltip for the desktop, rather than trading one for the other', () => {
    renderCard({ notCheckedYet: true })
    const badge = screen.getByText('Not checked yet')
    expect(badge.getAttribute('title') ?? '').toMatch(/neither passed nor failed/i)
    expect(badge.parentElement?.querySelector('.lg\\:hidden')).toBeTruthy()
  })
})

describe('the "Not checked yet" chip (R6)', () => {
  it('renders when the server says the check never ran', () => {
    renderCard({ notCheckedYet: true })
    expect(screen.getByText('Not checked yet')).toBeTruthy()
  })

  it('says plainly, with no jargon, that nothing has passed or failed', () => {
    renderCard({ notCheckedYet: true })
    const title = screen.getByText('Not checked yet').getAttribute('title') ?? ''
    expect(title).toMatch(/neither passed nor failed/i)
    for (const word of ['lens', 'verdict', 'gate', 'predicate', '§15']) {
      expect(title.toLowerCase()).not.toContain(word.toLowerCase())
    }
  })

  it('is DASHED and hollow — visually distinct from the two filled status pills', () => {
    // The whole reason it is a third visual treatment: two operators reading two identical-looking
    // chips learn that one of them can be ignored, and then ignore both.
    renderCard({ notCheckedYet: true })
    expect(screen.getByText('Not checked yet').className).toContain('border-dashed')
    renderCard({ awaitingGuidelineClearance: true })
    expect(screen.getByText('Awaiting clearance').className).not.toContain('border-dashed')
  })

  it('renders nothing at all when the flag is absent or false', () => {
    renderCard()
    expect(screen.queryByText('Not checked yet')).toBeNull()
    renderCard({ notCheckedYet: false })
    expect(screen.queryByText('Not checked yet')).toBeNull()
  })

  it('does not disturb the existing badge set (R5)', () => {
    // R5: the card keeps today's badges. The chip is additive — it neither replaces nor suppresses
    // a real finding, and a piece can legitimately carry a finding from one check and nothing from
    // another.
    renderCard({ notCheckedYet: true, awaitingGuidelineClearance: true, requirementsFlagged: true })
    expect(screen.getByText('Not checked yet')).toBeTruthy()
    expect(screen.getByText('Awaiting clearance')).toBeTruthy()
    expect(screen.getByText('Missed writing rules')).toBeTruthy()
  })
})

// ─── ENG-439 U6 — the card at phone width (R8, R14) ────────────────────────────────────────────
//
// `jsdom` has no CSS engine, so it cannot measure 44px or resolve a `lg:` prefix. What it CAN prove
// is that the classes carrying those rules are on the elements that need them, which is where the
// regression would land: every action control on this card was `h-7` (28px) against the phone UI's
// 44px floor, inside a three-column row built for a wide screen.

function actionControls(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>('button, a'))
}

describe('every action control clears the 44px floor on a phone (R8)', () => {
  it.each([
    ['awaiting review', { reviewStatus: 'pending_review' as const }],
    ['a draft', { reviewStatus: 'draft' as const }],
    ['approved', { reviewStatus: 'approved' as const }],
  ])('holds for a card that is %s', (_label, over) => {
    // `onPublish` is optional on the card and the Publish button is gated on it, so the approved
    // case renders nothing without it — the shared `renderCard` helper omits it. ContentFeed does
    // pass it in production.
    const { container } = render(
      <ContentFeedItem
        item={item(over)}
        workspaceId="ws-1"
        onApprove={() => {}}
        onReject={() => {}}
        onPublish={() => {}}
        onOpen={() => {}}
      />,
    )
    const decisions = actionControls(container).filter((el) =>
      /^(Approve|Reject|Publish)$/.test(el.textContent?.trim() ?? ''),
    )
    expect(decisions.length).toBeGreaterThan(0)
    for (const control of decisions) {
      // `h-11 lg:h-7` — 44px by thumb, unchanged at the desk.
      expect(control.className, control.textContent ?? '').toContain('h-11')
      expect(control.className).toContain('lg:h-7')
    }
  })
})

describe('the card restacks rather than squeezing (R8)', () => {
  it('drops the action column to its own row below lg', () => {
    // At 390px the three-column row left the actions about 90px wide, which is what put them under
    // the floor in the first place. Raising the buttons without restacking would only overflow.
    const { container } = renderCard({ reviewStatus: 'pending_review' })
    const stacked = container.querySelector('.flex-col.lg\\:flex-row')
    expect(stacked).toBeTruthy()
  })

  it('gives the thumbnail back some width on a phone', () => {
    const { container } = renderCard()
    expect(container.innerHTML).toContain('w-16 h-16 lg:w-20 lg:h-20')
  })
})

describe('a regulated workspace explains itself on a touchscreen (R14)', () => {
  function renderRegulated() {
    return render(
      <ContentFeedItem
        item={item({ reviewStatus: 'pending_review' })}
        workspaceId="ws-1"
        regulated
        onApprove={() => {}}
        onReject={() => {}}
        onOpen={() => {}}
      />,
    )
  }

  it('renders the reason as text, not as a hover-only title attribute', () => {
    // The whole defect: `title=` never fires on touch, so a phone operator saw the words
    // "Compliance gate" and had no way to learn what they meant.
    const { container } = renderRegulated()
    expect(screen.getByText(/approve through the compliance gate/i)).toBeInTheDocument()
    expect(container.querySelector('[title]')).toBeNull()
  })

  it('points at the place the decision actually happens', () => {
    renderRegulated()
    expect(screen.getByRole('link', { name: /compliance approvals/i })).toHaveAttribute(
      'href',
      '/dashboard/clients/ws-1/approvals',
    )
  })

  it('still offers no Approve button, which the server would 403 anyway', () => {
    renderRegulated()
    expect(screen.queryByRole('button', { name: /^approve$/i })).toBeNull()
  })
})

describe('the storyboard route keeps its own control (R8)', () => {
  it('renders a link, raised to the floor, rather than an Approve button', () => {
    // ItemActions' three rules are preserved exactly; only their presentation changed.
    renderCard({ kind: 'agent_video_storyboard', videoStatus: 'storyboarding' } as Partial<FeedItem>)
    const link = screen.getByRole('link', { name: /review storyboard/i })
    expect(link).toHaveAttribute('href', '/w/ws-1/video/co-1')
    expect(link.className).toContain('h-11')
  })
})

/**
 * ENG-475 — the picture slot's label.
 *
 * The three states a carousel with no picture can be in used to render one identical word. These
 * assertions are as much about the fallback as about the new states: a piece whose render state has
 * not been answered yet must look exactly as it did before, because "we have not asked yet" is not
 * the same claim as "nothing is happening".
 */
describe('renderPlaceholderLabel', () => {
  const carousel = { hasCarousel: true } as const

  it('names progress while rendering, when a slide count is declared', () => {
    expect(
      renderPlaceholderLabel(
        { ...carousel, renderState: { state: 'rendering', renderedSlides: 3, expectedSlides: 5 } },
        'CAROUSEL',
      ),
    ).toEqual({ label: 'Drawing 3/5', failed: false })
  })

  it('omits the denominator rather than inventing one', () => {
    // A wrong "3 of 0" reads as progress that is not happening.
    expect(
      renderPlaceholderLabel(
        { ...carousel, renderState: { state: 'rendering', renderedSlides: 0, expectedSlides: null } },
        'CAROUSEL',
      ),
    ).toEqual({ label: 'Drawing', failed: false })
  })

  it('says a failed render failed, and marks it', () => {
    expect(
      renderPlaceholderLabel(
        { ...carousel, renderState: { state: 'failed', renderedSlides: 0, expectedSlides: 5 } },
        'CAROUSEL',
      ),
    ).toEqual({ label: 'Render failed', failed: true })
  })

  it('falls back to the format name when the state is unknown', () => {
    expect(
      renderPlaceholderLabel(
        { ...carousel, renderState: { state: 'unknown', renderedSlides: 0, expectedSlides: null } },
        'CAROUSEL',
      ).label,
    ).toBe('CAROUSEL')
  })

  it('falls back to the format name before the poll has answered', () => {
    expect(renderPlaceholderLabel({ ...carousel, renderState: undefined }, 'CAROUSEL').label).toBe(
      'CAROUSEL',
    )
  })

  it('never relabels a non-carousel piece', () => {
    // The state map is keyed by content_output_id and a non-carousel row can be in it; the label
    // belongs to carousels alone.
    expect(
      renderPlaceholderLabel(
        { hasCarousel: false, renderState: { state: 'rendering', renderedSlides: 0, expectedSlides: 3 } },
        'ARTICLE',
      ).label,
    ).toBe('ARTICLE')
  })
})

describe('text-format thumbnail placeholder (ENG-508)', () => {
  it('shows an icon and title initials instead of a blank grey box', () => {
    renderCard({ format: 'text', formatName: 'Article', title: 'Held Back Piece', thumbnailUrl: null })
    expect(screen.getByTestId('text-format-placeholder')).toBeTruthy()
    expect(screen.getByText('HB')).toBeTruthy()
  })

  it('keeps carousel cover-missing labels — not the text placeholder', () => {
    renderCard({
      format: 'carousel',
      formatName: 'Carousel',
      hasCarousel: true,
      thumbnailUrl: null,
      title: 'Slide Deck',
    })
    expect(screen.queryByTestId('text-format-placeholder')).toBeNull()
  })
})

/**
 * ENG-552 item 3 — a piece the routine posted is LIVE, and the card used to say "Approved".
 *
 * No social publish surface writes `review_status = 'published'` (`publish-headless.ts` says so
 * outright), so a piece the morning routine posted to Instagram stays `approved` forever. The
 * decision was NOT to start flipping that column — it would be a third writer for one fact, beside
 * `daily_plan_items.execution_status` and `content_output_posts.status` — so the card reads the
 * social record instead.
 */
describe('a socially published piece reads as Published', () => {
  it('says Published when the social record says it went out, even though review_status is approved', () => {
    render(
      <ContentFeedItem
        item={item({ reviewStatus: 'approved', sociallyPublished: true })}
        workspaceId="ws-1"
        onApprove={() => {}}
        onReject={() => {}}
        onOpen={() => {}}
      />,
    )

    expect(screen.getByText('Published')).toBeInTheDocument()
    expect(screen.queryByText('Approved')).toBeNull()
  })

  it('still says Approved when the piece has NOT gone out', () => {
    render(
      <ContentFeedItem
        item={item({ reviewStatus: 'approved', sociallyPublished: false })}
        workspaceId="ws-1"
        onApprove={() => {}}
        onReject={() => {}}
        onOpen={() => {}}
      />,
    )

    expect(screen.getByText('Approved')).toBeInTheDocument()
  })

  it('falls back to review_status when the lookup did not run', () => {
    // `null` is "not checked on this request", not "no". The ordinary feed does not resolve it, and
    // rendering "not published" from a lookup that never ran would be inventing an answer.
    render(
      <ContentFeedItem
        item={item({ reviewStatus: 'approved', sociallyPublished: null })}
        workspaceId="ws-1"
        onApprove={() => {}}
        onReject={() => {}}
        onOpen={() => {}}
      />,
    )

    expect(screen.getByText('Approved')).toBeInTheDocument()
  })

  it('does NOT offer Publish on a piece that already went out', () => {
    // None of the tests above passed `onPublish`, so none of them saw this: the chip read
    // "Published" and a live Publish button sat beside it. Pressing it POSTs to the internal
    // publish route, which writes `review_status = 'published'` — the third writer for one fact
    // that this whole unit exists to avoid creating.
    render(
      <ContentFeedItem
        item={item({ reviewStatus: 'approved', sociallyPublished: true })}
        workspaceId="ws-1"
        onApprove={() => {}}
        onReject={() => {}}
        onPublish={() => {}}
        onOpen={() => {}}
      />,
    )

    expect(screen.getByText('Published')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull()
  })

  it('DOES offer Publish on a piece that has not gone out', () => {
    render(
      <ContentFeedItem
        item={item({ reviewStatus: 'approved', sociallyPublished: false })}
        workspaceId="ws-1"
        onApprove={() => {}}
        onReject={() => {}}
        onPublish={() => {}}
        onOpen={() => {}}
      />,
    )

    expect(screen.getByRole('button', { name: 'Publish' })).toBeInTheDocument()
  })

  it('disables Publish when the workspace has no connected destination (ENG-496)', () => {
    render(
      <ContentFeedItem
        item={item({ reviewStatus: 'approved', sociallyPublished: false })}
        workspaceId="ws-1"
        onApprove={() => {}}
        onReject={() => {}}
        onPublish={() => {}}
        hasConnectedDestination={false}
        onOpen={() => {}}
      />,
    )

    expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled()
    expect(screen.getByText('Connect a destination first')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open Connectors' })).toHaveAttribute(
      'href',
      '/w/ws-1/connectors',
    )
  })

  it('keeps Publish live when destination status is unknown (ENG-496 fail-open)', () => {
    render(
      <ContentFeedItem
        item={item({ reviewStatus: 'approved', sociallyPublished: false })}
        workspaceId="ws-1"
        onApprove={() => {}}
        onReject={() => {}}
        onPublish={() => {}}
        hasConnectedDestination={null}
        onOpen={() => {}}
      />,
    )

    expect(screen.getByRole('button', { name: 'Publish' })).toBeEnabled()
    expect(screen.queryByText('Connect a destination first')).toBeNull()
  })

  it('the gated Publish path still clears the 44px floor (ENG-496)', () => {
    render(
      <ContentFeedItem
        item={item({ reviewStatus: 'approved', sociallyPublished: false })}
        workspaceId="ws-1"
        onApprove={() => {}}
        onReject={() => {}}
        onPublish={() => {}}
        hasConnectedDestination={false}
        onOpen={() => {}}
      />,
    )

    const publish = screen.getByRole('button', { name: 'Publish' })
    expect(publish.className).toContain('h-11')
    expect(publish.className).toContain('lg:h-7')
    const connectors = screen.getByRole('link', { name: 'Open Connectors' })
    expect(connectors.className).toContain('h-11')
  })

  it('does NOT offer Publish on a draft (ENG-635 — Today stop returns the piece here)', () => {
    render(
      <ContentFeedItem
        item={item({ reviewStatus: 'draft', sociallyPublished: false })}
        workspaceId="ws-1"
        onApprove={() => {}}
        onReject={() => {}}
        onPublish={() => {}}
        onOpen={() => {}}
      />,
    )

    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull()
  })

  it('does not override a REJECTED piece', () => {
    // A rejected piece that somehow carries a completed post is a contradiction worth seeing rather
    // than smoothing over — but the override only ever fires on an explicit `true`, so the rejected
    // label survives unless the social record actually says it went out.
    render(
      <ContentFeedItem
        item={item({ reviewStatus: 'rejected', sociallyPublished: null })}
        workspaceId="ws-1"
        onApprove={() => {}}
        onReject={() => {}}
        onOpen={() => {}}
      />,
    )

    expect(screen.getByText('Rejected')).toBeInTheDocument()
  })
})

describe('Draft Reject parity (ENG-505 slice)', () => {
  it('offers Reject beside Approve on a non-regulated draft', () => {
    renderCard({ reviewStatus: 'draft' })
    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reject' })).toBeInTheDocument()
  })

  it('keeps the regulated draft on the compliance gate — no local Approve or Reject', () => {
    render(
      <ContentFeedItem
        item={item({ reviewStatus: 'draft' })}
        workspaceId="ws-1"
        regulated
        onApprove={() => {}}
        onReject={() => {}}
        onOpen={() => {}}
      />,
    )
    expect(screen.getByText(/approve through the compliance gate/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^approve$/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /^reject$/i })).toBeNull()
  })
})

describe('Retract on a regulated published piece (ENG-147)', () => {
  function renderRetract(over: {
    item?: FeedItem
    canRetract?: boolean
  } = {}) {
    return render(
      <ContentFeedItem
        item={item({
          reviewStatus: 'approved',
          sociallyPublished: true,
          compliancePieceId: 'cp-1',
          compliancePieceStatus: 'published',
        })}
        workspaceId="ws-1"
        regulated
        onApprove={() => {}}
        onReject={() => {}}
        onRetract={() => {}}
        onOpen={() => {}}
        {...over}
      />,
    )
  }

  it('shows Retract when regulated + published piece + piece id', () => {
    renderRetract()
    expect(screen.getByRole('button', { name: 'Retract' })).toBeInTheDocument()
  })

  it('hides Retract without a piece id', () => {
    renderRetract({
      item: item({
        reviewStatus: 'approved',
        sociallyPublished: true,
        compliancePieceId: null,
        compliancePieceStatus: 'published',
      }),
    })
    expect(screen.queryByRole('button', { name: 'Retract' })).toBeNull()
  })

  it('hides Retract when the viewer would 403', () => {
    renderRetract({ canRetract: false })
    expect(screen.queryByRole('button', { name: 'Retract' })).toBeNull()
  })

  it('clears the 44px floor on Retract', () => {
    renderRetract()
    const retract = screen.getByRole('button', { name: 'Retract' })
    expect(retract.className).toContain('h-11')
    expect(retract.className).toContain('lg:h-7')
  })
})

// ENG-1498 — Asad's 20 Oct post said "Published" in the feed and never reached Instagram: he had
// pressed the label-only mark. A mark with no social post behind it says so.
describe('a piece only marked published says it was not posted', () => {
  const card = (over: Partial<FeedItem>) =>
    render(
      <ContentFeedItem item={item(over)} workspaceId="ws-1" onApprove={() => {}} onReject={() => {}} onOpen={() => {}} />,
    )

  it('reads "Marked published (not posted)" when no social post went out', () => {
    card({ reviewStatus: 'published', sociallyPublished: false })
    expect(screen.getByText('Marked published (not posted)')).toBeInTheDocument()
    expect(screen.queryByText('Published')).toBeNull()
  })

  it('reads Published when a social post went out', () => {
    card({ reviewStatus: 'published', sociallyPublished: true })
    expect(screen.getByText('Published')).toBeInTheDocument()
  })

  it('reads Published when the check did not run — never invents "not posted"', () => {
    card({ reviewStatus: 'published', sociallyPublished: null })
    expect(screen.getByText('Published')).toBeInTheDocument()
  })
})
