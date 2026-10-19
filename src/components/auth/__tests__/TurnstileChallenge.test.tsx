import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TurnstileChallenge } from '../TurnstileChallenge'

const api = { render: vi.fn(), remove: vi.fn(), reset: vi.fn() }
let callbacks: Record<string, unknown>

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_TURNSTILE_ENABLED', 'true')
  vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'public-test-key')
  callbacks = {}
  api.render.mockImplementation((_element, options) => { callbacks = options; return 'widget-1' })
  Object.assign(window, { turnstile: api })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  document.getElementById('a47-turnstile-script')?.remove()
})

describe('Turnstile challenge', () => {
  it('renders in the background and sends the token to the form', async () => {
    const onToken = vi.fn()
    render(<TurnstileChallenge action="signup" onToken={onToken} resetKey={0} />)
    await waitFor(() => expect(api.render).toHaveBeenCalled())
    expect(callbacks).toMatchObject({ appearance: 'interaction-only', execution: 'render', action: 'signup' })
    expect(screen.getByRole('status')).toHaveTextContent('Checking your browser')
    act(() => (callbacks.callback as (token: string) => void)('proof'))
    expect(onToken).toHaveBeenLastCalledWith('proof')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('clears and refreshes expired tokens', async () => {
    const onToken = vi.fn()
    render(<TurnstileChallenge action="signup" onToken={onToken} resetKey={0} />)
    await waitFor(() => expect(api.render).toHaveBeenCalled())
    act(() => (callbacks.callback as (token: string) => void)('proof'))
    act(() => (callbacks['expired-callback'] as () => void)())
    expect(onToken).toHaveBeenLastCalledWith(null)
    expect(api.reset).toHaveBeenCalledWith('widget-1')
  })

  it('recreates a consumed challenge and cleans up on unmount', async () => {
    const onToken = vi.fn()
    const view = render(<TurnstileChallenge action="login" onToken={onToken} resetKey={0} />)
    await waitFor(() => expect(api.render).toHaveBeenCalledTimes(1))
    view.rerender(<TurnstileChallenge action="login" onToken={onToken} resetKey={1} />)
    await waitFor(() => expect(api.render).toHaveBeenCalledTimes(2))
    expect(onToken).toHaveBeenLastCalledWith(null)
    view.unmount()
    expect(api.remove).toHaveBeenCalledTimes(2)
  })

  it('offers an accessible retry after an error', async () => {
    const onToken = vi.fn()
    render(<TurnstileChallenge action="recovery" onToken={onToken} resetKey={0} />)
    await waitFor(() => expect(api.render).toHaveBeenCalled())
    act(() => (callbacks['error-callback'] as () => void)())
    expect(screen.getByRole('alert')).toHaveTextContent('Verification could not load')
    fireEvent.click(screen.getByRole('button', { name: 'Retry verification' }))
    await waitFor(() => expect(api.render).toHaveBeenCalledTimes(2))
  })

  it('does not load a widget while rollout is disabled', () => {
    vi.stubEnv('NEXT_PUBLIC_TURNSTILE_ENABLED', 'false')
    const { container } = render(<TurnstileChallenge action="login" onToken={vi.fn()} resetKey={0} />)
    expect(container).toBeEmptyDOMElement()
    expect(api.render).not.toHaveBeenCalled()
  })

  it('fails closed with a readable error when the enabled widget has no site key', async () => {
    vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', '')
    render(<TurnstileChallenge action="login" onToken={vi.fn()} resetKey={0} />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Verification could not load')
    expect(api.render).not.toHaveBeenCalled()
  })

  it('allows retrying a failed script download', async () => {
    Object.assign(window, { turnstile: undefined })
    render(<TurnstileChallenge action="signup" onToken={vi.fn()} resetKey={0} />)
    await waitFor(() => expect(document.getElementById('a47-turnstile-script')).not.toBeNull())
    fireEvent.error(document.getElementById('a47-turnstile-script')!)
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry verification' }))
    await waitFor(() => expect(document.getElementById('a47-turnstile-script')).not.toBeNull())
    Object.assign(window, { turnstile: api })
    fireEvent.load(document.getElementById('a47-turnstile-script')!)
    await waitFor(() => expect(api.render).toHaveBeenCalled())
  })
})
