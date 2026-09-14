import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { PreviewSessionProvider, usePreviewSession } from '../PreviewSessionProvider'
import { renderToString } from 'react-dom/server'
import { hydrateRoot } from 'react-dom/client'
import { PreviewContent } from '../PreviewContent'
import { createPreviewSessionState } from '@/lib/mission-control/preview/state'
import { PREVIEW_SEED_VERSION } from '@/lib/mission-control/preview/types'
import { StrictMode } from 'react'

beforeEach(() => { vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Offline')) })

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
  it.each(['PREVIEW_SESSION_UNAVAILABLE', 'PREVIEW_SESSION_RESET_REQUIRED', 'PREVIEW_REQUEST_FAILED'])('retains confirmed state and allows local edits after %s', async code => {
    const base = { sessionId: '11111111-1111-4111-8111-111111111111', seedVersion: PREVIEW_SEED_VERSION, revision: 0, state: createPreviewSessionState(new Date('2026-09-14T08:00:00.000Z')), expiresAt: '2099-09-15T08:00:00.000Z', quota: { limit: 10, used: 0, remaining: 10, resetAt: '2099-09-15T00:00:00.000Z' }, chatEnabled: true }
    vi.mocked(fetch).mockImplementation(async (_url, init) => init?.method === 'POST' ? Response.json(base) : Response.json({ code }, { status: 409 }))
    let session!: ReturnType<typeof usePreviewSession>
    function Capture() { session = usePreviewSession(); return <Consumer /> }
    render(<StrictMode><PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture /></PreviewSessionProvider></StrictMode>)
    await act(async () => {})
    expect(fetch).toHaveBeenCalledTimes(1)
    await act(async () => { await session.commitPatch({ type: 'connector.connection.set', clientSlug: 'meranti-coffee', platform: 'linkedin', connected: true, accountName: 'Meranti Coffee' }) })
    expect(screen.getByText('Disconnected')).toBeInTheDocument()
    expect(session.chatEnabled).toBe(false)
    expect(session.issue).toBe(code === 'PREVIEW_REQUEST_FAILED' ? 'unavailable' : 'expired')
    await act(async () => { await session.commitPatch({ type: 'connector.connection.set', clientSlug: 'meranti-coffee', platform: 'linkedin', connected: true, accountName: 'Meranti Coffee' }) })
    expect(screen.getByText('Connected')).toBeInTheDocument()
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('takes a fresh terminal snapshot after an earlier tool reconciliation is already in flight', async () => {
    const base = { sessionId: '11111111-1111-4111-8111-111111111111', seedVersion: PREVIEW_SEED_VERSION, revision: 0, state: createPreviewSessionState(new Date('2026-09-14T08:00:00.000Z')), expiresAt: '2099-09-15T08:00:00.000Z', quota: { limit: 10, used: 0, remaining: 10, resetAt: '2099-09-15T00:00:00.000Z' }, chatEnabled: true }
    let release!: (response: Response) => void
    let started!: () => void
    const getStarted = new Promise<void>(resolve => { started = resolve })
    let reads = 0
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (String(url).endsWith('/chat')) return new Response('data: {"type":"start","messageId":"a"}\n\ndata: {"type":"finish","finishReason":"stop"}\n\n', { headers: { 'x-workflow-run-id': 'task-1' } })
      if (init?.method === 'GET') {
        reads++
        if (reads === 1) { started(); return new Promise<Response>(resolve => { release = resolve }) }
        return Response.json({ ...base, revision: 2 })
      }
      return Response.json(base)
    })
    let session!: ReturnType<typeof usePreviewSession>
    function Capture() { session = usePreviewSession(); return null }
    render(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture /></PreviewSessionProvider>)
    await act(async () => {})
    await act(async () => {
      const previous = session.reconcile()
      await getStarted
      const turn = session.chatFor('meranti-coffee').send('Hello')
      await new Promise(resolve => setTimeout(resolve, 0))
      release(Response.json({ ...base, revision: 1 }))
      await Promise.all([previous, turn])
    })
    expect(reads).toBe(2)
    expect(session.revision).toBe(2)
  })
  it('creates one memory session, serially saves canonical snapshots, and GETs newer tool revisions', async () => {
    const state = createPreviewSessionState(new Date('2026-09-14T08:00:00.000Z'))
    const snapshot = { sessionId: '11111111-1111-4111-8111-111111111111', seedVersion: PREVIEW_SEED_VERSION, revision: 0, state, expiresAt: '2099-09-15T08:00:00.000Z', quota: { limit: 10, used: 2, remaining: 8, resetAt: '2099-09-15T00:00:00.000Z' }, chatEnabled: true }
    const requests: RequestInit[] = []
    vi.mocked(fetch).mockImplementation(async (_url, init) => {
      requests.push(init ?? {})
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body))
        expect(body.expectedRevision).toBe(snapshot.revision)
        snapshot.revision++
        snapshot.state.clients['meranti-coffee'].connectors.linkedin.connected = true
        snapshot.state.clients['meranti-coffee'].connectors.linkedin.accountName = 'Meranti Coffee'
      }
      return Response.json(snapshot)
    })
    let session!: ReturnType<typeof usePreviewSession>
    function Capture() { session = usePreviewSession(); return <Consumer /> }
    const view = render(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture /></PreviewSessionProvider>)
    await act(async () => {})
    expect(session.chatEnabled).toBe(true)
    const chat = session.chatFor('meranti-coffee')
    chat.chat.messages = [{ id: 'u', role: 'user', parts: [{ type: 'text', text: 'Keep me' }] }]
    view.rerender(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture key="next-tab" /></PreviewSessionProvider>)
    expect(session.chatFor('meranti-coffee').chat.messages[0].parts[0]).toMatchObject({ text: 'Keep me' })
    expect(session.chatFor('lumen-health').chat.messages).toEqual([])
    await act(async () => { await Promise.all([session.commitPatch({ type: 'session.reset' }), session.commitPatch({ type: 'session.reset' })]) })
    expect(screen.getByText('Connected')).toBeInTheDocument()
    expect(session.revision).toBe(2)
    await act(async () => { await session.applySessionUpdate({ revision: 1 }) })
    expect(requests.filter(r => r.method === 'GET')).toHaveLength(0)
    snapshot.revision = 5
    await act(async () => { await session.applySessionUpdate({ revision: 5 }) })
    expect(session.revision).toBe(5)
    expect(requests.filter(r => r.method === 'GET')).toHaveLength(1)
    expect(requests.filter(r => r.method === 'POST')).toHaveLength(1)
    view.unmount()
  })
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
    expect(fetchSpy.mock.calls.every(([, init]) => init?.method === 'POST')).toBe(true)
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
