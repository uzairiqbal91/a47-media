import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { PreviewConnectors } from '../PreviewConnectors'
import { PreviewSessionProvider, usePreviewSession } from '../PreviewSessionProvider'

let session: ReturnType<typeof usePreviewSession>
const fetchGuard = vi.fn(() => { throw new Error('Preview connectors must not call fetch') })
beforeEach(() => { fetchGuard.mockClear(); vi.stubGlobal('fetch', fetchGuard) })
afterEach(() => {
  cleanup()
  for (const call of vi.mocked(fetch).mock.calls) {
    expect(call[0]).toBe('/api/mission-control/preview/sessions')
    expect(call[1]?.method).toBe('POST')
  }
  vi.unstubAllGlobals()
})

function Capture({ slug = 'meranti-coffee' }: { slug?: 'meranti-coffee' | 'lumen-health' }) {
  session = usePreviewSession()
  return <PreviewConnectors clientSlug={slug} />
}

it('connects a LinkedIn account without a request or credentials', async () => {
  render(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture /></PreviewSessionProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'Connect LinkedIn' }))
  const dialog = screen.getByRole('dialog')
  expect(dialog).toHaveClass('theme-creator')
  expect(within(dialog).queryByText(/preview|demo|fictional|simulated/i)).not.toBeInTheDocument()
  expect(within(dialog).queryByRole('textbox')).not.toBeInTheDocument()
  expect(within(dialog).getAllByRole('button', { name: /^Use / })).toHaveLength(1)
  fireEvent.click(within(dialog).getByRole('button', { name: 'Use Meranti Coffee' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  const linkedin = screen.getByRole('region', { name: 'LinkedIn' })
  expect(within(linkedin).getByText('Connected')).toBeInTheDocument()
  expect(within(linkedin).getByText('Meranti Coffee')).toBeInTheDocument()
  expect(session.state.clients['meranti-coffee'].connectors.linkedin).toMatchObject({ connected: true, accountName: 'Meranti Coffee' })
  expect(session.state.clients['lumen-health'].connectors.linkedin.accountName).toBe('Lumen Health')
})

it('disconnects and reconnects the fixture Instagram account', async () => {
  render(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture /></PreviewSessionProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'Disconnect Instagram' }))
  await waitFor(() => expect(session.state.clients['meranti-coffee'].connectors.instagram).toMatchObject({ connected: false, accountName: null }))
  const instagram = screen.getByRole('region', { name: 'Instagram' })
  expect(within(instagram).getByText('Not connected')).toBeInTheDocument()
  expect(within(instagram).queryByText('@meranticoffee')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Connect Instagram' }))
  fireEvent.click(screen.getByRole('button', { name: 'Use @meranticoffee' }))
  await waitFor(() => expect(session.state.clients['meranti-coffee'].connectors.instagram).toMatchObject({ connected: true, accountName: '@meranticoffee' }))
})

it('closing the fictional account chooser leaves the connector disconnected', () => {
  render(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture /></PreviewSessionProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'Connect LinkedIn' }))
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(session.state.clients['meranti-coffee'].connectors.linkedin.connected).toBe(false)
})

it('clears an open chooser when navigating to another client', () => {
  const view = render(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture /></PreviewSessionProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'Connect LinkedIn' }))
  view.rerender(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture slug="lumen-health" /></PreviewSessionProvider>)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Connect Instagram' }))
  expect(screen.getByRole('button', { name: 'Use @lumenhealth' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Use @meranticoffee' })).not.toBeInTheDocument()
})

it('restores fixture connections after reset and provider remount', async () => {
  const view = render(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture /></PreviewSessionProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'Connect LinkedIn' }))
  fireEvent.click(screen.getByRole('button', { name: 'Use Meranti Coffee' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  await act(async () => session.reset())
  expect(screen.getByRole('button', { name: 'Connect LinkedIn' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Disconnect Instagram' }))
  await waitFor(() => expect(session.state.clients['meranti-coffee'].connectors.instagram.connected).toBe(false))
  view.unmount()
  render(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture /></PreviewSessionProvider>)
  expect(screen.getByRole('button', { name: 'Connect LinkedIn' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Disconnect Instagram' })).toBeInTheDocument()
  expect(screen.getByText('@meranticoffee')).toBeInTheDocument()
})
