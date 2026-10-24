/**
 * ENG-481 — the Brand Setup overview.
 *
 * What it must do: say within a few seconds what is set and what needs attention, link each card
 * to its own screen, carry no editor a phone could reach, and keep the identity header's three
 * standing promises (logo, regulated line, missing-approver warning).
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'

vi.mock('@/components/mission-control/OnboardingBasicsStep', () => ({
  OnboardingBasicsStep: () => <div data-testid="basics-step" />,
}))

import { BrandSetupOverview } from '@/components/workspace/brand/BrandSetupOverview'
import { deriveBrandSetupStatus } from '@/lib/clients/brand-setup-status'
import type { BrandBookData } from '@/lib/clients/brand-book'

function makeData(overrides: Partial<BrandBookData> = {}): BrandBookData {
  return {
    workspaceId: 'ws-1',
    workspaceName: 'Takaful Emarat',
    live: true,
    logoUrl: null,
    contentLanguages: ['en', 'ar'],
    contentLanguage: 'en',
    websiteUrl: 'https://takafulemarat.com',
    regulated: false,
    jurisdiction: null,
    regulatorName: null,
    approverCount: 1,
    masterLens: {
      lensId: 'lens-1',
      versionId: 'v-4',
      versionNumber: 4,
      markdown: '# Voice\n\nWarm and direct.',
      isDefinitive: true,
      definitiveVersionNumber: 4,
    },
    guidelineVersion: null,
    rulesReview: {
      guideline: { kind: 'regenerated_since_review' },
      writingRules: { kind: 'confirmed_current' },
    },
    writerConstraints: { ok: false },
    appliedConstraints: null,
    visualIdentity: null,
    colorOverrides: null,
    hasUploadedLogo: false,
    ...overrides,
  }
}

function renderOverview(data = makeData(), canEdit = true, knowledge?: Parameters<typeof BrandSetupOverview>[0]['knowledge']) {
  const status = deriveBrandSetupStatus({
    live: data.live,
    masterLens: data.masterLens
      ? {
          versionNumber: data.masterLens.versionNumber,
          isDefinitive: data.masterLens.isDefinitive,
          definitiveVersionNumber: data.masterLens.definitiveVersionNumber,
        }
      : null,
    rulesReview: data.rulesReview,
    visualIdentity: data.visualIdentity,
    logoUrl: data.logoUrl,
    websiteUrl: data.websiteUrl,
    colorOverrides: data.colorOverrides ?? null,
    hasUploadedLogo: Boolean(data.hasUploadedLogo),
    sound: { narrationVoice: null, clonedVoice: null, aspectRatio: '9:16', visualStyle: null },
    styles: { carousel: null, reel: 'Evolving AI reel', videoCarousel: 'Cream editorial' },
  })
  return render(<BrandSetupOverview data={data} status={status} canEdit={canEdit} knowledge={knowledge} />)
}

describe('the one-line answer', () => {
  it('counts what is set and names what needs a check and what is missing', () => {
    renderOverview()
    const meter = screen.getByTestId('brand-setup-meter')
    // voice set; rules attention; identity unset; styles set (the house looks)
    expect(meter).toHaveTextContent('2 of 4 set.')
    expect(meter).toHaveTextContent('Rules needs a check.')
    expect(meter).toHaveTextContent('Identity not set.')
  })
})

describe('four cards, each a link to its own screen', () => {
  it('renders voice, rules, identity, styles in that order, each linking to ?screen=', () => {
    renderOverview()
    const ids = ['voice', 'rules', 'identity', 'styles']
    for (const id of ids) {
      const card = screen.getByTestId(`brand-setup-card-${id}`)
      expect(card).toHaveAttribute('href', `/w/ws-1/brand?screen=${id}`)
    }
    const order = ids.map((id) => screen.getByTestId(`brand-setup-card-${id}`))
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
  })

  it('shows the status pill and the summary the status module produced', () => {
    renderOverview()
    expect(screen.getByTestId('brand-setup-pill-voice')).toHaveTextContent('Set')
    expect(screen.getByTestId('brand-setup-pill-rules')).toHaveTextContent('Needs a check')
    expect(screen.getByTestId('brand-setup-pill-identity')).toHaveTextContent('Not set')
    expect(within(screen.getByTestId('brand-setup-card-voice')).getByText('Version 4 · the writer uses this.')).toBeInTheDocument()
  })

  it('counts hand-set colours as Identity set', () => {
    renderOverview(makeData({ colorOverrides: { primary: '#df5216' } }))
    expect(screen.getByTestId('brand-setup-pill-identity')).toHaveTextContent('Set')
    expect(within(screen.getByTestId('brand-setup-card-identity')).getByText('1 colour')).toBeInTheDocument()
    expect(within(screen.getByTestId('brand-setup-card-identity')).getByText('Set in Brand Setup. Narrator: the stock voice.')).toBeInTheDocument()
  })

  it('says which outputs read each section', () => {
    renderOverview()
    expect(within(screen.getByTestId('brand-setup-card-identity')).getByText('Narration')).toBeInTheDocument()
    expect(within(screen.getByTestId('brand-setup-card-styles')).getByText('Reels')).toBeInTheDocument()
    expect(within(screen.getByTestId('brand-setup-card-voice')).getByText('Articles')).toBeInTheDocument()
  })

  it('offers "Set up" on an unset card and "Open" on the rest', () => {
    renderOverview()
    expect(within(screen.getByTestId('brand-setup-card-identity')).getByText('Set up')).toBeInTheDocument()
    expect(within(screen.getByTestId('brand-setup-card-voice')).getByText('Open')).toBeInTheDocument()
  })
})

describe('no editor a phone can reach', () => {
  it('the basics editor is offered to staff on a live workspace, desktop-only', () => {
    renderOverview()
    const basics = screen.getByTestId('basics-editor')
    expect(basics).toBeInTheDocument()
    // `hidden lg:block`: the one editor on the page is not mounted into a phone's view.
    expect(basics.className).toMatch(/\bhidden\b/)
    expect(basics.className).toMatch(/\blg:block\b/)
  })

  it('is not offered to a non-staff owner', () => {
    renderOverview(makeData(), false)
    expect(screen.queryByTestId('basics-editor')).not.toBeInTheDocument()
  })

  it('renders none of the section editors', () => {
    const { container } = renderOverview()
    expect(container.querySelector('textarea')).toBeNull()
    expect(container.querySelector('input')).toBeNull()
  })
})

describe('the identity header keeps its promises', () => {
  it('renders the persisted website logo, and nothing where there is none', () => {
    const { unmount } = renderOverview(makeData({ logoUrl: 'https://cdn/logo.png' }))
    expect(screen.getByTestId('brand-book-logo')).toHaveAttribute('src', 'https://cdn/logo.png')
    unmount()
    renderOverview(makeData({ logoUrl: null }))
    expect(screen.queryByTestId('brand-book-logo')).not.toBeInTheDocument()
  })

  it('names the regulator', () => {
    renderOverview(makeData({ regulated: true, jurisdiction: 'AE-DFSA', regulatorName: 'DFSA' }))
    expect(screen.getByText(/Regulated · DFSA/)).toBeInTheDocument()
  })

  it('R28 restated: a regulated client with no approver is told, here too', () => {
    renderOverview(makeData({ regulated: true, jurisdiction: 'AE-DFSA', regulatorName: 'DFSA', approverCount: 0 }))
    expect(screen.getByText(/Nobody is appointed to approve/)).toBeInTheDocument()
  })
})

/**
 * ENG-562 — the "Changed direction" action.
 *
 * The button is asserted here rather than only in the dialog's own tests because the bug worth
 * catching is not in the dialog: it is the action never being offered. Its two gates (`canEdit`
 * and `live`) are both easy to leave in a state where the button silently never renders, and a
 * feature nobody can reach looks exactly like a feature nobody uses.
 */
