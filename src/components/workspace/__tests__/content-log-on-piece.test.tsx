import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'

import { ContentDetailPanel } from '../ContentDetailPanel'

vi.mock('next/navigation', () => ({
  usePathname: () => '/w/ws-1',
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const detail = {
  id: 'co-1',
  title: 'Five things',
  summary: '',
  formatName: 'Carousel',
  formatCategory: 'carousel',
  reviewStatus: 'pending_review',
  rejectionReason: null,
  content: {},
  carouselCopy: { slides: [{ content: { headline: 'Slide 1', image_url: 'https://example.com/s1.png' } }], caption: 'Caption' },
  carouselQa: null,
  generatedImageUrls: [],
  renderVariants: [],
  audioFile: null,
  videoUrl: null,
  videoStatus: null,
  createdAt: '2026-08-29T00:00:00Z',
  contentLog: [
    {
      version: 1,
      generatedAt: '2026-10-13T09:00:00.000Z',
      createdBy: 'The agent',
      createdByKind: 'agent',
      rejection: { issue: 'Too long', feedback: 'Cut the last line' },
      changed: null,
      nextVersion: 2,
    },
    {
      version: 2,
      generatedAt: '2026-10-14T09:00:00.000Z',
      createdBy: 'Ada',
      createdByKind: 'staff',
      rejection: null,
      changed: 'Cut the last line.',
      previousVersion: 1,
    },
  ],
}

describe('the staff piece view shows the same content log', () => {
  it('renders the version timeline on the piece', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(detail), { status: 200 })))
    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    expect(await screen.findByRole('list', { name: 'Content log' })).toBeInTheDocument()
    const items = screen.getAllByRole('listitem')
    expect(items[0]).toHaveTextContent('v1')
    expect(items[0]).toHaveTextContent('Feedback: Cut the last line')
    expect(items[0]).toHaveTextContent('Next: v2')
    expect(items[1]).toHaveTextContent('v2')
    expect(items[1]).toHaveTextContent('Previous: v1')
    expect(items[1]).toHaveTextContent('Ada (staff)')
    expect(items[1]).toHaveTextContent('What changed: Cut the last line.')
    await waitFor(() => expect(screen.getByText('Slide 1')).toBeInTheDocument())
  })
})
