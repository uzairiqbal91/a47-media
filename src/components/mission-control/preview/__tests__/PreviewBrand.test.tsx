import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { PreviewBrand } from '../PreviewBrand'
import { PREVIEW_CLIENTS } from '@/lib/mission-control/preview/fixtures'
import { PreviewSessionProvider, usePreviewSession } from '../PreviewSessionProvider'

let session: ReturnType<typeof usePreviewSession>
const fetchGuard = vi.fn(() => { throw new Error('Preview brand must not call fetch') })
beforeEach(() => { fetchGuard.mockClear(); vi.stubGlobal('fetch', fetchGuard) })
afterEach(() => {
  cleanup()
  for (const call of vi.mocked(fetch).mock.calls) {
    expect(call[0]).toBe('/api/mission-control/preview/sessions')
    expect(call[1]?.method).toBe('POST')
  }
  vi.unstubAllGlobals()
})

it('saves voice and audience only to the visual session draft with success feedback', async () => {
  const originalBrand = structuredClone(PREVIEW_CLIENTS[0].brand)
  function Capture() { session = usePreviewSession(); return <PreviewBrand clientSlug="meranti-coffee" /> }
  render(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture /></PreviewSessionProvider>)
  expect(screen.queryByText(/preview|demo|fictional|simulated/i)).not.toBeInTheDocument()
  expect(screen.getByLabelText('Voice')).toHaveValue(originalBrand.voice)
  expect(screen.getByLabelText('Audience')).toHaveValue(originalBrand.audience)
  fireEvent.change(screen.getByLabelText('Voice'), { target: { value: 'Friendly and direct.' } })
  fireEvent.change(screen.getByLabelText('Audience'), { target: { value: 'Weekend home brewers.' } })
  expect(session.state.brandDrafts['meranti-coffee']).toEqual(originalBrand)
  fireEvent.click(screen.getByRole('button', { name: 'Save brand setup' }))
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Brand setup saved.'))
  expect(session.state.brandDrafts['meranti-coffee']).toEqual({ voice: 'Friendly and direct.', audience: 'Weekend home brewers.' })
  expect(session.state.clients['meranti-coffee'].brand).toEqual(originalBrand)
  expect(PREVIEW_CLIENTS[0].brand).toEqual(originalBrand)
  expect(session.state.brandDrafts['lumen-health']).toEqual(PREVIEW_CLIENTS[1].brand)
})

it('restores saved drafts after switching clients without carrying unsaved edits across clients', async () => {
  function Capture({ slug }: { slug: 'meranti-coffee' | 'lumen-health' }) {
    session = usePreviewSession()
    return <PreviewBrand clientSlug={slug} />
  }
  const view = render(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture slug="meranti-coffee" /></PreviewSessionProvider>)
  fireEvent.change(screen.getByLabelText('Voice'), { target: { value: 'Saved voice' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save brand setup' }))
  await screen.findByText('Brand setup saved.')
  fireEvent.change(screen.getByLabelText('Voice'), { target: { value: 'Unsaved voice' } })
  view.rerender(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture slug="lumen-health" /></PreviewSessionProvider>)
  expect(screen.getByLabelText('Voice')).toHaveValue(PREVIEW_CLIENTS[1].brand.voice)
  expect(screen.queryByText('Brand setup saved.')).not.toBeInTheDocument()
  view.rerender(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture slug="meranti-coffee" /></PreviewSessionProvider>)
  expect(screen.getByLabelText('Voice')).toHaveValue('Saved voice')
})
