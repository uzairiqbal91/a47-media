import { VOICE_CLONE_COST } from '@/lib/ai/voice-clones'
import { formatUsageDollars } from '@/lib/usage/prices'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { StudioClonedVoice } from '@/lib/ai/voice-clones'
import { VoiceLibrary } from '../VoiceLibrary'

const play = vi.fn(async () => undefined)
const pause = vi.fn()
const audioInstances: MockAudio[] = []

class MockAudio {
  src: string
  onended: (() => void) | null = null
  onerror: (() => void) | null = null
  play = play
  pause = pause

  constructor(src: string) {
    this.src = src
    audioInstances.push(this)
  }
}

function clone(overrides: Partial<StudioClonedVoice> = {}): StudioClonedVoice {
  return {
    id: 'clone-1', name: 'Maya', status: 'ready', sampleDurationSeconds: 24,
    sampleUrl: 'https://signed.example/maya', creditsCharged: VOICE_CLONE_COST, creditsRefunded: false,
    errorCode: null, errorMessage: null, createdAt: '2026-08-18T00:00:00.000Z',
    ...overrides,
  }
}

function renderLibrary(
  voices: StudioClonedVoice[] = [],
  overrides: Partial<React.ComponentProps<typeof VoiceLibrary>> = {},
) {
  const props: React.ComponentProps<typeof VoiceLibrary> = {
    voices,
    pendingClones: [],
    activeCloneId: null,
    onSelect: vi.fn(),
    onCreate: vi.fn(),
    onChanged: vi.fn(async () => ({ ok: true, voices })),
    ...overrides,
  }
  return { ...render(<VoiceLibrary {...props} />), props }
}

