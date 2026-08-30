import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { InspirationPlaceholder } from '../InspirationPlaceholder'

describe('InspirationPlaceholder', () => {
  it.each([
    ['image', 'Jungle gateway'],
    ['video', 'Ocean current'],
  ] as const)('labels the %s inspiration treatment without loading media', (type, title) => {
    const { container } = render(<InspirationPlaceholder type={type} title={title} />)

    expect(screen.getByLabelText(`${type} inspiration: ${title}`)).toBeInTheDocument()
    expect(container.querySelector('img, video')).toBeNull()
    expect(container.querySelector('[src^="http"]')).toBeNull()
  })

  it('renders a poster-style treatment for video inspiration', () => {
    render(<InspirationPlaceholder type="video" title="Ocean current" />)

    expect(screen.getByLabelText('video inspiration: Ocean current')).toHaveClass('aspect-video')
    expect(screen.getByText('Play preview')).toBeInTheDocument()
  })
})
