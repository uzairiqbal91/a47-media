import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import { cameraPhrase } from '@/lib/ai/seedance-prompt-kit'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { info: vi.fn(), error: vi.fn(), success: vi.fn() } }))
vi.mock('@/components/credits/CreditBalanceProvider', () => ({ useCreditBalance: () => ({ balance: 100 }) }))
vi.mock('@/hooks/useIsPhoneViewport', () => ({ useIsPhoneViewport: () => false }))
vi.mock('@/components/shared/FloatingProcessingIndicator', () => ({ FloatingProcessingIndicator: () => null }))
vi.mock('@/components/shared/VideoPreviewDialog', () => ({
  VideoPreviewDialog: ({ item }: { item: { title?: string; prompt?: string } }) => <div role="dialog" aria-label="Video preview">{item.prompt}</div>,
}))
// One move with a finished clip, the rest still on their stills.
vi.mock('@/lib/studio/camera-previews', () => ({
  cameraPreview: (key: string) => ({
    still: `/studio/camera/${key}.jpg`,
    animated: key === 'crane_up' ? '/studio/camera/crane_up.webp' : null,
  }),
}))

import { AiVideoStudio } from './AiVideoStudio'
import { VIDEO_TEMPLATES } from './NewDirectionVideoStage'

const completed: AiVideoGeneration = {
  id: 'video-1', publisher_id: 'user-1', prompt: 'A lighthouse at dawn', model: 'seedance-2-0',
  options: { duration: 5, resolution: '1080p' }, status: 'completed', video_url: 'https://media.example/lighthouse.mp4',
  credit_cost: 10, credits_refunded: false, storage_provider: 'supabase',
  created_at: '2026-09-28T00:00:00Z', updated_at: '2026-09-28T00:00:00Z',
}

function renderStudio(initialVideos: AiVideoGeneration[] = []) {
  return render(<AiVideoStudio newDirection initialVideos={initialVideos} maxConcurrent={2} />)
}

const prompt = () => screen.getByRole('textbox', { name: 'Describe your video' })
const cameraGroup = () => screen.getByRole('radiogroup', { name: 'Camera' })

