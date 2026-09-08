import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CreatorEmptyState } from './CreatorEmptyState'

describe('CreatorEmptyState', () => {
  it('offers a next action for an empty creation list', () => {
    const onAction = vi.fn()
    render(<CreatorEmptyState kind="empty" onAction={onAction} />)
    screen.getByRole('button', { name: 'Create something' }).click()
    expect(onAction).toHaveBeenCalledOnce()
  })

  it('offers clear filters for no results', () => {
    render(<CreatorEmptyState kind="no-results" onAction={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Clear filters' })).toBeInTheDocument()
  })
})
