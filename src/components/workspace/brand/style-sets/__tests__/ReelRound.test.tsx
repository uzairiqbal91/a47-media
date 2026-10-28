/**
 * ENG-1563 — the reel generator in New style set (Fish's ENG-1557 pick A): Reel opens 2–6 link
 * rows checked as pasted, "Make 5 sample reels" starts the round, the looks fill in, then the row
 * of five with the open look (player, stills, safe zone, after-render warning), and Select Style
 * saves it as a reel style.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace: vi.fn(), refresh: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

import { StyleSetWizard } from '../StyleSetWizard'
import { createSampleProvider, type SampleStore, type StoredSampleRound } from '@/lib/brand/style-set-generator-sample'
import { createSampleReelProvider, type SampleReelStore, type StoredSampleReelRound } from '@/lib/brand/reel-round-client'
import { toast } from 'sonner'
import { RoundAlreadyRunningError } from '@/lib/brand/style-set-generator'

const WS = '00000000-0000-4000-8000-000000000001'

function setup() {
  let now = 1_000_000
  let picture: StoredSampleRound | null = null
  let reel: StoredSampleReelRound | null = null
  const pictureStore: SampleStore = { read: () => picture, write: (round) => { picture = round } }
  const reelStore: SampleReelStore = { read: () => reel, write: (round) => { reel = round } }
  const clock = { now: () => now }
  const reelProvider = createSampleReelProvider(reelStore, clock)
  const start = vi.spyOn(reelProvider, 'start')
  render(
    <StyleSetWizard
      workspaceId={WS}
      providerKind="sample"
      initialRoundId={null}
      currentStyleName={null}
      providerOverride={createSampleProvider(pictureStore, clock)}
      reelProviderOverride={reelProvider}
    />,
  )
  return { advance: (s: number) => { now += s * 1000 }, start }
}

beforeEach(() => { push.mockClear(); vi.mocked(toast.success).mockClear() })

describe('reel generator', () => {
  it('checks each link as it is pasted and starts with the good ones', async () => {
    const { start } = setup()
    fireEvent.click(screen.getByTestId('start-reel'))
    const startButton = await screen.findByTestId('reel-start-button')
    await waitFor(() => expect(screen.getByTestId('reel-price')).toHaveTextContent('of usage · 9 of 10 rounds left this week'))
    expect(startButton).toBeDisabled()

    fireEvent.change(screen.getByTestId('reel-link-1'), { target: { value: 'https://www.instagram.com/reel/DPx3kQ2gA1b/' } })
    fireEvent.change(screen.getByTestId('reel-link-2'), { target: { value: 'https://youtube.com/shorts/8sHc2Lk1' } })
    expect(screen.getByTestId('reel-link-problem-2')).toHaveTextContent('YouTube links can\'t be read. Use Instagram, TikTok or X.')
    expect(startButton).toBeDisabled()

    fireEvent.click(screen.getByTestId('reel-add-link'))
    fireEvent.change(screen.getByTestId('reel-link-3'), { target: { value: 'https://www.instagram.com/reel/DQ1a9Lmg7Zc/' } })
    expect(startButton).toBeEnabled()
    await act(async () => { fireEvent.click(startButton) })
    expect(start).toHaveBeenCalledWith(['https://www.instagram.com/reel/DPx3kQ2gA1b/', 'https://www.instagram.com/reel/DQ1a9Lmg7Zc/'])
    expect(await screen.findByTestId('reel-making')).toHaveTextContent('Reading your 2 reels')
  })

  it('compares the five looks, shows the safe zone, and saves one as a reel style', async () => {
    const { advance } = setup()
    fireEvent.click(screen.getByTestId('start-reel'))
    await screen.findByTestId('reel-start-button')
    fireEvent.change(screen.getByTestId('reel-link-1'), { target: { value: 'https://www.instagram.com/reel/a/' } })
    fireEvent.change(screen.getByTestId('reel-link-2'), { target: { value: 'https://www.tiktok.com/@a47/video/1' } })
    await waitFor(() => expect(screen.getByTestId('reel-start-button')).toBeEnabled())
    await act(async () => { fireEvent.click(screen.getByTestId('reel-start-button')) })
    expect(await screen.findByTestId('reel-making')).toHaveTextContent('This reel is private, so it was skipped.')

    advance(30)
    const compare = await screen.findByTestId('reel-compare', {}, { timeout: 3000 })
    for (const letter of ['A', 'B', 'C', 'D', 'E']) expect(within(compare).getByTestId(`reel-look-${letter}`)).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('reel-look-D'))
    const open = screen.getByTestId('reel-open-look')
    expect(open).toHaveTextContent('Split Story')
    expect(screen.getByTestId('reel-check-notes')).toHaveTextContent('Wide version: the logo sits on the clip.')
    expect(screen.queryByTestId('reel-safe-overlay')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('reel-safe-zone'))
    expect(screen.getAllByTestId('reel-safe-overlay').length).toBeGreaterThan(0)

    fireEvent.click(screen.getByTestId('reel-select'))
    const dialog = await screen.findByTestId('reel-save-dialog')
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Split Story')
    await act(async () => { fireEvent.click(within(dialog).getByTestId('reel-save-confirm')) })
    expect(toast.success).toHaveBeenCalledWith('Split Story saved as the default for reels.')
    expect(push).toHaveBeenCalledWith(`/w/${WS}/brand?screen=styles`)
  })

  it('opens the reel round already running instead of a dead-end toast (review of #2135)', async () => {
    let reel: StoredSampleReelRound | null = null
    const reelStore: SampleReelStore = { read: () => reel, write: (round) => { reel = round } }
    const reelProvider = createSampleReelProvider(reelStore, { now: () => 1_000_000 })
    // A round this brand already has running, e.g. one whose start answered but whose read failed.
    const running = await reelProvider.start(['https://www.instagram.com/reel/a/', 'https://www.instagram.com/reel/b/'])
    vi.spyOn(reelProvider, 'start').mockRejectedValue(new RoundAlreadyRunningError('A round is already running for this brand.', running.id))
    let picture: StoredSampleRound | null = null
    const pictureStore: SampleStore = { read: () => picture, write: (round) => { picture = round } }
    render(
      <StyleSetWizard
        workspaceId={WS}
        providerKind="sample"
        initialRoundId={null}
        currentStyleName={null}
        providerOverride={createSampleProvider(pictureStore, { now: () => 1_000_000 })}
        reelProviderOverride={reelProvider}
      />,
    )
    fireEvent.click(screen.getByTestId('start-reel'))
    await screen.findByTestId('reel-start-button')
    fireEvent.change(screen.getByTestId('reel-link-1'), { target: { value: 'https://www.instagram.com/reel/c/' } })
    fireEvent.change(screen.getByTestId('reel-link-2'), { target: { value: 'instagram.com/reel/d' } })
    await waitFor(() => expect(screen.getByTestId('reel-start-button')).toBeEnabled())
    await act(async () => { fireEvent.click(screen.getByTestId('reel-start-button')) })
    expect(reelProvider.start).toHaveBeenCalledWith(['https://www.instagram.com/reel/c/', 'https://instagram.com/reel/d'])
    expect(await screen.findByTestId('reel-making')).toBeInTheDocument()
    expect(toast.error).not.toHaveBeenCalled()
  })
})
