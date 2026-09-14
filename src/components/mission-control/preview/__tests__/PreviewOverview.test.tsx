import { afterEach, expect, it } from 'vitest'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { PreviewOverview } from '../PreviewOverview'
import { PreviewSessionProvider, usePreviewSession } from '../PreviewSessionProvider'

afterEach(cleanup)

it('links every client only into the preview tree', () => {
  render(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><PreviewOverview /></PreviewSessionProvider>)
  expect(screen.getByRole('heading', { name: 'Mission Control is coming soon' })).toBeInTheDocument()
  const links = screen.getAllByRole('link', { name: /Open client/i })
  expect(links).toHaveLength(4)
  for (const link of links) {
    expect(link.getAttribute('href')).toMatch(/^\/mission-control\/preview\/[a-z0-9-]+$/)
    expect(link.getAttribute('href')).not.toContain('/w/')
  }
  expect(screen.queryByRole('link', { name: /request access|join|upgrade|contact/i })).not.toBeInTheDocument()
  expect(screen.queryByRole('button')).not.toBeInTheDocument()
  expect(screen.queryByText(/fictional data|read-only preview|demo workspace/i)).not.toBeInTheDocument()
})

it('derives overview totals from the current session after a content change', async () => {
  let session!: ReturnType<typeof usePreviewSession>
  function Capture() { session = usePreviewSession(); return <PreviewOverview /> }
  render(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture /></PreviewSessionProvider>)
  const totals = within(screen.getByRole('region', { name: 'At a glance' }))
  expect(totals.getByText('4')).toBeInTheDocument()
  expect(totals.getByText('8')).toBeInTheDocument()
  expect(totals.getByText('14')).toBeInTheDocument()
  await act(async () => session.commitPatch({ type: 'content.status.set', clientSlug: 'meranti-coffee', contentId: 'meranti-coffee-content-3', status: 'scheduled', scheduledFor: '2026-09-16T08:00:00.000Z' }))
  expect(totals.getByText('7')).toBeInTheDocument()
  expect(totals.getByText('15')).toBeInTheDocument()
})
