import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { refresh, toastError } = vi.hoisted(() => ({ refresh: vi.fn(), toastError: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
vi.mock('sonner', () => ({ toast: { error: toastError } }))
import { HowItWorksDialog } from '../HowItWorksDialog'

const fetchMock = vi.fn()
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockResolvedValue({ ok: true })
})

function show() {
  return render(<><section id="dashboard-home" tabIndex={-1}>Home</section><HowItWorksDialog /></>)
}

describe('HowItWorksDialog', () => {
  it.each(['Start creating', 'Close', 'Escape', 'outside', 'Library'])('closes and saves on %s without waiting for the request', async (method) => {
    let resolve!: (value: { ok: boolean }) => void
    fetchMock.mockReturnValue(new Promise((done) => { resolve = done }))
    show()
    const user = userEvent.setup()
    const dialog = screen.getByRole('dialog', { name: 'How it works' })
    expect(dialog).toHaveAccessibleDescription('Make your first creation in four simple steps.')
    if (method === 'Start creating') {
      for (let i = 0; i < 3; i++) await user.click(screen.getByRole('button', { name: 'Next' }))
      await user.click(screen.getByRole('button', { name: 'Start creating' }))
    } else if (method === 'Escape') await user.keyboard('{Escape}')
    else if (method === 'outside') {
      await user.pointer({ target: document.querySelector('[data-state="open"][aria-hidden="true"]')!, keys: '[MouseLeft]' })
    } else if (method === 'Library') {
      if (method === 'Library') await user.click(screen.getByRole('button', { name: /Step 3:/ }))
      const link = screen.getByRole('link', { name: method })
      link.addEventListener('click', (event) => event.preventDefault())
      await user.click(link)
    } else await user.click(screen.getByRole('button', { name: method }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/api/dashboard/how-it-works/dismiss', { method: 'POST', keepalive: true })
    expect(refresh).not.toHaveBeenCalled()
    if (!['Library'].includes(method)) expect(document.getElementById('dashboard-home')).toHaveFocus()
    await act(async () => resolve({ ok: true }))
    expect(refresh).toHaveBeenCalledOnce()
  })

  it.each(['http', 'network'])('explains %s failure and offers retry without reopening', async (failure) => {
    if (failure === 'http') fetchMock.mockResolvedValueOnce({ ok: false })
    else fetchMock.mockRejectedValueOnce(new Error('offline'))
    show()
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(
      "We couldn't save your choice. This guide may appear again.",
      expect.objectContaining({ action: expect.objectContaining({ label: 'Retry' }) }),
    ))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(refresh).not.toHaveBeenCalled()
    await act(async () => toastError.mock.calls[0][1].action.onClick())
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(refresh).toHaveBeenCalledOnce()
  })

  it('navigates manually without saving dismissal and supports animation controls', async () => {
    show()
    const user = userEvent.setup()
    expect(screen.getByRole('button', { name: /Step 1:/ })).toHaveAttribute('aria-current', 'step')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByRole('button', { name: /Step 2:/ })).toHaveAttribute('aria-current', 'step')
    await user.click(screen.getByRole('button', { name: 'Pause animation' }))
    expect(screen.getByRole('button', { name: 'Play animation' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Replay animation' }))
    expect(screen.getByRole('button', { name: 'Pause animation' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('button', { name: /Step 1:/ })).toHaveAttribute('aria-current', 'step')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('does not advance or dismiss when the demonstration loops', () => {
    vi.useFakeTimers()
    const view = show()
    try {
      act(() => vi.advanceTimersByTime(16_000))
      expect(screen.getByRole('button', { name: /Step 1:/ })).toHaveAttribute('aria-current', 'step')
      expect(fetchMock).not.toHaveBeenCalled()
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })

  it('does not offer to reopen onboarding from the Help Center', () => {
    show()
    expect(screen.queryByRole('link', { name: 'Help Center' })).not.toBeInTheDocument()
    expect(screen.queryByText(/reopen this guide/i)).not.toBeInTheDocument()
  })

  it('keeps reduced-motion examples static', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as MediaQueryList)
    try {
      show()
      expect(screen.getByRole('button', { name: 'Play animation' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Replay animation' })).toBeDisabled()
    } finally { vi.restoreAllMocks() }
  })

  it('keeps keyboard focus inside the dialog while open', async () => {
    show()
    const user = userEvent.setup()
    for (let i = 0; i < 10; i++) {
      await user.tab()
      expect(screen.getByRole('dialog')).toContainElement(document.activeElement as HTMLElement)
    }
  })

  it('restores Home focus when a step link opens in another tab', async () => {
    show()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /Step 3:/ }))
    const link = screen.getByRole('link', { name: 'Library' })
    link.addEventListener('click', (event) => event.preventDefault())
    await user.keyboard('{Control>}')
    await user.click(link)
    await user.keyboard('{/Control}')
    expect(document.getElementById('dashboard-home')).toHaveFocus()
  })
})