describe('re-onboarding is reachable from the brand document', () => {
  it('offers staff a way to change a LIVE client’s direction', () => {
    renderOverview()
    expect(screen.getByRole('button', { name: /changed direction/i })).toBeInTheDocument()
  })

  it('never offers it to a non-staff owner reading their own brand document', () => {
    renderOverview(makeData(), false)
    expect(screen.queryByRole('button', { name: /changed direction/i })).not.toBeInTheDocument()
  })

  it('never offers it before the workspace is live — onboarding itself is still in front of it', () => {
    renderOverview({ ...makeData(), live: false })
    expect(screen.queryByRole('button', { name: /changed direction/i })).not.toBeInTheDocument()
  })
})

describe('ENG-1525 — the Knowledge card', () => {
  it('counts the shelf, links to its screen, and stays out of the meter', () => {
    renderOverview(makeData(), true, { items: 21, switchedOn: 19 })
    const card = screen.getByTestId('brand-setup-card-knowledge')
    expect(card).toHaveAttribute('href', '/w/ws-1/brand?screen=knowledge')
    expect(card).toHaveTextContent('21 items on the shelf.')
    expect(card).toHaveTextContent('19 switched on, 2 off.')
    // ENG-1577 — the agents read it now (ENG-1527).
    expect(card).not.toHaveTextContent('Not used by the writers yet')
    expect(card).toHaveTextContent('Chat assistant')
    expect(screen.getByTestId('brand-setup-meter')).toHaveTextContent('2 of 4 set.')
  })

  it('invites a first item when empty, and never says "empty" when the count failed', () => {
    const { unmount } = renderOverview(makeData(), true, { items: 0, switchedOn: 0 })
    expect(screen.getByTestId('brand-setup-card-knowledge')).toHaveTextContent('Nothing added yet.')
    unmount()
    renderOverview(makeData(), true, null)
    expect(screen.getByTestId('brand-setup-card-knowledge')).toHaveTextContent('Could not check.')
  })

  it('is not shown to a review-only guest', () => {
    renderOverview(makeData(), false, 'private')
    expect(screen.queryByTestId('brand-setup-card-knowledge')).toBeNull()
  })
})
