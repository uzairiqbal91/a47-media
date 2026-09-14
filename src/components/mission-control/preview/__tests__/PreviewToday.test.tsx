import { afterEach, expect, it } from 'vitest'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { PreviewToday } from '../PreviewToday'
import { PreviewSessionProvider, usePreviewSession } from '../PreviewSessionProvider'

afterEach(cleanup)

it('shows only the current client’s review and scheduled work with preview links', async () => {
  let session!: ReturnType<typeof usePreviewSession>
  function Capture() { session = usePreviewSession(); return <PreviewToday clientSlug="meranti-coffee" /> }
  render(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><Capture /></PreviewSessionProvider>)
  expect(screen.getByRole('heading', { name: 'Today' })).toBeInTheDocument()
  const review = within(screen.getByRole('region', { name: 'Needs review' }))
  const scheduled = within(screen.getByRole('region', { name: 'Scheduled' }))
  expect(review.getAllByRole('listitem')).toHaveLength(2)
  expect(scheduled.getAllByRole('listitem')).toHaveLength(4)
  expect(review.getByText('Cold-brew launch')).toBeInTheDocument()
  expect(screen.queryByText('Sleep myths')).not.toBeInTheDocument()
  for (const link of screen.getAllByRole('link')) expect(link.getAttribute('href')).toMatch(/^\/mission-control\/preview\/meranti-coffee(?:\/|$)/)
  await act(async () => session.commitPatch({ type: 'content.status.set', clientSlug: 'meranti-coffee', contentId: 'meranti-coffee-content-3', status: 'scheduled', scheduledFor: '2026-09-16T08:00:00.000Z' }))
  expect(review.queryByText('Cold-brew launch')).not.toBeInTheDocument()
  expect(scheduled.getByText('Cold-brew launch')).toBeInTheDocument()
})