describe('AiVideoStudio · Creator New Direction', () => {
  it('does not offer product-link or UGC starts on AI Videos', () => {
    const { unmount } = renderStudio()
    expect(screen.queryByRole('link', { name: 'Power Studio' })).not.toBeInTheDocument()
    expect(screen.queryByText(/product link/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Start from a product link' })).not.toBeInTheDocument()
    unmount()

    render(<AiVideoStudio initialVideos={[]} maxConcurrent={2} />)
    expect(screen.queryByRole('link', { name: 'Power Studio' })).not.toBeInTheDocument()
    expect(screen.queryByText(/product link/i)).not.toBeInTheDocument()
  })

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

  it('opens the camera picker on the stage and writes the picked move into the prompt', async () => {
    const user = userEvent.setup()
    renderStudio()
    await user.type(prompt(), 'Red dunes at sunset.')
    expect(within(cameraGroup()).getByRole('radio', { name: 'Static' })).toHaveAttribute('aria-checked', 'true')

    await user.click(within(cameraGroup()).getByRole('radio', { name: 'Move' }))
    const stage = screen.getByRole('region', { name: 'Video creations library' })
    const picker = within(stage).getByRole('dialog', { name: 'Camera movement' })
    const tiles = within(picker).getAllByRole('radio')
    expect(tiles).toHaveLength(12)
    expect(tiles[0]).toHaveFocus()

    await user.click(within(picker).getByRole('radio', { name: 'Drone push-in' }))
    expect(screen.queryByRole('dialog', { name: 'Camera movement' })).not.toBeInTheDocument()
    expect(prompt()).toHaveValue(`Red dunes at sunset. Camera: ${cameraPhrase('drone_push_in')}.`)
    const move = within(cameraGroup()).getByRole('radio', { name: 'Move · Drone push-in' })
    expect(move).toHaveAttribute('aria-checked', 'true')
    await waitFor(() => expect(move).toHaveFocus())

    // Reopening shows the pick.
    await user.click(move)
    expect(within(screen.getByRole('dialog', { name: 'Camera movement' })).getByRole('radio', { name: 'Drone push-in' }))
      .toHaveAttribute('aria-checked', 'true')
  })

  it('closes on Esc without a pick: Camera stays Static and the prompt is untouched', async () => {
    const user = userEvent.setup()
    renderStudio()
    await user.type(prompt(), 'A chef plates a dish.')
    await user.click(within(cameraGroup()).getByRole('radio', { name: 'Move' }))
    expect(within(cameraGroup()).getByRole('radio', { name: 'Move' })).toHaveAttribute('aria-checked', 'true')

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Camera movement' })).not.toBeInTheDocument()
    expect(within(cameraGroup()).getByRole('radio', { name: 'Static' })).toHaveAttribute('aria-checked', 'true')
    expect(prompt()).toHaveValue('A chef plates a dish.')
    await waitFor(() => expect(within(cameraGroup()).getByRole('radio', { name: 'Move' })).toHaveFocus())
  })

  it('loops a tile only when its clip exists, and only without reduced motion', async () => {
    const user = userEvent.setup()
    renderStudio()
    await user.click(within(cameraGroup()).getByRole('radio', { name: 'Move' }))
    const picker = screen.getByRole('dialog', { name: 'Camera movement' })

    const withClip = within(picker).getByRole('radio', { name: 'Crane up' })
    const source = withClip.querySelector('picture source')
    expect(source).toHaveAttribute('srcset', '/studio/camera/crane_up.webp')
    expect(source).toHaveAttribute('media', '(prefers-reduced-motion: no-preference)')
    expect(withClip.querySelector('img')).toHaveAttribute('src', '/studio/camera/crane_up.jpg')

    const stillOnly = within(picker).getByRole('radio', { name: 'Whip pan' })
    expect(stillOnly.querySelector('picture source')).toBeNull()
    expect(stillOnly.querySelector('img')).toHaveAttribute('src', '/studio/camera/whip_pan.jpg')
  })

  it('fills the prompt from a template without generating, and Undo puts it back', async () => {
    const user = userEvent.setup()
    renderStudio()
    const stage = screen.getByRole('region', { name: 'Video creations library' })
    expect(within(stage).getByRole('heading', { level: 1, name: 'Video Studio' })).toBeInTheDocument()
    await user.type(prompt(), 'My own idea')

    const template = VIDEO_TEMPLATES[0]
    await user.click(within(stage).getByRole('button', { name: `Open template: ${template.title}` }))
    const preview = screen.getByRole('dialog', { name: template.title })
    expect(within(preview).getByText(template.prompt)).toBeInTheDocument()

    await user.click(within(preview).getByRole('button', { name: 'Use template' }))
    expect(prompt()).toHaveValue(template.prompt)
    // The stage's own polite region (ENG-1307: "… is ready") is a second status; find the banner by its text.
    expect(screen.getAllByRole('status').find(region => region.textContent?.includes('Template applied'))).toHaveTextContent(`Template applied: ${template.title}`)
    expect(fetch).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(prompt()).toHaveValue('My own idea')
    expect(screen.queryByText(`Template applied: ${template.title}`)).not.toBeInTheDocument()
  })

  it('recreates a template directly and preserves Undo without generating', async () => {
    const user = userEvent.setup()
    renderStudio()
    await user.type(prompt(), 'My original idea')
    const template = VIDEO_TEMPLATES[0]

    await user.click(screen.getByRole('button', { name: `Recreate ${template.title}` }))

    expect(screen.queryByRole('dialog', { name: template.title })).not.toBeInTheDocument()
    expect(prompt()).toHaveValue(template.prompt)
    expect(fetch).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(prompt()).toHaveValue('My original idea')
  })

  it('undo drops a camera pick made after the template, so Generate does not send it', async () => {
    const user = userEvent.setup()
    renderStudio()
    await user.type(prompt(), 'My own idea')
    const template = VIDEO_TEMPLATES[0]
    await user.click(screen.getByRole('button', { name: `Open template: ${template.title}` }))
    await user.click(screen.getByRole('button', { name: 'Use template' }))

    await user.click(within(cameraGroup()).getByRole('radio', { name: 'Move' }))
    await user.click(screen.getByRole('radio', { name: 'Drone push-in' }))
    expect(prompt()).toHaveValue(`${template.prompt} Camera: ${cameraPhrase('drone_push_in')}.`)

    await user.click(screen.getByRole('button', { name: 'Undo' }))
    expect(prompt()).toHaveValue('My own idea')
    expect(within(cameraGroup()).getByRole('radio', { name: 'Static' })).toHaveAttribute('aria-checked', 'true')
  })

  it('searches the template library by title and prompt', async () => {
    const user = userEvent.setup()
    renderStudio()
    await user.click(screen.getByRole('tab', { name: 'Template Library' }))
    const library = screen.getByRole('list', { name: 'Template library' })
    expect(within(library).getAllByRole('listitem')).toHaveLength(VIDEO_TEMPLATES.length)

    await user.type(screen.getByRole('searchbox', { name: 'Search video templates' }), 'café')
    const filtered = screen.getByRole('list', { name: 'Template library' })
    expect(within(filtered).getAllByRole('listitem')).toHaveLength(1)
    expect(within(filtered).getByRole('button', { name: 'Open template: Lifestyle' })).toBeInTheDocument()
  })

  it('keeps checking a hidden video until the tab is shown, and slows down once the row is 10 minutes old', async () => {
    vi.useFakeTimers()
    const visibility = { state: 'hidden' as DocumentVisibilityState }
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility.state })
    const processing: AiVideoGeneration = {
      ...completed,
      id: 'video-live',
      status: 'processing',
      video_url: null,
      created_at: new Date(Date.now() - 11 * 60_000).toISOString(),
    }
    const fetcher = vi.fn(async () => new Response(JSON.stringify(processing), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', fetcher)
    try {
      renderStudio([processing])
      expect(screen.getByRole('progressbar', { name: 'Generating A lighthouse at dawn' })).toBeInTheDocument()

      await act(async () => { await vi.advanceTimersByTimeAsync(31 * 60_000) })
      expect(fetcher).not.toHaveBeenCalled()
      expect(screen.getByRole('progressbar', { name: 'Generating A lighthouse at dawn' })).toBeInTheDocument()

      visibility.state = 'visible'
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
      expect(fetcher).toHaveBeenCalledTimes(1)

      await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
      expect(fetcher).toHaveBeenCalledTimes(1)
      await act(async () => { await vi.advanceTimersByTimeAsync(20_000) })
      expect(fetcher).toHaveBeenCalledTimes(2)
    } finally {
      Reflect.deleteProperty(document, 'visibilityState')
      vi.useRealTimers()
    }
  })

  it('lists creations as cards that open the video preview', async () => {
    const user = userEvent.setup()
    renderStudio([completed])
    const card = screen.getByRole('button', { name: 'Preview A lighthouse at dawn' })
    expect(card).toHaveAttribute('data-media-key', 'video:video-1')
    expect(card.closest('article')).toHaveTextContent('Seedance 2.0 · 5 s · 1080p')

    await user.click(card)
    expect(screen.getByRole('dialog', { name: 'Video preview' })).toHaveTextContent('A lighthouse at dawn')
  })

  it('labels a cancelled video Cancelled, not "Didn’t work" (ENG-1308)', async () => {
    renderStudio([{ ...completed, id: 'video-2', status: 'cancelled', video_url: null, credits_refunded: true }])
    expect(await screen.findByText('Cancelled')).toBeInTheDocument()
    expect(screen.getByText('Credits returned')).toBeInTheDocument()
    expect(screen.queryByText('Didn’t work')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: `Open ${completed.prompt}, cancelled` })).toBeInTheDocument()
  })

  it('shows list view as compact rows with no video files (ENG-1311)', async () => {
    const user = userEvent.setup()
    renderStudio([completed])
    await user.click(await screen.findByRole('radio', { name: 'List view' }))
    const list = screen.getByRole('list', { name: 'Creations' })
    expect(list.querySelector('video, img')).toBeNull()
    expect(within(list).getByText('Seedance 2.0 · 5 s · 1080p')).toBeInTheDocument()
    expect(within(list).getByRole('button', { name: `Download ${completed.prompt}` })).toBeInTheDocument()
    await user.click(within(list).getByRole('button', { name: new RegExp(`^${completed.prompt}`) }))
    expect(screen.getByRole('dialog', { name: 'Video preview' })).toHaveTextContent(completed.prompt)
  })
})
