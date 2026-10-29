/**
 * ENG-1565 — Start from trending formats (Fish's pick A): the nine carousel formats, tick up to five
 * in order, a sixth refused, untick renumbers, "Suggest 5 for me" fills the rest with the engine's
 * reasons, a format opens with all its slides, and Paint starts a trends round that skips the reading
 * and lands on Customise.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

import { TrendPicker } from '../TrendPicker'
import { CustomiseStep } from '../CustomiseStep'
import { StyleSetWizard } from '../StyleSetWizard'
import { createSampleProvider, sampleTrendLibrary, type SampleStore, type StoredSampleRound } from '@/lib/brand/style-set-generator-sample'
import { styleRoundUsageLabel, type StyleRound } from '@/lib/brand/style-set-generator'
import { styleGenerationActive, type StyleGenerationView, type StyleRoundStartInfo } from '@/lib/brand/style-generation-contract'

const load = () => Promise.resolve(sampleTrendLibrary())
const card = (id: string) => screen.getByTestId(`trend-card-${id}`)
const pickButton = (id: string) => within(card(id)).getAllByRole('button')[0]
const info = (roundsLeftThisWeek: number, blocked: string | null = null): StyleRoundStartInfo => ({
  quote: { usageCents: 265, minutes: 3, roundsLeftThisWeek, resetsAt: '2026-11-02T00:00:00.000Z' },
  blocked,
})

describe('TrendPicker', () => {
  it('ticks up to five in order, refuses a sixth, and renumbers on untick', async () => {
    const onPaint = vi.fn()
    render(<TrendPicker loadTrends={load} busy={false} info={info(2)} onPaint={onPaint} />)
    await screen.findByTestId('trend-picker')
    expect(screen.getAllByTestId(/^trend-card-/)).toHaveLength(9)
    expect(screen.queryByTestId('trend-card-framed-reel')).not.toBeInTheDocument()

    fireEvent.click(pickButton('stat-card'))
    fireEvent.click(pickButton('quote-card'))
    expect(pickButton('quote-card')).toHaveAccessibleName('Quote card, picked 2')
    expect(screen.getByTestId('trend-bar')).toHaveTextContent('2 of 5 picked')
    expect(screen.getByTestId('trend-fill')).toHaveTextContent('We add 3 that suit your brand.')
    expect(screen.getByTestId('trend-suggest')).toHaveTextContent('Fill the rest for me')

    for (const id of ['text-note', 'photo-dump', 'before-after']) fireEvent.click(pickButton(id))
    fireEvent.click(pickButton('seventy-thirty'))
    expect(screen.getByTestId('trend-message')).toHaveTextContent('Five is the most for one round. Untick one to swap it.')
    expect(screen.getByTestId('trend-suggest')).toBeDisabled()

    fireEvent.click(pickButton('stat-card'))
    expect(pickButton('quote-card')).toHaveAccessibleName('Quote card, picked 1')
    expect(screen.getByTestId('trend-bar')).toHaveTextContent('4 of 5 picked')

    expect(screen.getByTestId('trend-paint')).toHaveTextContent('Paint 5 sets')
    expect(screen.getByTestId('trend-price')).toHaveTextContent(`${styleRoundUsageLabel(265)} · about 3 min · 2 of 3 rounds left this week`)
    fireEvent.click(screen.getByTestId('trend-paint'))
    expect(onPaint).toHaveBeenCalledWith(['quote-card', 'text-note', 'photo-dump', 'before-after'])
  })

  it('suggests five with the engine\'s reasons, and opens a format with all its slides', async () => {
    const onPaint = vi.fn()
    render(<TrendPicker loadTrends={load} busy={false} info={info(2)} onPaint={onPaint} />)
    await screen.findByTestId('trend-picker')
    fireEvent.click(screen.getByTestId('trend-suggest'))
    expect(screen.getByTestId('trend-bar')).toHaveTextContent('5 of 5 picked')
    expect(screen.getByTestId('trend-fill')).toHaveTextContent('Ready to paint.')
    expect(screen.getByTestId('trend-why-breaking-banner')).toHaveTextContent('Suggested: Your Breaking stories and sets')

    fireEvent.click(within(card('breaking-banner')).getByRole('button', { name: /See all 3 slides/ }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Breaking banner')).toBeInTheDocument()
    expect(within(dialog).getAllByRole('img')).toHaveLength(3)
    fireEvent.click(within(dialog).getByTestId('trend-dialog-pick'))
    expect(screen.getByTestId('trend-bar')).toHaveTextContent('4 of 5 picked')
  })

  it('ENG-1791: greys Paint out with the reason when the brand has no round left, and while the price is unread', async () => {
    const onPaint = vi.fn()
    const blocked = 'This brand has already made 3 style rounds this week.'
    const { rerender } = render(<TrendPicker loadTrends={load} busy={false} info={null} onPaint={onPaint} />)
    await screen.findByTestId('trend-picker')
    expect(screen.getByTestId('trend-paint')).toBeDisabled()
    expect(screen.queryByTestId('trend-price')).not.toBeInTheDocument()

    rerender(<TrendPicker loadTrends={load} busy={false} info={info(0, blocked)} onPaint={onPaint} />)
    expect(screen.getByTestId('trend-paint')).toBeDisabled()
    expect(screen.getByTestId('trend-blocked')).toHaveTextContent(blocked)
    expect(screen.queryByTestId('trend-fill')).not.toBeInTheDocument()
    expect(screen.queryByTestId('trend-price')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('trend-paint'))
    expect(onPaint).not.toHaveBeenCalled()
  })
})

describe('StyleSetWizard with trending formats', () => {
  it('starts a trends round from Start and goes straight to Customise', async () => {
    let now = 1_000_000
    let stored: StoredSampleRound | null = null
    const store: SampleStore = { read: () => stored, write: (round) => { stored = round } }
    const provider = createSampleProvider(store, { now: () => now })
    const start = vi.spyOn(provider, 'startRound')
    render(<StyleSetWizard workspaceId="00000000-0000-4000-8000-000000000001" providerKind="sample" initialRoundId={null} currentStyleName={null} providerOverride={provider} />)
    fireEvent.click(screen.getByTestId('start-carousel'))
    fireEvent.click(screen.getByTestId('start-from-trends'))
    await screen.findByTestId('trend-picker')
    fireEvent.click(pickButton('numbered-explainer'))
    await waitFor(() => expect(screen.getByTestId('trend-paint')).toBeEnabled())
    fireEvent.click(screen.getByTestId('trend-paint'))
    await waitFor(() => expect(screen.getByTestId('style-set-customise')).toBeInTheDocument())
    expect(start).toHaveBeenCalledWith({ kind: 'image_carousel', mode: 'trends', source: { trendFormatIds: ['numbered-explainer'] } })
    expect(screen.queryByTestId('style-set-reading')).not.toBeInTheDocument()
    now += 1
  })
})

describe('a trends round before its sets exist (review of #2131)', () => {
  it('shows five placeholders and a plain line, not "0 of 0 ready"', () => {
    const round = { id: 'r', status: 'running', stage: 'reading', mode: 'trends', kind: 'image_carousel', eta: null, variations: [] } as unknown as StyleRound
    render(<CustomiseStep round={round} busyLetters={new Set()} onRetry={() => undefined} onPick={() => undefined} />)
    expect(screen.getByText('Getting your 5 sets ready')).toBeInTheDocument()
    expect(screen.queryByText(/0 of 0/)).not.toBeInTheDocument()
    expect(screen.getAllByTestId('set-placeholder')).toHaveLength(5)
  })

  it("tells the Styles tile it is a trends round, so it doesn't say it is reading an example", () => {
    const view = { id: 'r', mode: 'trends', stage: 'reading', eta: null, variations: [] } as unknown as StyleGenerationView
    expect(styleGenerationActive(view)).toMatchObject({ id: 'r', mode: 'trends', stage: 'reading', readyCount: 0, total: 5 })
  })
})
