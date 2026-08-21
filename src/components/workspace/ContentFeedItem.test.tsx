/**
 * ENG-370 U3 — the card's first component test, and it exists for the state that has no badge.
 *
 * The three card states are easy to confuse and mean genuinely different things:
 *
 *   Awaiting clearance   a rule WAS broken (filled, red)
 *   Missed writing rules a rule WAS missed, advisory (amber outline)
 *   Not checked yet      NOTHING is known either way (dashed, hollow)
 *
 * The last one is the point of the unit: on a card that shows nothing for both, "nobody checked
 * this" and "this passed" look identical, and the person deciding to publish cannot tell them
 * apart. So the assertions below are as much about what does NOT render as about what does.
 */
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ContentFeedItem, type FeedItem } from './ContentFeedItem'

function item(over: Partial<FeedItem> = {}): FeedItem {
  return {
    id: 'co-1',
    runId: 'run-1',
    title: 'A held-back piece',
    summary: 'Summary',
    imageUrl: null,
    thumbnailUrl: null,
    format: 'Article',
    formatName: 'Article',
    reviewStatus: 'draft',
    reviewedBy: null,
    reviewedAt: null,
    rejectionReason: null,
    createdAt: '2026-08-19T00:00:00Z',
    hasCarousel: false,
    hasAudio: false,
    hasVideo: false,
    hasImages: false,
    heroImage: null,
    versionNumber: 1,
    ...over,
  }
}

function renderCard(over: Partial<FeedItem> = {}) {
  return render(
    <ContentFeedItem
      item={item(over)}
      workspaceId="ws-1"
      onApprove={() => {}}
      onReject={() => {}}
      onOpen={() => {}}
    />,
  )
}

describe('the "Not checked yet" chip (R6)', () => {
  it('renders when the server says the check never ran', () => {
    renderCard({ notCheckedYet: true })
    expect(screen.getByText('Not checked yet')).toBeTruthy()
  })

  it('says plainly, with no jargon, that nothing has passed or failed', () => {
    renderCard({ notCheckedYet: true })
    const title = screen.getByText('Not checked yet').getAttribute('title') ?? ''
    expect(title).toMatch(/neither passed nor failed/i)
    for (const word of ['lens', 'verdict', 'gate', 'predicate', '§15']) {
      expect(title.toLowerCase()).not.toContain(word.toLowerCase())
    }
  })

  it('is DASHED and hollow — visually distinct from the two filled status pills', () => {
    // The whole reason it is a third visual treatment: two operators reading two identical-looking
    // chips learn that one of them can be ignored, and then ignore both.
    renderCard({ notCheckedYet: true })
    expect(screen.getByText('Not checked yet').className).toContain('border-dashed')
    renderCard({ awaitingGuidelineClearance: true })
    expect(screen.getByText('Awaiting clearance').className).not.toContain('border-dashed')
  })

  it('renders nothing at all when the flag is absent or false', () => {
    renderCard()
    expect(screen.queryByText('Not checked yet')).toBeNull()
    renderCard({ notCheckedYet: false })
    expect(screen.queryByText('Not checked yet')).toBeNull()
  })

  it('does not disturb the existing badge set (R5)', () => {
    // R5: the card keeps today's badges. The chip is additive — it neither replaces nor suppresses
    // a real finding, and a piece can legitimately carry a finding from one check and nothing from
    // another.
    renderCard({ notCheckedYet: true, awaitingGuidelineClearance: true, requirementsFlagged: true })
    expect(screen.getByText('Not checked yet')).toBeTruthy()
    expect(screen.getByText('Awaiting clearance')).toBeTruthy()
    expect(screen.getByText('Missed writing rules')).toBeTruthy()
  })
})
