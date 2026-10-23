/**
 * ENG-1544 — the wizard reads its step from the round: Start with no round, What we read while a
 * round awaits approval, Customise once painting, Save as a dialog over it. Round 2 (23 Oct):
 * Carousel or Reel first, then one row to paste a link or upload; Keep / Don't want rows; named sets.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

import { StyleSetWizard } from '../StyleSetWizard'
import { createSampleProvider, type SampleStore, type StoredSampleRound } from '@/lib/brand/style-set-generator-sample'
import { styleRoundUsageLabel } from '@/lib/brand/style-set-generator'

function sampleProvider(startAt = 1_000_000) {
  let now = startAt
  let stored: StoredSampleRound | null = null
  const store: SampleStore = { read: () => stored, write: (round) => { stored = round } }
  return { provider: createSampleProvider(store, { now: () => now }), advance: (s: number) => { now += s * 1000 } }
}

const WS = '00000000-0000-4000-8000-000000000001'

beforeEach(() => { push.mockClear() })

describe('StyleSetWizard', () => {
  it('starts with one question, Carousel or Reel, and Reel goes to Learn a look on Styles', () => {
    const { provider } = sampleProvider()
    render(<StyleSetWizard workspaceId={WS} providerKind="sample" initialRoundId={null} currentStyleName="Aurum Story" providerOverride={provider} />)
    expect(screen.getByTestId('style-set-steps')).toHaveTextContent('Customise')
    expect(screen.queryByTestId('start-source')).not.toBeInTheDocument()
    expect(screen.getByTestId('start-reel')).toHaveAttribute('href', `/w/${WS}/brand?screen=styles#learn-reels`)
    fireEvent.click(screen.getByTestId('start-carousel'))
    expect(screen.getByTestId('start-source')).toBeInTheDocument()
    expect(screen.getByTestId('start-continue')).toBeDisabled()
  })

  it('reads the example after a link, then paints on the priced button', async () => {
    const { provider, advance } = sampleProvider()
    render(<StyleSetWizard workspaceId={WS} providerKind="sample" initialRoundId={null} currentStyleName={null} providerOverride={provider} />)
    fireEvent.click(screen.getByTestId('start-carousel'))
    fireEvent.change(screen.getByLabelText('Instagram post link'), { target: { value: 'https://instagram.com/p/abc' } })
    fireEvent.click(screen.getByTestId('start-continue'))
    await waitFor(() => expect(screen.getByTestId('style-set-reading-wait')).toBeInTheDocument())
    // The reading lands a moment later; the page polls the round and moves on by itself.
    advance(3)
    await waitFor(() => expect(screen.getByTestId('style-set-reading')).toBeInTheDocument(), { timeout: 4000 })
    expect(screen.getByTestId('reading-keep')).toHaveTextContent('6 of 6')
    expect(screen.getByTestId('reading-leave-out')).toHaveTextContent('6 of 6')
    // Flip one kept row off and one left-out row back in: the counts follow.
    fireEvent.click(within(screen.getByTestId('reading-keep')).getAllByRole('button')[0])
    expect(screen.getByTestId('reading-keep')).toHaveTextContent('5 of 6')
    const paint = screen.getByTestId('reading-paint')
    expect(paint).toHaveTextContent(styleRoundUsageLabel())
    fireEvent.click(paint)
    await waitFor(() => expect(screen.getByTestId('style-set-customise')).toBeInTheDocument())
    expect(screen.getByText('0 of 5 ready')).toBeInTheDocument()
  })

  it('reopens a painting round on Customise, offers Try again on the failed set and Save as a dialog', async () => {
    const { provider, advance } = sampleProvider()
    const { id } = await provider.startRound({ kind: 'image_carousel', mode: 'make_it_mine', source: { referenceSetId: 's1' } })
    advance(3)
    await provider.approveReading(id, { keep: [], leaveOut: [] })
    advance(12)
    render(<StyleSetWizard workspaceId={WS} providerKind="sample" initialRoundId={id} currentStyleName="Aurum Story" providerOverride={provider} />)
    await waitFor(() => expect(screen.getByTestId('style-set-customise')).toBeInTheDocument())
    expect(screen.getByText('1 of 5 ready')).toBeInTheDocument()
    expect(screen.getByTestId('set-E')).toHaveAttribute('data-status', 'failed')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(screen.queryByText('Closest to your example')).not.toBeInTheDocument()
    // The first ready set is open below, named, no letter; its Pick opens the Save dialog with its name.
    expect(screen.getByTestId('customise-deck')).toHaveTextContent('Butter Front')
    expect(screen.getByTestId('customise-deck')).not.toHaveTextContent('A ·')
    fireEvent.click(screen.getByTestId('customise-pick'))
    await waitFor(() => expect(screen.getByTestId('save-dialog')).toBeInTheDocument())
    expect(screen.getByLabelText('Name')).toHaveValue('Butter Front')
    expect(screen.getByText(/Aurum Story stays saved/)).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('save-confirm'))
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/w/${WS}/brand?screen=styles`))
  })
})
