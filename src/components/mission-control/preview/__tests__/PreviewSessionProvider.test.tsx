import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { PreviewSessionProvider, usePreviewSession } from '../PreviewSessionProvider'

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
  it('preserves edits when child routes change, then clears them on reset or remount without storage or network', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-09-14T08:00:00.000Z'))
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network forbidden'))
    const localStorageSpy = vi.spyOn(window.localStorage, 'setItem')
    const sessionStorageSpy = vi.spyOn(window.sessionStorage, 'setItem')
    const view = render(<PreviewSessionProvider><Consumer /></PreviewSessionProvider>)
    expect(screen.getByText('Disconnected')).toBeInTheDocument()
    await act(async () => screen.getByRole('button', { name: 'Connect' }).click())
    expect(screen.getByText('Connected')).toBeInTheDocument()
    view.rerender(<PreviewSessionProvider><Consumer key="content" tab="Content" /></PreviewSessionProvider>)
    expect(screen.getByRole('heading', { name: 'Content' })).toBeInTheDocument()
    expect(screen.getByText('Connected')).toBeInTheDocument()
    vi.setSystemTime(new Date('2026-09-15T08:00:00.000Z'))
    await act(async () => screen.getByRole('button', { name: 'Reset' }).click())
    expect(screen.getByText('Disconnected')).toBeInTheDocument()
    expect(screen.getByText('2026-09-14T08:00:00.000Z')).toBeInTheDocument()
    await act(async () => screen.getByRole('button', { name: 'Connect' }).click())
    view.unmount()
    render(<PreviewSessionProvider><Consumer /></PreviewSessionProvider>)
    expect(screen.getByText('Disconnected')).toBeInTheDocument()
    expect(screen.getByText('2026-09-15T08:00:00.000Z')).toBeInTheDocument()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(localStorageSpy).not.toHaveBeenCalled()
    expect(sessionStorageSpy).not.toHaveBeenCalled()
  })

  it('provides a stable promise-returning commitPatch API', async () => {
    let session!: ReturnType<typeof usePreviewSession>
    function Capture() { session = usePreviewSession(); return null }
    render(<PreviewSessionProvider><Capture /></PreviewSessionProvider>)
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
