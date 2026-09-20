import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { PreviewAutomations } from '../PreviewAutomations'
import { PreviewSessionProvider, usePreviewSession } from '../PreviewSessionProvider'

let session: ReturnType<typeof usePreviewSession>
const fetchGuard = vi.fn(() => { throw new Error('Preview automations must not call fetch') })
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
  return <PreviewAutomations clientSlug={slug} />
}

it('disables and enables an automation only in the selected client session', async () => {
  render(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture /></PreviewSessionProvider>)
  const control = screen.getByRole('switch', { name: 'Enable Weekly content ideas' })
  expect(control).toBeChecked()
  fireEvent.click(control)
  await waitFor(() => expect(control).not.toBeChecked())
  expect(session.state.clients['meranti-coffee'].automations[0].enabled).toBe(false)
  expect(session.state.clients['lumen-health'].automations[0].enabled).toBe(true)
  fireEvent.click(control)
  await waitFor(() => expect(control).toBeChecked())
  expect(session.state.clients['meranti-coffee'].automations[0].enabled).toBe(true)
})

it('creates an automation using a trimmed name, catalogue cadence, channel and enabled state', async () => {
  render(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture /></PreviewSessionProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'New automation' }))
  const dialog = screen.getByRole('dialog')
  expect(dialog).toHaveClass('theme-creator')
  expect(within(dialog).queryByText(/preview|demo|fictional|simulated/i)).not.toBeInTheDocument()
  fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: '  Morning brew ideas  ' } })
  fireEvent.change(within(dialog).getByLabelText('Cadence'), { target: { value: 'daily' } })
  fireEvent.change(within(dialog).getByLabelText('Channel'), { target: { value: 'instagram' } })
  fireEvent.click(within(dialog).getByRole('switch', { name: 'Enabled' }))
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save automation' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(screen.getByText('Morning brew ideas')).toBeInTheDocument()
  expect(session.state.clients['meranti-coffee'].automations).toHaveLength(3)
  expect(session.state.clients['meranti-coffee'].automations[2]).toMatchObject({
    clientSlug: 'meranti-coffee', name: 'Morning brew ideas', cadence: 'daily', channel: 'instagram', enabled: false,
  })
  expect(session.state.clients['lumen-health'].automations).toHaveLength(2)
})

it('edits all automation fields without creating a duplicate', async () => {
  render(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture /></PreviewSessionProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'Edit Weekly content ideas' }))
  expect(screen.getByLabelText('Name')).toHaveValue('Weekly content ideas')
  expect(screen.getByLabelText('Cadence')).toHaveValue('weekly')
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Coffee roundup' } })
  fireEvent.change(screen.getByLabelText('Cadence'), { target: { value: 'monthly' } })
  fireEvent.change(screen.getByLabelText('Channel'), { target: { value: 'instagram' } })
  fireEvent.click(screen.getByRole('switch', { name: 'Enabled' }))
  fireEvent.click(screen.getByRole('button', { name: 'Save automation' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(session.state.clients['meranti-coffee'].automations).toHaveLength(2)
  expect(session.state.clients['meranti-coffee'].automations[0]).toEqual({
    id: 'meranti-coffee-automation-1', clientSlug: 'meranti-coffee', name: 'Coffee roundup', cadence: 'monthly', channel: 'instagram', enabled: false,
  })
})

it.each([
  ['Name', '   '],
  ['Cadence', 'hourly'],
  ['Channel', 'unknown-channel'],
])('rejects invalid %s before saving', (label, value) => {
  render(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture /></PreviewSessionProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'Edit Weekly content ideas' }))
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
  const save = screen.getByRole('button', { name: 'Save automation' })
  expect(save).toBeDisabled()
  fireEvent.submit(save.closest('form')!)
  expect(session.state.clients['meranti-coffee'].automations[0]).toMatchObject({ name: 'Weekly content ideas', cadence: 'weekly', channel: 'linkedin' })
  expect(screen.getByRole('dialog')).toBeInTheDocument()
})

it('discards an unsaved editor on client navigation', () => {
  const view = render(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture /></PreviewSessionProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'Edit Weekly content ideas' }))
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Unsaved coffee plan' } })
  view.rerender(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture slug="lumen-health" /></PreviewSessionProvider>)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(screen.queryByText('Unsaved coffee plan')).not.toBeInTheDocument()
})

it('resets changes and restores fixture automations after provider remount', async () => {
  const view = render(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture /></PreviewSessionProvider>)
  fireEvent.click(screen.getByRole('switch', { name: 'Enable Weekly content ideas' }))
  await waitFor(() => expect(session.state.clients['meranti-coffee'].automations[0].enabled).toBe(false))
  await act(async () => session.reset())
  expect(screen.getByRole('switch', { name: 'Enable Weekly content ideas' })).toBeChecked()
  fireEvent.click(screen.getByRole('button', { name: 'New automation' }))
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Temporary automation' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save automation' }))
  await screen.findByText('Temporary automation')
  view.unmount()
  render(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture /></PreviewSessionProvider>)
  expect(screen.queryByText('Temporary automation')).not.toBeInTheDocument()
  expect(session.state.clients['meranti-coffee'].automations).toHaveLength(2)
  expect(screen.getByRole('switch', { name: 'Enable Weekly content ideas' })).toBeChecked()
})
