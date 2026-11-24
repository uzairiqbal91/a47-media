/**
 * ENG-845 — a web-found photo is credited in the caption, and the review panel shows that line
 * under the caption so the approver sees it before the post goes out.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'

import { ContentDetailPanel } from '../ContentDetailPanel'

vi.mock('next/navigation', async () => (await import('./fixtures/router-mock')).makeRouterMock())
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn(), warning: vi.fn() } }))

function detailPayload(photoCredits: string[] | undefined, reviewStatus = 'draft') {
  return {
    id: 'co-carousel',
    title: 'A carousel',
    summary: '',
    formatName: 'Carousel',
    formatCategory: 'carousel',
    reviewStatus,
    rejectionReason: null,
    content: null,
    carouselCopy: { caption: 'A caption.', slides: [{ content: { headline: 'One' } }] },
    carouselQa: null,
    ...(photoCredits ? { photoCredits } : {}),
    generatedImageUrls: [],
    renderVariants: [],
    heroImage: null,
    audioFile: null,
    videoUrl: null,
    videoStatus: null,
    publishOptions: [],
    socialConnections: [],
    socialPosts: [],
    createdAt: '2026-09-01T09:00:00Z',
    guidelineVerdict: null,
  }
}

function mountWith(photoCredits: string[] | undefined, { reviewStatus, viewOnly }: { reviewStatus?: string; viewOnly?: boolean } = {}) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/detail')) {
      return new Response(JSON.stringify(detailPayload(photoCredits, reviewStatus)), { status: 200 })
    }
    return new Response(JSON.stringify({}), { status: 200 })
  }))
  return render(<ContentDetailPanel contentOutputId="co-carousel" workspaceId="ws-1" onClose={() => {}} viewOnly={viewOnly} />)
}

afterEach(() => vi.unstubAllGlobals())

describe('ENG-845 — the review caption carries the photo credit', () => {
  it('shows "Photo: outlet" under the caption when a slide uses a web-found photo', async () => {
    mountWith(['Photo: hapakenya.com'])
    const credit = await screen.findByTestId('caption-photo-credits')
    expect(credit.textContent).toBe('Photo: hapakenya.com')
    expect(credit.parentElement?.textContent).toContain('A caption.')
  })

  it('no web-found photo → the caption shows alone', async () => {
    mountWith(undefined)
    expect(await screen.findByText('A caption.')).toBeInTheDocument()
    expect(screen.queryByTestId('caption-photo-credits')).toBeNull()
  })
})

describe('ENG-2325 — the caption says where it is edited', () => {
  const line = 'You can edit this caption when you publish.'

  it('under the caption, until the piece is published', async () => {
    mountWith(undefined, { reviewStatus: 'approved' })
    expect(await screen.findByText(line)).toBeInTheDocument()
  })

  it('not on a published or rejected piece, and not for an invited client', async () => {
    const { unmount } = mountWith(undefined, { reviewStatus: 'published' })
    expect(await screen.findByText('A caption.')).toBeInTheDocument()
    expect(screen.queryByText(line)).toBeNull()
    unmount()
    const rejected = mountWith(undefined, { reviewStatus: 'rejected' })
    expect(await screen.findByText('A caption.')).toBeInTheDocument()
    expect(screen.queryByText(line)).toBeNull()
    rejected.unmount()
    mountWith(undefined, { reviewStatus: 'approved', viewOnly: true })
    expect(await screen.findByText('A caption.')).toBeInTheDocument()
    expect(screen.queryByText(line)).toBeNull()
  })
})
