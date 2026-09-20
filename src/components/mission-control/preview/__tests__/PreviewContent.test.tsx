import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { PreviewContent } from '../PreviewContent'
import { PreviewSessionProvider, usePreviewSession } from '../PreviewSessionProvider'

let session: ReturnType<typeof usePreviewSession>
const fetchGuard = vi.fn(() => { throw new Error('Preview content must not call fetch') })

beforeEach(() => { fetchGuard.mockClear(); vi.stubGlobal('fetch', fetchGuard) })
afterEach(() => {
  cleanup()
  for (const call of vi.mocked(fetch).mock.calls) {
    expect(call[0]).toBe('/api/mission-control/preview/sessions')
    expect(call[1]?.method).toBe('POST')
  }
  vi.unstubAllGlobals()
})

function setup() {
  function Capture() { session = usePreviewSession(); return <PreviewContent clientSlug="meranti-coffee" /> }
  render(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture /></PreviewSessionProvider>)
}

it('filters this client’s content by status and shows an empty search result', () => {
  setup()
  expect(screen.queryByText('Sleep myths')).not.toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Filter by status'), { target: { value: 'draft' } })
  expect(screen.getByRole('button', { name: 'Weekend tasting' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Brew guide' })).not.toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Search content'), { target: { value: 'no matching content' } })
  expect(screen.getByText('No content matches your filters.')).toBeInTheDocument()
})

it('opens details and saves a title to the session, preserving the body', async () => {
  setup()
  const body = session.state.clients['meranti-coffee'].content[1].body
  fireEvent.click(screen.getByRole('button', { name: 'Weekend tasting' }))
  const dialog = screen.getByRole('dialog', { name: 'Content details' })
  expect(dialog).toHaveClass('theme-creator')
  const detail = within(dialog)
  expect(detail.queryByText(/preview|demo|fictional|simulated/i)).not.toBeInTheDocument()
  expect(detail.getByText(/Share a practical perspective from Meranti Coffee/)).toBeInTheDocument()
  fireEvent.change(detail.getByLabelText('Title'), { target: { value: 'Saturday coffee tasting' } })
  fireEvent.click(detail.getByRole('button', { name: 'Save title' }))
  await waitFor(() => expect(session.state.clients['meranti-coffee'].content[1]).toMatchObject({ title: 'Saturday coffee tasting', body }))
  fireEvent.click(detail.getByRole('button', { name: 'Close' }))
  expect(screen.getByRole('button', { name: 'Saturday coffee tasting' })).toBeInTheDocument()
})

it('schedules a draft and clears its schedule when moved back for review', async () => {
  setup()
  fireEvent.click(screen.getByRole('button', { name: 'Weekend tasting' }))
  fireEvent.change(screen.getByLabelText('Content status'), { target: { value: 'scheduled' } })
  expect(screen.getByRole('button', { name: 'Save status' })).toBeDisabled()
  fireEvent.change(screen.getByLabelText('Scheduled for (local time)'), { target: { value: '2026-09-20T10:30' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save status' }))
  await waitFor(() => expect(session.state.clients['meranti-coffee'].content[1]).toMatchObject({ status: 'scheduled', scheduledFor: new Date('2026-09-20T10:30').toISOString() }))
  fireEvent.change(screen.getByLabelText('Content status'), { target: { value: 'ready_for_review' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save status' }))
  await waitFor(() => expect(session.state.clients['meranti-coffee'].content[1]).toMatchObject({ status: 'ready_for_review', scheduledFor: null }))
})

it('offers only five pre-approval statuses and moves content among them without publishing controls', async () => {
  setup()
  expect(screen.queryByRole('button', { name: /approve|publish/i })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Brew guide' }))
  const status = screen.getByLabelText('Content status')
  expect(within(status).getAllByRole('option').map((option) => option.getAttribute('value'))).toEqual(['brief', 'draft', 'needs_edits', 'ready_for_review', 'scheduled'])
  expect(screen.queryByRole('button', { name: /approve|publish/i })).not.toBeInTheDocument()
  for (const value of ['draft', 'needs_edits', 'ready_for_review', 'brief']) {
    fireEvent.change(status, { target: { value } })
    fireEvent.click(screen.getByRole('button', { name: 'Save status' }))
    await waitFor(() => expect(session.state.clients['meranti-coffee'].content[0]).toMatchObject({ status: value, scheduledFor: null }))
  }
  expect(session.state.clients['lumen-health'].content[0].status).toBe('brief')
})

it('does not save a blank title or an unsaved edit', () => {
  setup()
  fireEvent.click(screen.getByRole('button', { name: 'Weekend tasting' }))
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: '   ' } })
  expect(screen.getByRole('button', { name: 'Save title' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Close' }))
  expect(session.state.clients['meranti-coffee'].content[1].title).toBe('Weekend tasting')
})
