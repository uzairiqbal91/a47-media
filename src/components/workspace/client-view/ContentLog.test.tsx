import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'

import type { ContentLogEntry } from '@/lib/content/content-log'
import { ContentLog } from './ContentLog'
import { formatSlot } from './post-slot'

const AT = '2026-10-13T09:00:00.000Z'

function entry(over: Partial<ContentLogEntry> = {}): ContentLogEntry {
  return {
    version: 1,
    generatedAt: AT,
    createdBy: 'The agent',
    createdByKind: 'agent',
    rejection: null,
    changed: null,
    ...over,
  }
}

describe('ContentLog', () => {
  it('shows an empty log', () => {
    render(<ContentLog entries={[]} />)
    expect(screen.getByText('No versions yet.')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Content log' })).not.toBeInTheDocument()
  })

  it('shows one version: when it was made, who made it, and the version number', () => {
    render(<ContentLog entries={[entry()]} />)
    const item = screen.getByRole('list', { name: 'Content log' })
    expect(item).toHaveTextContent('v1')
    expect(item).toHaveTextContent(formatSlot(AT))
    expect(item).toHaveTextContent('The agent')
    expect(screen.queryByText(/Changes requested/)).not.toBeInTheDocument()
    expect(screen.queryByText(/What changed/)).not.toBeInTheDocument()
  })

  it('shows a rejected version with the issue and the client feedback', () => {
    render(
      <ContentLog
        entries={[entry({
          createdBy: 'Ada',
          createdByKind: 'staff',
          rejection: { issue: 'Too long', feedback: 'Cut the last line' },
        })]}
      />,
    )
    expect(screen.getByText('v1')).toBeInTheDocument()
    expect(screen.getByText(/Ada \(staff\)/)).toBeInTheDocument()
    expect(screen.getByText('Changes requested: Too long')).toBeInTheDocument()
    expect(screen.getByText('Feedback: Cut the last line')).toBeInTheDocument()
  })

  it('shows a second version after the rejected one, oldest first, with what changed', () => {
    render(
      <ContentLog
        entries={[
          entry({
            version: 2,
            generatedAt: '2026-10-14T09:00:00.000Z',
            createdBy: 'Sam',
            createdByKind: 'person',
            changed: 'Cut the last line.',
            previousVersion: 1,
          }),
          entry({
            rejection: { issue: 'Too long', feedback: 'Cut the last line' },
            nextVersion: 2,
          }),
        ]}
        links={{ 1: '/w/ws/approvals/piece?variant=original' }}
      />,
    )
    const items = screen.getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent('v1')
    expect(items[0]).toHaveTextContent('Feedback: Cut the last line')
    expect(items[0]).toHaveTextContent('Next: v2')
    expect(items[1]).toHaveTextContent('v2')
    expect(items[1]).toHaveTextContent('Previous: v1')
    expect(screen.getByRole('link', { name: 'Open this version' })).toHaveAttribute('href', '/w/ws/approvals/piece?variant=original')
    expect(items[1]).toHaveTextContent('Sam')
    expect(items[1]).toHaveTextContent(formatSlot('2026-10-14T09:00:00.000Z'))
    expect(items[1]).toHaveTextContent('What changed: Cut the last line.')
    expect(items[1]).not.toHaveTextContent('Changes requested')
  })
})
