vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
/**
 * ENG-303 U7 — AI Videos results-first (R7, R9, R10, R12, R25).
 *
 * `Test expectation`: which branch renders at which width is hook-driven, and only the
 * hook-driven half is assertable — the Verification Contract's testability rule permits
 * exactly that. Column counts, clearance and the absence of horizontal scroll are CSS-only
 * and belong to the viewport sweep.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AiVideoStudio } from '@/components/ai-videos/AiVideoStudio'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import type { AutoVideoPlan } from '@/lib/ai/ai-video-auto-contracts'

// The generator form is 1,300 lines of model-specific controls and is not what this
// suite is about; stub it down to the one thing that matters here — its submit contract.
vi.mock('@/components/ai-videos/VideoGeneratorForm', () => ({
  VideoGeneratorForm: ({
    onSubmit,
    prefillData,
  }: {
    onSubmit: (data: unknown) => Promise<{ accepted: boolean }>
    prefillData?: unknown
  }) => (
    <>
      <output data-testid="manual-prefill">{JSON.stringify(prefillData)}</output>
      <button type="button" onClick={() => onSubmit({ prompt: 'a newsroom', model: 'm', options: {} })}>
        Generate
      </button>
    </>
  ),
}))

vi.mock('@/components/credits/CreditBalanceProvider', () => ({
  useCreditBalance: () => ({ balance: 400, refresh: vi.fn() }),
}))

const toastError = vi.fn()
vi.mock('sonner', () => ({ toast: { error: (...args: unknown[]) => toastError(...args) } }))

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

const processing = {
  id: 'vid-processing',
  status: 'processing',
  prompt: 'A newsroom at dawn',
  model: 'seedance-2-0',
  created_at: new Date('2026-08-14T00:00:00Z').toISOString(),
  options: {},
} as unknown as AiVideoGeneration

beforeEach(() => {
  sessionStorage.clear()
  toastError.mockClear()
  vi.stubGlobal('fetch', vi.fn())
})

const autoPlan: AutoVideoPlan = {
  version: 1, policyVersion: 1, inputFingerprint: 'a'.repeat(64), model: 'wan2.7-t2v',
  operation: 'create', referenceUses: [], settings: { duration: 5, ratio: '16:9', resolution: '720P', audio: 'generated' },
  quantity: 1, estimatedCredits: 40, estimateKind: 'maximum_hold', reasonCode: 'text_generation',
  reason: 'Create a new video from your prompt.', warnings: [], source: 'ai',
}
describe('R7 — the phone branch opens on results, not on the form', () => {
  it('mounts no generator form until Create is tapped', () => {
    setViewport(true)
    render(<AiVideoStudio initialVideos={[processing]} maxConcurrent={2} />)

    expect(screen.getByRole('heading', { name: 'Creations' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Generate' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Create video' })).toBeInTheDocument()
  })

  it('mounts the desktop split-pane form when the hook reports desktop', () => {
    setViewport(false)
    render(<AiVideoStudio initialVideos={[processing]} maxConcurrent={2} />)

    // KTD11 — the point of the hook. A `lg:hidden` here would leave this form mounted on
    // a phone as well, running a second prompt state and a second set of uploads.
    expect(screen.getByRole('button', { name: 'Generate' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Create video' })).not.toBeInTheDocument()
  })
})

describe('R10 — per-card processing state survives the restructure', () => {
  it('still marks a processing video in the phone results list', () => {
    setViewport(true)
    const { container } = render(<AiVideoStudio initialVideos={[processing]} maxConcurrent={2} />)

    expect(container.querySelector('[data-processing]')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Open video: A newsroom at dawn' })).toBeInTheDocument()
  })
})

describe('AE2 / AE6 — what the creation sheet does with a submit result', () => {
  it('closes the sheet and leaves the new job pending on an acceptance', async () => {
    setViewport(true)
    // URL-aware: the POST creates the job, and the per-job GET the studio starts polling
    // with must answer with a video row — answering it with the POST body would overwrite
    // the optimistic pending card with a shape that has no status at all.
    ;(globalThis.fetch as ReturnType<typeof vi.fn>).mockImplementation(
      async (url: string, init?: RequestInit) => {
        if (init?.method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ ids: ['vid-new'] }) }
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ ...processing, id: 'vid-new', prompt: 'a newsroom' }),
        }
      }
    )

    render(<AiVideoStudio initialVideos={[]} maxConcurrent={2} />)

    await userEvent.click(screen.getByRole('button', { name: 'Create video' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Generate' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    // …and the results view already shows it, with no further navigation step.
    expect(screen.getByRole('button', { name: 'Open video: a newsroom' })).toBeInTheDocument()
  })

  it('keeps the sheet open with the reason inside it on a refusal', async () => {
    setViewport(true)
    ;(globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 402,
      json: async () => ({ error: 'Insufficient credits', required: 40 }),
    })

    render(<AiVideoStudio initialVideos={[]} maxConcurrent={2} />)

    await userEvent.click(screen.getByRole('button', { name: 'Create video' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Generate' }))

    const dialog = await screen.findByRole('dialog')
    const alert = await screen.findByRole('alert')
    expect(dialog).toContainElement(alert)
    expect(alert).toHaveTextContent('Not enough usage left')
    expect(alert).toHaveTextContent('This generation needs $0.40 of usage.')
    // The reason is IN the sheet, not floating over it where the keyboard would be.
    expect(toastError).not.toHaveBeenCalled()
  })
})

describe('the submit handler returns a result, not a bare boolean (KTD12)', () => {
  it('hands the desktop caller the same refusal it used to only toast', async () => {
    setViewport(false)
    ;(globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 402,
      json: async () => ({ error: 'Insufficient credits', required: 40 }),
    })

    render(<AiVideoStudio initialVideos={[]} maxConcurrent={2} />)
    await userEvent.click(screen.getByRole('button', { name: 'Generate' }))

    // Desktop has no sheet to render into, so the toast is unchanged — including its
    // second line, which is why the refusal carries `detail` and not one flattened string.
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith('Not enough usage left', {
        description: 'This generation needs $0.40 of usage.',
      })
    )
  })
})

describe('the empty state no longer points at a panel this conversion removed', () => {
  it('says nothing about a panel on the left', () => {
    setViewport(true)
    render(<AiVideoStudio initialVideos={[]} maxConcurrent={2} />)

    const empty = screen.getByText(/Your creations will appear here/)
    expect(within(empty).queryByText(/panel on the left/i)).not.toBeInTheDocument()
    expect(empty.textContent).not.toMatch(/panel on the left/i)
  })
})


it('reopens the phone form for each new saved Recreate after dismissing it', async () => {
  setViewport(true)
  const { rerender } = render(<AiVideoStudio initialVideos={[]} maxConcurrent={2} initialRecreation={{ kind: 'video', id: 'first-video', ownerId: 'owner', draft: { mode: 'video', prompt: 'First saved choice', model: 'seedance-2-0' } }} />)
  expect(await screen.findByRole('dialog')).toBeVisible()
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  rerender(<AiVideoStudio initialVideos={[]} maxConcurrent={2} initialRecreation={{ kind: 'video', id: 'second-video', ownerId: 'owner', draft: { mode: 'video', prompt: 'Second saved choice', model: 'seedance-2-0' } }} />)
  expect(await screen.findByRole('dialog')).toBeVisible()
  expect(screen.getByTestId('manual-prefill')).toHaveTextContent('Second saved choice')
  expect(fetch).not.toHaveBeenCalled()
})
