/**
 * ENG-1544 — the wizard reads its step from the round: Start with no round, Customise for any round,
 * Save as a dialog over it. Round 2 (23 Oct): Carousel or Reel first, then one row to paste a link or
 * upload; named sets. ENG-1767: Start shows the price and reads and paints in one go; only a round
 * from before, still waiting on its Paint click, shows the old reading form.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

import { StyleSetWizard } from '../StyleSetWizard'
import { createSampleProvider, type SampleStore, type StoredSampleRound } from '@/lib/brand/style-set-generator-sample'
import { RoundAlreadyRunningError, styleRoundUsageLabel, type StyleRound, type StyleRoundVariation, type StyleSetProvider } from '@/lib/brand/style-set-generator'
import { toast } from 'sonner'
import { NO_APPROVED_POST } from '@/lib/brand/style-preview-story'

function sampleProvider(startAt = 1_000_000) {
  let now = startAt
  let stored: StoredSampleRound | null = null
  const store: SampleStore = { read: () => stored, write: (round) => { stored = round } }
  return { provider: createSampleProvider(store, { now: () => now }), advance: (s: number) => { now += s * 1000 } }
}

const WS = '00000000-0000-4000-8000-000000000001'

beforeEach(() => { push.mockClear(); vi.mocked(toast.error).mockClear(); vi.mocked(toast.warning).mockClear() })

const ROUND_ID = '11111111-1111-4111-8111-111111111111'

function apiRound(over: Partial<StyleRound> = {}): StyleRound {
  return {
    id: ROUND_ID,
    kind: 'image_carousel',
    mode: 'make_it_mine',
    status: 'running',
    stage: 'awaiting_approval',
    approved: false,
    error: null,
    reference: null,
    brand: null,
    reading: { keep: [{ id: 'k1', text: 'Logo top-left', checked: true }], leaveOut: [] },
    quote: { usageCents: 260, minutes: 3, roundsLeftThisWeek: 2 },
    eta: null,
    story: null,
    variations: [],
    ...over,
  }
}

function failedSet(letter: StyleRoundVariation['letter'], over: Partial<StyleRoundVariation> = {}): StyleRoundVariation {
  return {
    letter,
    version: 1,
    name: `Set ${letter}`,
    description: '',
    fonts: { heading: 'Inter', body: 'Inter' },
    status: 'failed',
    progress: { done: 0, total: 4 },
    slides: [],
    chargeStatus: null,
    adoptedReferenceSetId: null,
    error: null,
    ...over,
  }
}

function stubProvider(round: StyleRound, over: Partial<StyleSetProvider> = {}): StyleSetProvider {
  return {
    startRound: vi.fn(async () => round),
    readRound: vi.fn(async () => round),
    approveReading: vi.fn(async () => round),
    retryVariation: vi.fn(async () => round),
    adoptVariation: vi.fn(async () => ({ referenceSetId: 'set' })),
    activeRound: vi.fn(async () => null),
    startInfo: vi.fn(async () => ({ quote: { usageCents: 265, minutes: 3, roundsLeftThisWeek: 3, resetsAt: '2026-11-04T15:00:00.000Z' }, blocked: null })),
    cancelRound: vi.fn(async () => undefined),
    listTrends: vi.fn(async () => ({ formats: [], suggested: { formatIds: [], why: {} } })),
    refineVariation: vi.fn(async () => round),
    restoreVariation: vi.fn(async () => round),
    readVariationVersion: vi.fn(async () => round.variations[0]),
    ...over,
  }
}

describe('StyleSetWizard', () => {
  it('starts with one question, Carousel or Reel, and Reel asks for example reel links', () => {
    const { provider } = sampleProvider()
    render(<StyleSetWizard workspaceId={WS} providerKind="sample" initialRoundId={null} currentStyleName="Aurum Story" providerOverride={provider} />)
    expect(screen.getByTestId('style-set-steps')).toHaveTextContent('Customise')
    expect(screen.queryByTestId('start-source')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('start-reel'))
    expect(screen.getByTestId('reel-start')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('start-carousel'))
    expect(screen.getByTestId('start-source')).toBeInTheDocument()
    expect(screen.getByTestId('start-continue')).toBeDisabled()
  })

  it('shows the price before Start, then reads and paints with no stop in between', async () => {
    const { provider, advance } = sampleProvider()
    const startRound = vi.spyOn(provider, 'startRound')
    render(<StyleSetWizard workspaceId={WS} providerKind="sample" initialRoundId={null} currentStyleName={null} providerOverride={provider} />)
    expect(screen.getByTestId('style-set-steps')).not.toHaveTextContent('What we read')
    fireEvent.click(screen.getByTestId('start-carousel'))
    fireEvent.change(screen.getByLabelText('Instagram post link'), { target: { value: 'https://instagram.com/p/abc' } })
    await waitFor(() => expect(screen.getByTestId('start-price')).toHaveTextContent(`${styleRoundUsageLabel()} · about 3 min · 3 of 3 rounds left this week`))
    expect(screen.getByText('Charged when painting starts. A set that fails is refunded.')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('start-continue'))
    await waitFor(() => expect(screen.getByTestId('style-set-customise')).toBeInTheDocument())
    expect(startRound).toHaveBeenCalledWith(expect.objectContaining({ paintAfterReading: true }))
    // Reading: the card sits over the five sets, and says painting comes next.
    expect(screen.getByTestId('style-set-reading-wait')).toHaveTextContent('The five sets start painting as soon as this is done.')
    expect(screen.queryByTestId('style-set-reading')).not.toBeInTheDocument()
    // The reading lands and painting starts by itself; What we kept is there, closed.
    advance(3)
    await waitFor(() => expect(screen.queryByTestId('style-set-reading-wait')).not.toBeInTheDocument(), { timeout: 4000 })
    expect(screen.queryByTestId('reading-paint')).not.toBeInTheDocument()
    expect(screen.getByText('0 of 5 ready')).toBeInTheDocument()
    expect(screen.getByTestId('what-we-kept-toggle')).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(screen.getByTestId('what-we-kept-toggle'))
    expect(screen.getByTestId('what-we-kept')).toHaveTextContent('Kept in every set')
  })

  it('turns Start off and says why when the week\'s rounds are used up', async () => {
    const provider = stubProvider(apiRound(), {
      startInfo: vi.fn(async () => ({ quote: { usageCents: 265, minutes: 3, roundsLeftThisWeek: 0, resetsAt: '2026-11-04T15:00:00.000Z' }, blocked: 'This brand has used its 3 rounds this week. They come back on Wednesday.' })),
    })
    render(<StyleSetWizard workspaceId={WS} providerKind="api" initialRoundId={null} currentStyleName={null} providerOverride={provider} />)
    fireEvent.click(screen.getByTestId('start-carousel'))
    fireEvent.change(screen.getByLabelText('Instagram post link'), { target: { value: 'https://instagram.com/p/abc' } })
    await waitFor(() => expect(screen.getByTestId('start-blocked')).toHaveTextContent('used its 3 rounds this week'))
    expect(screen.getByTestId('start-continue')).toBeDisabled()
    expect(screen.queryByTestId('start-price')).not.toBeInTheDocument()
  })

  it.each(['example', 'trends'] as const)('ENG-2510: with no approved post, says "Approve a post first", links to Approvals and keeps Paint off (%s)', async (from) => {
    const provider = stubProvider(apiRound(), {
      startInfo: vi.fn(async () => ({ quote: { usageCents: 265, minutes: 3, roundsLeftThisWeek: 3, resetsAt: '2026-11-04T15:00:00.000Z' }, blocked: NO_APPROVED_POST, needsApprovedPost: true })),
    })
    render(<StyleSetWizard workspaceId={WS} providerKind="api" initialRoundId={null} currentStyleName={null} providerOverride={provider} />)
    fireEvent.click(screen.getByTestId('start-carousel'))
    if (from === 'trends') {
      fireEvent.click(screen.getByTestId('start-from-trends'))
      await screen.findByTestId('trend-picker')
    } else {
      fireEvent.change(screen.getByLabelText('Instagram post link'), { target: { value: 'https://instagram.com/p/abc' } })
    }
    const note = await screen.findByTestId(from === 'trends' ? 'trend-blocked' : 'start-blocked')
    expect(note).toHaveTextContent('Approve a post first. Style sets are previewed on one of your approved posts.')
    expect(within(note).getByRole('link', { name: 'Go to Approvals' })).toHaveAttribute('href', `/w/${WS}/approvals`)
    expect(screen.getByTestId(from === 'trends' ? 'trend-paint' : 'start-continue')).toBeDisabled()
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

  it('says why a round stopped before painting and offers a new one, instead of spinning', async () => {
    const provider = stubProvider(apiRound({ status: 'failed', stage: 'done', error: 'Save that Instagram post as a style set first, then start from that set.' }))
    render(<StyleSetWizard workspaceId={WS} providerKind="api" initialRoundId={ROUND_ID} currentStyleName={null} providerOverride={provider} />)
    await waitFor(() => expect(screen.getByTestId('style-round-stopped')).toBeInTheDocument())
    expect(screen.getByTestId('style-round-stopped')).toHaveTextContent('Save that Instagram post as a style set first')
    expect(screen.queryByTestId('style-set-customise')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Start a new round' }))
    await waitFor(() => expect(screen.getByTestId('start-carousel')).toBeInTheDocument())
  })

  it('stops a round waiting on approval when the person goes Back', async () => {
    const provider = stubProvider(apiRound())
    render(<StyleSetWizard workspaceId={WS} providerKind="api" initialRoundId={ROUND_ID} currentStyleName={null} providerOverride={provider} />)
    await waitFor(() => expect(screen.getByTestId('style-set-reading')).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    await waitFor(() => expect(provider.cancelRound).toHaveBeenCalledWith(ROUND_ID))
    await waitFor(() => expect(screen.getByTestId('start-carousel')).toBeInTheDocument())
  })

  it('opens the round already running when a start is refused for it', async () => {
    const provider = stubProvider(apiRound(), {
      startRound: vi.fn(async () => { throw new RoundAlreadyRunningError('A style round is already running for this brand.', ROUND_ID) }),
    })
    render(<StyleSetWizard workspaceId={WS} providerKind="api" initialRoundId={null} currentStyleName={null} providerOverride={provider} />)
    fireEvent.click(screen.getByTestId('start-carousel'))
    fireEvent.change(screen.getByLabelText('Instagram post link'), { target: { value: 'https://instagram.com/p/abc' } })
    await waitFor(() => expect(screen.getByTestId('start-continue')).toBeEnabled())
    fireEvent.click(screen.getByTestId('start-continue'))
    await waitFor(() => expect(screen.getByTestId('style-set-reading')).toBeInTheDocument())
    expect(provider.readRound).toHaveBeenCalledWith(ROUND_ID)
    expect(toast.error).toHaveBeenCalledWith('A round is already running for this brand. Opened it.')
  })

  it('writes ?round= with a null history state, so Next keeps it through its next refresh', async () => {
    const replace = vi.spyOn(window.history, 'replaceState')
    const provider = stubProvider(apiRound())
    render(<StyleSetWizard workspaceId={WS} providerKind="api" initialRoundId={null} currentStyleName={null} providerOverride={provider} />)
    fireEvent.click(screen.getByTestId('start-carousel'))
    fireEvent.change(screen.getByLabelText('Instagram post link'), { target: { value: 'https://instagram.com/p/abc' } })
    await waitFor(() => expect(screen.getByTestId('start-continue')).toBeEnabled())
    fireEvent.click(screen.getByTestId('start-continue'))
    await waitFor(() => expect(replace).toHaveBeenCalledWith(null, '', expect.stringContaining('round=')))
    replace.mockRestore()
  })

  it('re-reads the round when approving fails, so the page shows where it stands', async () => {
    const painting = apiRound({ stage: 'painting', approved: true, variations: [failedSet('A', { status: 'painting', chargeStatus: 'held' })] })
    const readRound = vi.fn(async () => apiRound())
    const provider = stubProvider(apiRound(), {
      readRound,
      approveReading: vi.fn(async () => { readRound.mockResolvedValue(painting); throw new Error('This round is not waiting on the reading step.') }),
    })
    render(<StyleSetWizard workspaceId={WS} providerKind="api" initialRoundId={ROUND_ID} currentStyleName={null} providerOverride={provider} />)
    await waitFor(() => expect(screen.getByTestId('reading-paint')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('reading-paint'))
    await waitFor(() => expect(screen.getByTestId('style-set-customise')).toBeInTheDocument())
  })

  it('words a failed set by its charge: refunded can be tried again, a kept charge waits for the team', async () => {
    const round = apiRound({
      status: 'ready',
      stage: 'done',
      variations: [
        failedSet('A', { status: 'ready', chargeStatus: 'settled', slides: [{ role: 'cover', label: 'Cover', url: '/a.jpg' }] }),
        failedSet('B', { chargeStatus: 'refunded' }),
        failedSet('C', { chargeStatus: 'indeterminate', error: 'The paint finished in a way that could not be confirmed, so the hold was kept.' }),
      ],
    })
    render(<StyleSetWizard workspaceId={WS} providerKind="api" initialRoundId={ROUND_ID} currentStyleName={null} providerOverride={stubProvider(round)} />)
    await waitFor(() => expect(screen.getByTestId('style-set-customise')).toBeInTheDocument())
    expect(screen.getByTestId('set-B-reason')).toHaveTextContent('Not charged')
    expect(within(screen.getByTestId('set-B')).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(screen.getByTestId('set-C-reason')).toHaveTextContent('the hold was kept')
    expect(screen.getByTestId('set-C')).toHaveTextContent('checking this set’s charge')
    expect(within(screen.getByTestId('set-C')).queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
  })

  it('saves the set and only warns when its tags did not save', async () => {
    const round = apiRound({
      status: 'ready',
      stage: 'done',
      variations: [failedSet('A', { status: 'ready', chargeStatus: 'settled', slides: [{ role: 'cover', label: 'Cover', url: '/a.jpg' }] })],
    })
    const adoptVariation = vi.fn(async () => ({ referenceSetId: 'set', tagsSaved: false }))
    render(<StyleSetWizard workspaceId={WS} providerKind="api" initialRoundId={ROUND_ID} currentStyleName={null} providerOverride={stubProvider(round, { adoptVariation })} />)
    await waitFor(() => expect(screen.getByTestId('style-set-customise')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('customise-pick'))
    await waitFor(() => expect(screen.getByTestId('save-dialog')).toBeInTheDocument())
    fireEvent.click(screen.getByTestId('save-confirm'))
    await waitFor(() => expect(push).toHaveBeenCalledWith(`/w/${WS}/brand?screen=styles`))
    expect(adoptVariation).toHaveBeenCalled()
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining("The tags didn't save"))
    expect(toast.error).not.toHaveBeenCalled()
  })
})