describe('VoiceLibrary', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    audioInstances.length = 0
    vi.stubGlobal('Audio', MockAudio)
    vi.stubGlobal('fetch', vi.fn())
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows the priced first-voice empty state without hiding the rest of the studio', () => {
    renderLibrary([])
    expect(screen.getByRole('button', { name: new RegExp(`create your first voice — \\${formatUsageDollars(VOICE_CLONE_COST)}`, 'i') })).toBeVisible()
    expect(screen.getByText(/10–60 second sample/i)).toBeVisible()
  })

  it('disables clone entry points and links to billing when a known balance is below two', () => {
    renderLibrary([], { availableCredits: 1 })
    expect(screen.getByRole('button', { name: /new clone/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /create your first voice/i })).toBeDisabled()
    expect(screen.getByRole('link', { name: /add extra usage/i })).toHaveAttribute(
      'href',
      '/dashboard/settings?tab=billing',
    )
  })

  it('renders a distinct local creating card', () => {
    renderLibrary([], { pendingClones: [{ id: 'clone-new', name: 'Maya' }] })
    expect(screen.getByText('Maya')).toBeVisible()
    expect(screen.getByText(/preparing your voice.*usually ready in under a minute/i)).toBeVisible()
    expect(screen.queryByRole('button', { name: /select maya/i })).not.toBeInTheDocument()
  })

  it('never allows a registering clone to be selected', () => {
    renderLibrary([clone({ status: 'registering', sampleUrl: null })])
    expect(screen.queryByRole('button', { name: /select maya/i })).not.toBeInTheDocument()
    expect(screen.getByText(/usually ready in under a minute/i)).toBeVisible()
  })

  it('refreshes a pending asynchronous registration without exposing provider details, then selects it only once ready', async () => {
    vi.useFakeTimers()
    const deploying = clone({ status: 'registering', sampleUrl: null, requiresStatusRefresh: true })
    const ready = clone({ status: 'ready', sampleUrl: null, requiresStatusRefresh: false })
    const onChanged = vi.fn()
      .mockResolvedValueOnce({ ok: true, voices: [deploying] })
      .mockResolvedValueOnce({ ok: true, voices: [ready] })
    ;(fetch as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ voice: deploying }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ voice: ready }) })
    const { props } = renderLibrary([deploying], { onChanged })

    await act(async () => { await vi.advanceTimersByTimeAsync(1_000) })

    expect(fetch).toHaveBeenCalledWith('/api/voices/clone-1/refresh', { method: 'POST' })
    expect(JSON.stringify(vi.mocked(fetch).mock.calls)).not.toMatch(/provider[-_ ]?id|audio[-_ ]?path|signed[-_ ]?url/i)
    expect(screen.getByText(/your voice is still being prepared/i)).toBeVisible()
    expect(screen.queryByRole('button', { name: /select maya/i })).not.toBeInTheDocument()

    await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })

    expect(onChanged).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('button', { name: /select maya/i })).toBeVisible()
    expect(props.onSelect).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it.each([
    [true, `\\${formatUsageDollars(VOICE_CLONE_COST)} of usage returned`],
    [false, 'could not be returned automatically'],
  ])('renders only verified refund copy', (creditsRefunded, copy) => {
    // A clone that was charged was charged the clone price — the refund copy renders the ROW's
    // number, so a fixture quoting a price the database never takes would test nothing real.
    renderLibrary([clone({ status: 'failed', sampleUrl: null, creditsCharged: VOICE_CLONE_COST, creditsRefunded, errorCode: 'provider' })])
    expect(screen.getByText(new RegExp(copy, 'i'))).toBeVisible()
  })

  it('uses uncertain-charge copy for credit_indeterminate', () => {
    renderLibrary([clone({ status: 'failed', sampleUrl: null, errorCode: 'credit_indeterminate' })])
    expect(screen.getByText(/checking your usage charge/i)).toBeVisible()
    expect(screen.queryByText(/usage returned/i)).not.toBeInTheDocument()
  })

  it('uses no-charge copy only for a verified zero charge', () => {
    renderLibrary([clone({ status: 'failed', sampleUrl: null, creditsCharged: 0, errorCode: 'validation' })])
    expect(screen.getByText(/no usage was charged/i)).toBeVisible()
  })

  it('selects only a ready clone by its stable record ID', async () => {
    const onSelect = vi.fn()
    renderLibrary([clone()], { onSelect })
    await userEvent.click(screen.getByRole('button', { name: /select maya/i }))
    expect(onSelect).toHaveBeenCalledWith('clone-1')
  })

  it('never renders provider errors, IDs, paths, or transcripts', () => {
    renderLibrary([clone({
      status: 'failed', sampleUrl: null, errorCode: 'provider',
      errorMessage: 'DashScope provider-secret at user/path.wav transcript: private words',
    })])
    expect(document.body.textContent).not.toMatch(/DashScope|provider-secret|path\.wav|private words/i)
  })

  it('renames with PATCH, preserves the signed preview across a null PATCH URL, and keeps the ID', async () => {
    ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({ voice: clone({ name: 'News host', sampleUrl: null }) }),
    })
    renderLibrary([clone()], { activeCloneId: 'clone-1' })

    await userEvent.click(screen.getByRole('button', { name: /more actions for maya/i }))
    await userEvent.click(screen.getByRole('menuitem', { name: /rename/i }))
    const input = screen.getByRole('textbox', { name: /voice name/i })
    await userEvent.clear(input)
    await userEvent.type(input, 'Client draft')
    await userEvent.click(screen.getByRole('button', { name: /save name/i }))

    await waitFor(() => expect(screen.getByText('News host')).toBeVisible())
    expect(fetch).toHaveBeenCalledWith('/api/voices/clone-1', expect.objectContaining({
      method: 'PATCH', body: JSON.stringify({ name: 'Client draft' }),
    }))
    expect(screen.getByRole('button', { name: /select news host/i })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /play news host sample/i })).toBeVisible()
  })

  it('warns deletion is permanent, unlinks workspaces, and does not refund creation credits', async () => {
    renderLibrary([clone()])
    await userEvent.click(screen.getByRole('button', { name: /more actions for maya/i }))
    await userEvent.click(screen.getByRole('menuitem', { name: /delete/i }))
    expect(screen.getByText(/workspace.*unlink/i)).toBeVisible()
    expect(screen.getByText(/does not refund.*\$0\.75 creation charge/i)).toBeVisible()
    expect(screen.getByRole('button', { name: /delete maya permanently/i })).toHaveClass('min-h-[44px]')
  })

  it('removes a deleted clone and reports its stable ID', async () => {
    ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true, status: 200, json: async () => ({ success: true }) })
    const onDeleted = vi.fn()
    renderLibrary([clone()], { onDeleted })
    await userEvent.click(screen.getByRole('button', { name: /more actions for maya/i }))
    await userEvent.click(screen.getByRole('menuitem', { name: /delete/i }))
    await userEvent.click(screen.getByRole('button', { name: /delete maya permanently/i }))
    await waitFor(() => expect(screen.queryByText('Maya')).not.toBeInTheDocument())
    expect(onDeleted).toHaveBeenCalledWith('clone-1')
  })

  it('keeps durable deleting truth and stock fallback after cleanup fails', async () => {
    const onChanged = vi.fn(async () => ({ ok: true, voices: [clone({ status: 'deleting', sampleUrl: null })] }))
    const onDeleteStarted = vi.fn()
    ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false, status: 502, json: async () => ({ error: 'provider path leaked' }),
    })
    renderLibrary([clone()], { activeCloneId: 'clone-1', onChanged, onDeleteStarted })
    await userEvent.click(screen.getByRole('button', { name: /more actions for maya/i }))
    await userEvent.click(screen.getByRole('menuitem', { name: /delete/i }))
    await userEvent.click(screen.getByRole('button', { name: /delete maya permanently/i }))
    await waitFor(() => expect(screen.getByRole('button', { name: /retry cleanup for maya/i })).toBeVisible())
    expect(screen.queryByRole('button', { name: /select maya/i })).not.toBeInTheDocument()
    expect(screen.getByText(/deletion cleanup needs another try/i)).toBeVisible()
    expect(onDeleteStarted).toHaveBeenCalledWith('clone-1')
    expect(onChanged).toHaveBeenCalledTimes(1)
    expect(document.body.textContent).not.toContain('provider path leaked')
  })

  it('retries a failed clone with its display name and a fresh sample flow', async () => {
    const onCreate = vi.fn()
    renderLibrary([clone({ status: 'failed', sampleUrl: null, errorCode: 'validation', creditsCharged: 0 })], { onCreate })
    await userEvent.click(screen.getByRole('button', { name: /try another sample for maya/i }))
    expect(onCreate).toHaveBeenCalledWith('Maya')
  })

  it('plays one preview at a time and cleans up on switch and unmount', async () => {
    const view = renderLibrary([
      clone(),
      clone({ id: 'clone-2', name: 'Rafi', sampleUrl: 'https://signed.example/rafi' }),
    ])
    await userEvent.click(screen.getByRole('button', { name: /play maya sample/i }))
    await userEvent.click(screen.getByRole('button', { name: /play rafi sample/i }))
    expect(play).toHaveBeenCalledTimes(2)
    expect(pause).toHaveBeenCalledTimes(1)
    view.unmount()
    expect(pause).toHaveBeenCalledTimes(2)
  })

  it('ends preview recovery when the signed-URL refresh request fails', async () => {
    const onChanged = vi.fn(async () => ({ ok: false, voices: [] }))
    renderLibrary([clone()], { onChanged })
    await userEvent.click(screen.getByRole('button', { name: /play maya sample/i }))
    act(() => audioInstances[0].onerror?.())
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/select play to try again/i))
    expect(play).toHaveBeenCalledTimes(1)
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('cancels a pending preview refresh when Voiceover becomes inactive', async () => {
    let finishRefresh!: (result: { ok: boolean; voices: StudioClonedVoice[] }) => void
    const onChanged = vi.fn(() => new Promise<{ ok: boolean; voices: StudioClonedVoice[] }>(resolve => { finishRefresh = resolve }))
    const view = renderLibrary([clone()], { onChanged })
    await userEvent.click(screen.getByRole('button', { name: /play maya sample/i }))
    act(() => audioInstances[0].onerror?.())
    expect(onChanged).toHaveBeenCalledOnce()
    view.rerender(<VoiceLibrary {...view.props} active={false} />)
    await act(async () => { finishRefresh({ ok: true, voices: [clone({ sampleUrl: 'https://signed.example/refreshed' })] }) })
    view.rerender(<VoiceLibrary {...view.props} active />)
    expect(play).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: /play maya sample/i })).toBeEnabled()
    expect(screen.queryByText(/refreshing the preview/i)).not.toBeInTheDocument()
  })

  it.each([
    ['the same URL', [clone()]],
    ['a missing URL', [clone({ sampleUrl: null })]],
    ['a missing clone', []],
  ])('ends preview recovery when refresh returns %s', async (_case, refreshedVoices) => {
    const onChanged = vi.fn(async () => ({ ok: true, voices: refreshedVoices }))
    renderLibrary([clone()], { onChanged })
    await userEvent.click(screen.getByRole('button', { name: /play maya sample/i }))
    act(() => audioInstances[0].onerror?.())
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/select play to try again/i))
    expect(play).toHaveBeenCalledTimes(1)
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('allows one automatic replay with a changed URL, then requires explicit retry', async () => {
    const onChanged = vi.fn(async () => ({
      ok: true,
      voices: [clone({ sampleUrl: 'https://signed.example/maya-refreshed' })],
    }))
    renderLibrary([clone()], { onChanged })
    await userEvent.click(screen.getByRole('button', { name: /play maya sample/i }))
    act(() => audioInstances[0].onerror?.())
    await waitFor(() => expect(play).toHaveBeenCalledTimes(2))
    expect(audioInstances[1].src).toBe('https://signed.example/maya-refreshed')
    act(() => audioInstances[1].onerror?.())
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/select play to try again/i))
    expect(onChanged).toHaveBeenCalledTimes(1)
    expect(play).toHaveBeenCalledTimes(2)
    await userEvent.click(screen.getByRole('button', { name: /play maya sample/i }))
    expect(play).toHaveBeenCalledTimes(3)
  })

  it('uses six attempts per cycle, exposes still-working/manual refresh, and stops after unmount', async () => {
    vi.useFakeTimers()
    const onChanged = vi.fn(async () => ({ ok: true, voices: [clone({ status: 'registering', sampleUrl: null })] }))
    const view = renderLibrary([clone({ status: 'registering', sampleUrl: null })], { onChanged })
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000) })
    expect(onChanged).toHaveBeenCalledTimes(6)
    expect(screen.getByText(/still working/i)).toBeVisible()
    expect(screen.getByRole('button', { name: /check maya again/i })).toBeVisible()

    act(() => screen.getByRole('button', { name: /check maya again/i }).click())
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(onChanged).toHaveBeenCalledTimes(7)

    const callsAtUnmount = onChanged.mock.calls.length
    view.unmount()
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
    expect(onChanged).toHaveBeenCalledTimes(callsAtUnmount)
    vi.useRealTimers()
  })

  it('starts another bounded cycle when the page becomes visible after the prior cap', async () => {
    vi.useFakeTimers()
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    const onChanged = vi.fn(async () => ({ ok: false, voices: [] }))
    const view = renderLibrary([], {
      pendingClones: [{ id: 'clone-new', name: 'Maya' }],
      onChanged,
    })
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000) })
    expect(onChanged).toHaveBeenCalledTimes(6)
    expect(document.querySelector('[data-clone-id="clone-new"]')).toHaveTextContent(/still working/i)

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    document.dispatchEvent(new Event('visibilitychange'))
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })

    expect(onChanged).toHaveBeenCalledTimes(7)
    expect(document.querySelector('[data-clone-id="clone-new"]')).toHaveTextContent(/starting voice creation|usually ready/i)
    view.unmount()
    vi.useRealTimers()
  })

  it('keeps the exact optimistic card across list failures and announces its terminal result politely', async () => {
    vi.useFakeTimers()
    const ready = clone({ id: 'clone-new', name: 'Maya', status: 'ready' })
    const onPendingResolved = vi.fn()
    const onChanged = vi.fn()
      .mockResolvedValueOnce({ ok: false, voices: [] })
      .mockResolvedValueOnce({ ok: true, voices: [ready] })
    renderLibrary([], {
      pendingClones: [{ id: 'clone-new', name: 'Maya' }],
      onChanged,
      onPendingResolved,
    })

    await act(async () => { await vi.advanceTimersByTimeAsync(1_000) })
    expect(document.querySelector('[data-clone-id="clone-new"]')).toHaveTextContent(/preparing your voice/i)
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })

    expect(document.querySelector('[data-clone-id="clone-new"]')).toHaveTextContent(/ready to use/i)
    expect(screen.getByRole('status')).toHaveTextContent('“Maya” is ready to use')
    expect(onPendingResolved).toHaveBeenCalledWith(ready)
    const callsAtTerminal = onChanged.mock.calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000) })
    expect(onChanged).toHaveBeenCalledTimes(callsAtTerminal)
    vi.useRealTimers()
  })

  it('coalesces a visibility storm into one poll attempt and one timer', async () => {
    vi.useFakeTimers()
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    const onChanged = vi.fn(async () => ({ ok: true, voices: [clone({ status: 'registering', sampleUrl: null })] }))
    const view = renderLibrary([clone({ status: 'registering', sampleUrl: null })], { onChanged })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(onChanged).not.toHaveBeenCalled()

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    for (let index = 0; index < 12; index += 1) document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    expect(onChanged).toHaveBeenCalledTimes(1)
    view.unmount()
    vi.useRealTimers()
  })

  it('never starts a duplicate poll while the previous refresh is unresolved', async () => {
    vi.useFakeTimers()
    let finishRefresh: (() => void) | undefined
    const onChanged = vi.fn(() => new Promise<{ ok: true; voices: StudioClonedVoice[] }>((resolve) => {
      finishRefresh = () => resolve({ ok: true, voices: [clone({ status: 'registering', sampleUrl: null })] })
    }))
    const view = renderLibrary([clone({ status: 'registering', sampleUrl: null })], { onChanged })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(onChanged).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(onChanged).toHaveBeenCalledTimes(1)
    finishRefresh?.()
    view.unmount()
    vi.useRealTimers()
  })

  it('keeps overlapping ambiguous attempts independent when one resolves and the other retries', async () => {
    vi.useFakeTimers()
    const ready = clone({ id: 'clone-a', name: 'Maya', status: 'ready' })
    const pending = clone({ id: 'clone-b', name: 'Rafi', status: 'registering', sampleUrl: null })
    const onPendingResolved = vi.fn()
    const onChanged = vi.fn(async () => ({ ok: true, voices: [ready, pending] }))
    const view = renderLibrary([], {
      pendingClones: [{ id: 'clone-a', name: 'Maya' }, { id: 'clone-b', name: 'Rafi' }],
      onChanged,
      onPendingResolved,
    })

    expect(document.querySelectorAll('[data-clone-id]')).toHaveLength(2)
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000) })
    expect(onPendingResolved).toHaveBeenCalledWith(ready)
    expect(screen.getByRole('button', { name: /check rafi again/i })).toBeVisible()
    expect(screen.queryByRole('button', { name: /check maya again/i })).not.toBeInTheDocument()

    act(() => screen.getByRole('button', { name: /check rafi again/i }).click())
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(screen.getByRole('button', { name: /select maya/i })).toBeVisible()
    expect(document.querySelector('[data-clone-id="clone-b"]')).toHaveTextContent(/creating|still working/i)
    view.unmount()
    vi.useRealTimers()
  })

  it('keeps every library action at least 44px without desktop shrink overrides', async () => {
    renderLibrary([clone()])
    const actions = [
      screen.getByRole('button', { name: /new clone/i }),
      screen.getByRole('button', { name: /select maya/i }),
      screen.getByRole('button', { name: /play maya sample/i }),
      screen.getByRole('button', { name: /more actions for maya/i }),
    ]
    for (const action of actions) {
      expect(action.className).toMatch(/(?:min-h-\[44px\]|h-11)/)
      expect(action.className).not.toMatch(/lg:(?:min-h-0|h-auto|w-auto)/)
    }
  })

  it('keeps the 320px library, menu, and dialog structurally overflow-safe', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 320 })
    renderLibrary([clone()])
    const section = screen.getByRole('heading', { name: 'My Voices' }).closest('section')
    const card = document.querySelector('article[data-clone-id="clone-1"]')
    expect(section).toHaveClass('min-w-0', 'overflow-x-hidden')
    expect(card).toHaveClass('min-w-0', 'flex-col')
    expect(section?.innerHTML).not.toMatch(/(?:min-w|w)-\[(?!44px)/)

    await userEvent.click(screen.getByRole('button', { name: /more actions for maya/i }))
    expect(screen.getByRole('menuitem', { name: /rename/i })).toHaveClass('min-h-[44px]')
    await userEvent.click(screen.getByRole('menuitem', { name: /rename/i }))
    expect(screen.getByRole('dialog')).toHaveClass('w-full', 'max-w-md')
    expect(screen.getByRole('textbox', { name: /voice name/i })).toHaveClass('min-h-[44px]')
  })

  it('uses the product semantic border token throughout the library', () => {
    renderLibrary([clone()])
    const section = screen.getByRole('heading', { name: 'My Voices' }).closest('section')
    expect(section?.innerHTML).not.toContain('border-editorial-rule')
    expect(document.querySelector('article[data-clone-id="clone-1"]')).toHaveClass('border-border')
  })
})
