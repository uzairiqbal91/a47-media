import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { CreatorPageHeader } from '../CreatorPageHeader'

describe('CreatorPageHeader', () => {
  it('keeps the destination, action, description, and contextual controls in one page header', () => {
    render(
      <CreatorPageHeader
        title="Library"
        description="Everything you have created."
        action={<button type="button">Select</button>}
      >
        <label>
          <span className="sr-only">Search creations</span>
          <input type="search" />
        </label>
      </CreatorPageHeader>,
    )

    const header = screen.getByRole('banner')
    expect(within(header).getByRole('heading', { level: 1, name: 'Library' })).toBeInTheDocument()
    expect(within(header).getByText('Everything you have created.')).toBeInTheDocument()
    expect(within(header).getByRole('button', { name: 'Select' })).toBeInTheDocument()
    expect(within(header).getByRole('searchbox', { name: 'Search creations' })).toBeInTheDocument()
  })

  it('omits empty tiers when a page only needs its destination title', () => {
    render(<CreatorPageHeader title="Home" />)

    const header = screen.getByRole('banner')
    expect(within(header).getByRole('heading', { level: 1, name: 'Home' })).toBeInTheDocument()
    expect(header.children).toHaveLength(1)
  })
})
