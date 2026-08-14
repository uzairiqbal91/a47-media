/**
 * ENG-303 U12 / U13 — the Story Studio and Reels hand-offs (R13, R14, R15, R24, AE3).
 *
 * KD3: on a phone these two are watch-and-manage; their editors stay on desktop. The
 * load-bearing assertion is that the wizard, the canvas and the reel builder do not MOUNT
 * — a Tailwind `lg:hidden` would leave all three running behind `display:none`, which is
 * exactly what KTD11 exists to prevent.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StoryStudioWorkspace } from '@/components/story-studio/StoryStudioWorkspace'
import { ReelsSurface } from '@/components/reels/ReelsSurface'
import { ReelBuilderEntry } from '@/components/reels/ReelBuilderEntry'
import { DesktopHandoffScreen } from '@/components/dashboard/DesktopHandoffScreen'

const wizardMounted = vi.fn()
const canvasMounted = vi.fn()
const builderMounted = vi.fn()

vi.mock('@/components/story-studio/StoryWizard', () => ({
  StoryWizard: () => {
    wizardMounted()
    return <div data-testid="story-wizard" />
  },
}))
vi.mock('@/components/story-studio/canvas/StoryCanvasContainer', () => ({
  StoryCanvasContainer: () => {
    canvasMounted()
    return <div data-testid="story-canvas" />
  },
}))
vi.mock('@/components/reels/ReelStudio', () => ({
  ReelStudio: () => {
    builderMounted()
    return <div data-testid="reel-builder" />
  },
}))

const replace = vi.fn()
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push: vi.fn() }),
  usePathname: () => '/dashboard/reels/new',
}))

const realMatchMedia = window.matchMedia

function setViewport(isPhone: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: isPhone,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
}

const workspaceProps = {
  project: {
    id: 'proj-1',
    name: 'Night Shift',
    genre: 'fictional_drama' as const,
    visual_style: null,
    aspect_ratio: '9:16',
    narration_voice: null,
    idea_text: 'A newsroom at 3am.',
  },
  episode: { id: 'ep-1', current_step: 'idea' as const, beat_sheet: null, brief: null, positions: null },
  initialScenes: [],
  initialReferences: [],
  initialShots: [],
  shotRefs: [],
}

beforeEach(() => {
  wizardMounted.mockClear()
  canvasMounted.mockClear()
  builderMounted.mockClear()
  replace.mockClear()
})

afterEach(() => {
  window.matchMedia = realMatchMedia
})

describe('AE3 — Story Studio hand-off', () => {
  it('renders the hand-off and mounts neither the wizard nor the canvas at phone widths', () => {
    setViewport(true)
    render(<StoryStudioWorkspace {...workspaceProps} />)

    expect(screen.getByText('Story editing needs a bigger screen')).toBeInTheDocument()
    expect(wizardMounted).not.toHaveBeenCalled()
    expect(canvasMounted).not.toHaveBeenCalled()
    expect(screen.queryByTestId('story-wizard')).not.toBeInTheDocument()
    expect(screen.queryByTestId('story-canvas')).not.toBeInTheDocument()
  })

  it('names the deferred action and offers a copy-link control', () => {
    setViewport(true)
    render(<StoryStudioWorkspace {...workspaceProps} />)

    expect(screen.getByText(/Night Shift/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /copy link to this project/i })).toBeInTheDocument()
  })

  it('renders the workspace as it does today when the hook reports desktop', () => {
    setViewport(false)
    render(<StoryStudioWorkspace {...workspaceProps} />)

    expect(screen.getByTestId('story-wizard')).toBeInTheDocument()
    expect(screen.queryByText('Story editing needs a bigger screen')).not.toBeInTheDocument()
  })
})

describe('AE3 — Reels hand-off and list split (R24)', () => {
  it('renders the list without the builder mounting at phone widths', async () => {
    setViewport(true)
    render(<ReelsSurface presets={[]} voices={[]} initialReels={[]} />)

    expect(screen.getByText('UGC Reels')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /new reel/i })).toHaveAttribute(
      'href',
      '/dashboard/reels/new'
    )
    expect(builderMounted).not.toHaveBeenCalled()
    expect(screen.queryByTestId('reel-builder')).not.toBeInTheDocument()
  })

  it('renders the studio — list and builder — when the hook reports desktop', async () => {
    setViewport(false)
    render(<ReelsSurface presets={[]} voices={[]} initialReels={[]} />)

    await waitFor(() => expect(screen.getByTestId('reel-builder')).toBeInTheDocument())
  })

  it('hands off at the builder route on a phone, and the builder does not mount', () => {
    setViewport(true)
    render(<ReelBuilderEntry />)

    expect(screen.getByText('Building a reel needs a computer')).toBeInTheDocument()
    expect(builderMounted).not.toHaveBeenCalled()
    expect(replace).not.toHaveBeenCalled()
  })

  it("names the local-machine requirement rather than reusing Story Studio's wording", () => {
    setViewport(true)
    const { container } = render(<ReelBuilderEntry />)

    // KTD6 — "get a bigger screen" would be a lie here: the stitch runs on the user's
    // own machine with ffmpeg and no server render exists.
    expect(container.textContent).toMatch(/ffmpeg/i)
    expect(container.textContent).toMatch(/your own machine/i)
    expect(container.textContent).not.toMatch(/six-step wizard/i)
  })

  it('sends a desktop visitor back to the studio route', async () => {
    setViewport(false)
    render(<ReelBuilderEntry />)

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/dashboard/reels'))
  })
})

describe('R15 — the hand-off screen confirms its copy', () => {
  it('reports success visibly and to assistive tech', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })

    render(
      <DesktopHandoffScreen
        title="Editing needs a bigger screen"
        body="Copy the link."
        resumeHref="/dashboard/story-studio/proj-1"
      />
    )

    await userEvent.click(screen.getByRole('button', { name: /copy link/i }))

    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining('/dashboard/story-studio/proj-1')
    )
    expect(await screen.findByRole('button', { name: /link copied/i })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(/copied/i)
  })

  it('says so when the clipboard is unreachable rather than claiming success', async () => {
    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    })

    render(
      <DesktopHandoffScreen
        title="Editing needs a bigger screen"
        body="Copy the link."
        resumeHref="/dashboard/reels"
      />
    )

    await userEvent.click(screen.getByRole('button', { name: /copy link/i }))

    expect(await screen.findByText(/could not reach the clipboard/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /link copied/i })).not.toBeInTheDocument()
  })
})
