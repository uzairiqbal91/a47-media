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
    const remoteAttributes = Array.from(container.querySelectorAll('*')).flatMap((element) =>
      Array.from(element.attributes).filter(
        (attribute) => attribute.name !== 'xmlns' && /https?:\/\//i.test(attribute.value)
      )
    )
    expect(remoteAttributes).toEqual([])
  })

  it('renders a poster-style treatment for video inspiration', () => {
    const { container } = render(<InspirationPlaceholder type="video" title="Ocean current" />)

    expect(screen.getByLabelText('video inspiration: Ocean current')).toHaveClass('aspect-video')
    expect(screen.getByText('Play preview')).toBeInTheDocument()
    expect(container.firstElementChild).toHaveClass('border-sidebar-border', 'bg-sidebar-accent')
    expect(screen.getByText('Ocean current')).toHaveClass('text-secondary-foreground')
  })
})
