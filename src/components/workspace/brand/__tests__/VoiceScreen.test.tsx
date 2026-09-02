/**
 * ENG-481 — the Voice screen: staff edit, a non-staff owner reads, and the review is offered only
 * after an edit (ENG-477, the same rule onboarding follows).
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('@/components/clients/MasterLensCards', () => ({
  MasterLensCards: ({ onSaved }: { onSaved?: (n: unknown) => void }) => (
    <button data-testid="master-lens-editor" onClick={() => onSaved?.({})}>
      save
    </button>
  ),
}))
vi.mock('@/components/clients/LensReviewCard', () => ({
  LensReviewCard: ({ revealed }: { revealed: boolean }) => (
    <div data-testid="lens-review" data-revealed={String(revealed)} />
  ),
}))
vi.mock('@/components/handbook/GuideRenderer', () => ({
  GuideRenderer: ({ markdown }: { markdown: string }) => <pre>{markdown}</pre>,
}))

import { VoiceScreen } from '@/components/workspace/brand/VoiceScreen'

const LENS = {
  lensId: 'lens-1',
  versionId: 'v-4',
  versionNumber: 4,
  markdown: '# Voice\n\nWarm and direct.',
  isDefinitive: true,
}

describe('staff edit; a non-staff owner reads (R22)', () => {
  it('gives staff the voice EDITOR', () => {
    render(<VoiceScreen workspaceId="ws-1" live canEdit masterLens={LENS} />)
    expect(screen.getByTestId('master-lens-editor')).toBeInTheDocument()
    expect(screen.queryByTestId('voice-readonly')).not.toBeInTheDocument()
  })

  it('gives a non-staff owner the same document, read-only', () => {
    render(<VoiceScreen workspaceId="ws-1" live canEdit={false} masterLens={LENS} />)
    expect(screen.queryByTestId('master-lens-editor')).not.toBeInTheDocument()
    expect(screen.getByTestId('voice-readonly')).toHaveTextContent('Warm and direct.')
  })
})

describe('the review is offered only after an edit (ENG-477)', () => {
  it('starts hidden and is revealed by a save', () => {
    render(<VoiceScreen workspaceId="ws-1" live canEdit masterLens={LENS} />)
    expect(screen.getByTestId('lens-review')).toHaveAttribute('data-revealed', 'false')
    fireEvent.click(screen.getByTestId('master-lens-editor'))
    expect(screen.getByTestId('lens-review')).toHaveAttribute('data-revealed', 'true')
  })
})

describe('what a save reaches', () => {
  it('says a live client’s writer gets it straight away', () => {
    render(<VoiceScreen workspaceId="ws-1" live canEdit masterLens={LENS} />)
    expect(screen.getByText(/reaches the writer straight away/)).toBeInTheDocument()
  })

  it('says nothing reaches the writer before go-live', () => {
    render(<VoiceScreen workspaceId="ws-1" live={false} canEdit masterLens={LENS} />)
    expect(screen.getByText(/Nothing reaches the writer until this client goes live/)).toBeInTheDocument()
  })
})

describe('an empty screen says so rather than rendering nothing', () => {
  it('with no voice guide', () => {
    render(<VoiceScreen workspaceId="ws-1" live canEdit masterLens={null} />)
    expect(screen.getByText(/There is no voice guide yet/)).toBeInTheDocument()
  })
})
