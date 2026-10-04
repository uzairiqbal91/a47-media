/**
 * ENG-481 — the Voice screen: staff edit, a non-staff owner reads, and the review is offered only
 * after an edit (ENG-477, the same rule onboarding follows).
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/components/clients/MasterLensCards', () => ({
  MasterLensCards: ({ onSaved }: { onSaved?: (n: unknown) => void }) => (
    <button data-testid="master-lens-editor" onClick={() => onSaved?.({})}>
      save
    </button>
  ),
  MASTER_LENS_SECTIONS: [
    { id: 'Tone & Style', label: 'Tone & Style', group: 'lens' },
    { id: 'Target Audience', label: 'Target Audience', group: 'lens' },
  ],
  lensSectionAnchorId: (id: string) => `lens-section-${id.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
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
  definitiveVersionNumber: 4,
}

describe('staff edit; a non-staff owner reads (R22)', () => {
  it('gives staff the voice EDITOR', () => {
    render(<VoiceScreen workspaceId="ws-1" live canEdit masterLens={LENS} reviewGate="clear" />)
    expect(screen.getByTestId('master-lens-editor')).toBeInTheDocument()
    expect(screen.queryByTestId('voice-readonly')).not.toBeInTheDocument()
  })

  it('gives a non-staff owner the same document, read-only', () => {
    render(<VoiceScreen workspaceId="ws-1" live canEdit={false} masterLens={LENS} reviewGate="clear" />)
    expect(screen.queryByTestId('master-lens-editor')).not.toBeInTheDocument()
    expect(screen.getByTestId('voice-readonly')).toHaveTextContent('Warm and direct.')
    expect(screen.queryByText(/stores a draft/)).toBeNull()
    expect(screen.queryByTestId('lens-review')).toBeNull()
  })
})

describe('the review is offered only after an edit (ENG-477)', () => {
  it('starts hidden and is revealed by a save', () => {
    render(<VoiceScreen workspaceId="ws-1" live canEdit masterLens={LENS} reviewGate="clear" />)
    expect(screen.getByTestId('lens-review')).toHaveAttribute('data-revealed', 'false')
    fireEvent.click(screen.getByTestId('master-lens-editor'))
    expect(screen.getByTestId('lens-review')).toHaveAttribute('data-revealed', 'true')
  })
})

describe('what a save reaches', () => {
  it('says a live client’s save is a draft until the review is applied (ENG-481 round 2)', () => {
    render(<VoiceScreen workspaceId="ws-1" live canEdit masterLens={LENS} reviewGate="clear" />)
    expect(screen.getByText(/stores a draft/)).toBeInTheDocument()
  })

  it('says nothing reaches the writer before go-live', () => {
    render(<VoiceScreen workspaceId="ws-1" live={false} canEdit masterLens={LENS} reviewGate="clear" />)
    expect(screen.getByText(/Nothing reaches the writer until this client goes live/)).toBeInTheDocument()
  })
})

describe('an empty screen says so rather than rendering nothing', () => {
  it('with no voice guide', () => {
    render(<VoiceScreen workspaceId="ws-1" live canEdit masterLens={null} reviewGate={null} />)
    expect(screen.getByText(/There is no voice guide yet/)).toBeInTheDocument()
  })
})

describe('a held draft on a live workspace (ENG-481 round 2)', () => {
  const DRAFT = { ...LENS, versionId: 'v-5', versionNumber: 5, isDefinitive: false, definitiveVersionNumber: 4 }

  it('says what is held and what the writer keeps, and reveals the review without an edit', () => {
    render(<VoiceScreen workspaceId="ws-1" live canEdit masterLens={DRAFT} reviewGate="needs_review" />)
    const block = screen.getByTestId('voice-draft-block')
    expect(block).toHaveTextContent('Version 5 is saved but not in use.')
    expect(block).toHaveTextContent('keep version 4')
    expect(screen.getByTestId('lens-review')).toHaveAttribute('data-revealed', 'true')
  })

  it('is not a draft before go-live', () => {
    render(<VoiceScreen workspaceId="ws-1" live={false} canEdit masterLens={DRAFT} reviewGate="needs_review" />)
    expect(screen.queryByTestId('voice-draft-block')).toBeNull()
  })

  it('"Apply without review" confirms inline, then posts the version it rendered against', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true, status: 'promoted_without_review' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    render(<VoiceScreen workspaceId="ws-1" live canEdit masterLens={DRAFT} reviewGate="clear" />)
    fireEvent.click(screen.getByRole('button', { name: /Apply without review/ }))
    expect(fetchMock).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Apply now/ }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/clients/ws-1/voice-guide/settle')
    expect(JSON.parse(String(init.body))).toEqual({ skipReview: true, versionId: 'v-5' })
    vi.unstubAllGlobals()
  })

  it('offers neither door while a review is running', () => {
    render(<VoiceScreen workspaceId="ws-1" live canEdit masterLens={DRAFT} reviewGate="running" />)
    expect(screen.getByRole('button', { name: /Review in progress/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Apply without review/ })).toBeDisabled()
  })

  it('shows no buttons to a non-staff owner', () => {
    render(<VoiceScreen workspaceId="ws-1" live canEdit={false} masterLens={DRAFT} reviewGate="clear" />)
    expect(screen.getByTestId('voice-draft-block')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Apply without review/ })).toBeNull()
  })
})

describe('the rail lists the guide’s own sections (ENG-481 round 2)', () => {
  it('links every section the editor renders, by the same anchor', () => {
    render(<VoiceScreen workspaceId="ws-1" live canEdit masterLens={LENS} reviewGate="clear" />)
    const nav = screen.getByRole('navigation', { name: 'In this guide' })
    expect(nav).toHaveTextContent('Tone & Style')
    expect(nav.querySelector('a[href="#lens-section-tone-style"]')).not.toBeNull()
  })
})
