import { describe, expect, it, vi, afterEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'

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
  afterEach(() => {
    vi.unstubAllGlobals()
  })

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

  it('renders the client feedback chat after the version list', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('/feedback')) {
        return new Response(JSON.stringify({
          conversationId: '11111111-1111-4111-8111-111111111111',
          running: true,
          messages: [
            { id: 'u1', role: 'user', messageType: 'text', content: 'Cut the last line' },
            {
              id: 't1',
              role: 'agent',
              messageType: 'tool_call',
              content: 'research_topic: Done',
              metadata: { toolName: 'research_topic', toolCallId: 'c1', done: true },
            },
            { id: 'a1', role: 'agent', messageType: 'text', content: 'Updated the piece.' },
          ],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response(JSON.stringify(detail), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }))
    render(<ContentDetailPanel contentOutputId="co-1" workspaceId="ws-1" onClose={() => {}} />)
    const log = await screen.findByRole('list', { name: 'Content log' })
    const feedback = await screen.findByRole('region', { name: 'Feedback from the client' })
    expect(log.compareDocumentPosition(feedback) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(feedback).getByRole('heading', { name: 'Feedback from the client' })).toBeInTheDocument()
    expect(within(feedback).getByText('Researching the topic')).toBeInTheDocument()
    expect(within(feedback).getByText('Updated the piece.')).toBeInTheDocument()
    expect(within(feedback).getByText('Working on this…')).toBeInTheDocument()
    expect(within(feedback).queryByRole('textbox')).not.toBeInTheDocument()
    expect(within(feedback).queryByRole('button', { name: /send/i })).not.toBeInTheDocument()
  })
})
