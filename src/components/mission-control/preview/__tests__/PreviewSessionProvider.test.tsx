import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { PreviewSessionProvider, usePreviewSession } from '../PreviewSessionProvider'
import { renderToString } from 'react-dom/server'
import { hydrateRoot } from 'react-dom/client'
import { PreviewContent } from '../PreviewContent'

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers() })

function Consumer({ tab = 'Today' }: { tab?: string }) {
  const { state, commitPatch, reset } = usePreviewSession()
  const connector = state.clients['meranti-coffee'].connectors.linkedin
  return (
    <>
      <h1>{tab}</h1>
      <p>{connector.connected ? 'Connected' : 'Disconnected'}</p>
      <p>{state.sessionStartedAt}</p>
      <button onClick={() => void commitPatch({ type: 'connector.connection.set', clientSlug: 'meranti-coffee', platform: 'linkedin', connected: true, accountName: 'Meranti Coffee' })}>Connect</button>
      <button onClick={reset}>Reset</button>
    </>
  )
}

describe('PreviewSessionProvider', () => {
  it.each([
    ['2026-09-15T00:00:02.000Z', 'UTC'],
    ['2026-09-14T23:59:59.999Z', 'Pacific/Honolulu'],
  ])('hydrates without mismatches with browser clock %s and timezone %s', async (browserClock, browserTimezone) => {
    vi.useFakeTimers()
    const initialStartedAt = '2026-09-14T23:59:59.999Z'
    vi.setSystemTime(new Date(initialStartedAt))
    const originalFormat = Date.prototype.toLocaleString
    const formatSpy = vi.spyOn(Date.prototype, 'toLocaleString').mockImplementation(function (this: Date, locale, options) {
      return originalFormat.call(this, locale, { timeZone: 'UTC', ...options })
    })
    const tree = <PreviewSessionProvider initialStartedAt={initialStartedAt}><Consumer /><PreviewContent clientSlug="meranti-coffee" /></PreviewSessionProvider>
    const html = renderToString(tree)
    vi.setSystemTime(new Date(browserClock))
    formatSpy.mockImplementation(function (this: Date, locale, options) {
      return originalFormat.call(this, locale, { timeZone: browserTimezone, ...options })
    })
    const container = document.createElement('div')
    document.body.appendChild(container)
    container.innerHTML = html
    const serverDom = container.innerHTML
    const onRecoverableError = vi.fn()
    let root!: ReturnType<typeof hydrateRoot>
    try {
      await act(async () => { root = hydrateRoot(container, tree, { onRecoverableError }) })
      expect(onRecoverableError).not.toHaveBeenCalled()
      expect(container.innerHTML).toBe(serverDom)
      expect(container.textContent).toContain(initialStartedAt)
      expect(container.querySelector('time')?.textContent).toContain('UTC')
    } finally {
      await act(async () => root?.unmount())
      container.remove()
    }
  })
  it('preserves edits when child routes change, then clears them on reset or remount without storage or network', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-09-14T08:00:00.000Z'))
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network forbidden'))
    const localStorageSpy = vi.spyOn(window.localStorage, 'setItem')
    const sessionStorageSpy = vi.spyOn(window.sessionStorage, 'setItem')
    const view = render(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Consumer /></PreviewSessionProvider>)
    expect(screen.getByText('Disconnected')).toBeInTheDocument()
    await act(async () => screen.getByRole('button', { name: 'Connect' }).click())
    expect(screen.getByText('Connected')).toBeInTheDocument()
    view.rerender(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Consumer key="content" tab="Content" /></PreviewSessionProvider>)
    expect(screen.getByRole('heading', { name: 'Content' })).toBeInTheDocument()
    expect(screen.getByText('Connected')).toBeInTheDocument()
    vi.setSystemTime(new Date('2026-09-15T08:00:00.000Z'))
    await act(async () => screen.getByRole('button', { name: 'Reset' }).click())
    expect(screen.getByText('Disconnected')).toBeInTheDocument()
    expect(screen.getByText('2026-09-14T08:00:00.000Z')).toBeInTheDocument()
    await act(async () => screen.getByRole('button', { name: 'Connect' }).click())
    view.unmount()
    render(<PreviewSessionProvider initialStartedAt="2026-09-15T08:00:00.000Z"><Consumer /></PreviewSessionProvider>)
    expect(screen.getByText('Disconnected')).toBeInTheDocument()
    expect(screen.getByText('2026-09-15T08:00:00.000Z')).toBeInTheDocument()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(localStorageSpy).not.toHaveBeenCalled()
    expect(sessionStorageSpy).not.toHaveBeenCalled()
  })

  it('provides a stable promise-returning commitPatch API', async () => {
    let session!: ReturnType<typeof usePreviewSession>
    function Capture() { session = usePreviewSession(); return null }
    render(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture /></PreviewSessionProvider>)
    const commitPatch = session.commitPatch
    await act(async () => {
      const result = commitPatch({ type: 'connector.connection.set', clientSlug: 'meranti-coffee', platform: 'linkedin', connected: true, accountName: 'Meranti Coffee' })
      expect(result).toBeInstanceOf(Promise)
      await result
    })
    expect(session.commitPatch).toBe(commitPatch)
    expect(session.state.clients['meranti-coffee'].connectors.linkedin.connected).toBe(true)
  })

  it('requires the mounted preview provider', () => {
    expect(() => render(<Consumer />)).toThrow('usePreviewSession must be used within PreviewSessionProvider')
  })
})
