/**
 * ENG-326 R7 — the badge an operator actually sees, in both card layouts.
 *
 * R7 is a VISIBILITY requirement, and the route test one directory over can only prove the boolean
 * reaches the browser. The badge lives in `ItemFooterMeta`, which the list and grid layouts share;
 * these assertions run both variants so a future layout split cannot drop it from one of them
 * silently — the shape that shipped a §15 badge into one view and not the other's sibling.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

import { ContentFeedItem, type FeedItem } from '@/components/workspace/ContentFeedItem'

const BASE: FeedItem = {
  id: 'co-1',
  runId: 'run-1',
  title: 'A piece that missed a rule',
  summary: 'Summary',
  imageUrl: null,
  thumbnailUrl: null,
  format: 'text',
  formatName: 'Custom Text',
  reviewStatus: 'draft',
  confidenceScore: null,
  reviewedBy: null,
  reviewedAt: null,
  rejectionReason: null,
  createdAt: '2026-08-18T00:00:00.000Z',
  hasCarousel: false,
  hasAudio: false,
  hasVideo: false,
  hasImages: false,
  heroImage: null,
  versionNumber: 1,
}

function renderCard(item: Partial<FeedItem>, variant: 'list' | 'grid' = 'list') {
  return render(
    <ContentFeedItem
      item={{ ...BASE, ...item }}
      workspaceId="ws-1"
      variant={variant}
      onApprove={vi.fn()}
      onReject={vi.fn()}
      onOpen={vi.fn()}
    />,
  )
}

describe('the “Missed writing rules” badge', () => {
  it.each(['list', 'grid'] as const)('shows on a flagged piece in the %s layout', (variant) => {
    renderCard({ requirementsFlagged: true, requirementsStatus: 'repair_failed' }, variant)
    expect(screen.getByText('Missed writing rules')).toBeInTheDocument()
  })

  it('does not show when the piece is not flagged', () => {
    renderCard({ requirementsFlagged: false, requirementsStatus: 'passed' })
    expect(screen.queryByText('Missed writing rules')).not.toBeInTheDocument()
  })

  it('does not show on a legacy item that carries neither field', () => {
    renderCard({})
    expect(screen.queryByText('Missed writing rules')).not.toBeInTheDocument()
  })

  it('explains a refused repair in plain language, with no rule codes', () => {
    renderCard({ requirementsFlagged: true, requirementsStatus: 'repair_failed' })
    const badge = screen.getByText('Missed writing rules')
    expect(badge.getAttribute('title')).toBe(
      "This piece missed one of its confirmed writing rules and the automatic fix couldn't repair it "
      + 'without changing facts. Have a look before publishing.',
    )
  })

  it('says something DIFFERENT for `unchecked` — nobody found a violation on that path', () => {
    renderCard({ requirementsFlagged: true, requirementsStatus: 'unchecked' })
    expect(screen.getByText('Missed writing rules').getAttribute('title')).toBe(
      "This piece's writing rules could not be checked — the article body could not be read. "
      + 'Have a look before publishing.',
    )
  })

  it('sits beside the blocking §15 badge without replacing it', () => {
    // The two states are independent, and the pair is exactly the case that needs finding.
    renderCard({
      requirementsFlagged: true,
      requirementsStatus: 'repair_failed',
      awaitingGuidelineClearance: true,
    })
    expect(screen.getByText('Awaiting clearance')).toBeInTheDocument()
    expect(screen.getByText('Missed writing rules')).toBeInTheDocument()
  })
})
