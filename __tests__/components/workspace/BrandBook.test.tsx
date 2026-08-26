/**
 * ENG-421 U8 (R21–R27, AE7) — the Brand Book's four chapters.
 *
 * What is pinned here is the set of things a chaptered document has to get right and a settings
 * page never had to: the deep-link anchor three live nudges point at, the staff/owner fork on
 * EDITING (not on seeing), the empty state a chapter with no data renders instead of a blank
 * section, and the logo U1 exists to persist.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

// Every mounted child is its own unit with its own suite. Stubbing them keeps this file about the
// BOOK — its chapters, its anchor, its forks — rather than about their internals.
vi.mock('@/components/clients/MasterLensCards', () => ({
  MasterLensCards: () => <div data-testid="master-lens-editor" />,
}))
vi.mock('@/components/clients/ClientConfirmationCard', () => ({
  ClientConfirmationCard: () => <div data-testid="client-confirmation" />,
}))
vi.mock('@/components/clients/LensReviewCard', () => ({ LensReviewCard: () => <div /> }))
vi.mock('@/components/clients/WriterConstraintsCard', () => ({
  WriterConstraintsCard: () => <div data-testid="writer-constraints-card" />,
}))
vi.mock('@/components/clients/WriterInputsPanel', () => ({
  WriterInputsPanel: () => <div data-testid="writer-inputs" />,
}))
vi.mock('@/components/clients/GuidelineRefreshControl', () => ({
  GuidelineRefreshControl: () => <div data-testid="refresh-control" />,
}))
vi.mock('@/components/workspace/LearningRulesPanel', () => ({
  LearningRulesSection: () => <div />,
}))
vi.mock('@/components/workspace/WorkspaceBrandGuideline', () => ({
  WorkspaceBrandGuideline: () => <div data-testid="guideline-editor" />,
}))
vi.mock('@/components/workspace/BrandSources', () => ({ BrandSources: () => <div /> }))
vi.mock('@/components/workspace/brand/VideoConfigSection', () => ({
  VideoConfigSection: () => <div />,
}))
vi.mock('@/components/workspace/brand/WatermarkSection', () => ({ WatermarkSection: () => <div /> }))
vi.mock('@/components/workspace/brand/WorkspaceClonedVoices', () => ({
  WorkspaceClonedVoices: () => <div />,
}))
vi.mock('@/components/mission-control/OnboardingBasicsStep', () => ({
  OnboardingBasicsStep: () => <div data-testid="basics-editor" />,
}))
vi.mock('@/components/handbook/GuideRenderer', () => ({
  GuideRenderer: ({ markdown }: { markdown: string }) => <div data-testid="voice-readonly">{markdown}</div>,
}))

import { BrandBook } from '@/components/workspace/brand/BrandBook'
import type { BrandBookData } from '@/lib/clients/brand-book'

const WS = '11111111-1111-4111-8111-111111111111'

function makeData(overrides: Partial<BrandBookData> = {}): BrandBookData {
  return {
    workspaceId: WS,
    workspaceName: 'south asian desk',
    live: true,
    logoUrl: null,
    contentLanguages: ['en', 'ms'],
    contentLanguage: 'en',
    websiteUrl: 'https://client.example',
    regulated: false,
    jurisdiction: null,
    regulatorName: null,
    approverCount: 0,
    masterLens: {
      lensId: 'lens-1',
      versionId: 'v-1',
      versionNumber: 3,
      markdown: '# Brand Voice\n\nWarm and direct.',
      isDefinitive: true,
    },
    clientConfirmation: { ok: true, confirmation: null },
    guidelineVersion: null,
    rulesReview: {
      guideline: { kind: 'reviewed_current' },
      writingRules: { kind: 'confirmed_current' },
    },
    writerConstraints: { ok: true, confirmed: null, suggestion: {} as never, suggestedFields: [] },
    appliedConstraints: null,
    visualIdentity: null,
    ...overrides,
  }
}

const renderBook = (data: Partial<BrandBookData> = {}, canEdit = true) =>
  render(<BrandBook data={makeData(data)} canEdit={canEdit} currentUserDisplayName="Andre" />)

describe('the four chapters (R21)', () => {
  it('renders all four, in order', () => {
    const { container } = renderBook()

    const ids = Array.from(container.querySelectorAll('section[id]')).map((s) => s.id)
    expect(ids).toEqual(['voice', 'rules', 'look', 'sound-and-video'])
  })

  it('KTD10: says out loud that the writer does not read Sound & Video', () => {
    renderBook()

    expect(
      screen.getByText(/The writer does not read them/i),
    ).toBeInTheDocument()
  })
})

describe('the deep-link anchor (R26)', () => {
  it('carries #writer-constraints, so the roster nudges resolve', () => {
    // Three live links point at this anchor. Moving the card without it would leave them pointing
    // at nothing, and a dead deep link fails silently — the page just does not scroll.
    const { container } = renderBook()

    const anchor = container.querySelector('#writer-constraints')
    expect(anchor).not.toBeNull()
    expect(anchor?.querySelector('[data-testid="writer-constraints-card"]')).not.toBeNull()
  })
})

describe('staff edit; a non-staff owner reads (R22)', () => {
  it('gives staff the voice EDITOR', () => {
    renderBook({}, true)

    expect(screen.getByTestId('master-lens-editor')).toBeInTheDocument()
    expect(screen.queryByTestId('voice-readonly')).not.toBeInTheDocument()
  })

  it('gives a non-staff owner the same document, read-only', () => {
    // It is THEIR brand document. What they must not be able to do is change what the writer is
    // held to.
    renderBook({}, false)

    expect(screen.queryByTestId('master-lens-editor')).not.toBeInTheDocument()
    expect(screen.getByTestId('voice-readonly')).toHaveTextContent('Warm and direct.')
  })

  it('offers the Basics fields to staff on a LIVE workspace (R21)', () => {
    renderBook({ live: true }, true)

    expect(screen.getByTestId('basics-editor')).toBeInTheDocument()
  })

  it('does not offer them to a non-staff owner', () => {
    renderBook({ live: true }, false)

    expect(screen.queryByTestId('basics-editor')).not.toBeInTheDocument()
  })
})

describe('AE7 — the persisted website logo', () => {
  it('renders in the identity header', () => {
    renderBook({ logoUrl: 'https://client.example/logo.svg' })

    expect(screen.getByTestId('brand-book-logo')).toHaveAttribute(
      'src',
      'https://client.example/logo.svg',
    )
  })

  it('renders nothing where there is no logo — not a broken image', () => {
    renderBook({ logoUrl: null })

    expect(screen.queryByTestId('brand-book-logo')).not.toBeInTheDocument()
  })
})

describe('an empty chapter says so rather than rendering nothing', () => {
  it('the Voice chapter, with no voice guide', () => {
    // A chapter that renders nothing looks like a chapter that failed to load, and the reader
    // cannot tell which.
    renderBook({ masterLens: null })

    expect(screen.getByText(/There is no voice guide yet/i)).toBeInTheDocument()
  })

  it('the Look chapter, with nothing read', () => {
    renderBook({ visualIdentity: null, logoUrl: null })

    expect(screen.getByText(/Nothing read yet/i)).toBeInTheDocument()
  })

  it('the Look chapter renders what IS there when only a logo was found', () => {
    renderBook({ visualIdentity: null, logoUrl: 'https://client.example/logo.svg' })

    expect(screen.queryByText(/Nothing read yet/i)).not.toBeInTheDocument()
  })
})

describe('the regulated identity line', () => {
  it('names the regulator', () => {
    renderBook({ regulated: true, regulatorName: 'DFSA', approverCount: 1 })

    expect(screen.getByText(/Regulated · DFSA/)).toBeInTheDocument()
  })

  it('R28 restated: a regulated client with no approver is told, here too', () => {
    renderBook({ regulated: true, regulatorName: 'DFSA', approverCount: 0 })

    expect(
      screen.getByText(/nothing written for them can be published/i),
    ).toBeInTheDocument()
  })

  it('says nothing about regulators for a client who is not regulated', () => {
    renderBook({ regulated: false })

    expect(screen.queryByText(/Regulated ·/)).not.toBeInTheDocument()
  })
})

describe('R25 — the Download-PDF button is real', () => {
  it('points at the print route', () => {
    renderBook()

    expect(screen.getByRole('link', { name: /download pdf/i })).toHaveAttribute(
      'href',
      `/w/${WS}/brand/print?print=1`,
    )
  })
})
