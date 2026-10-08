import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { InspirationPlaceholder } from '../InspirationPlaceholder'

describe('InspirationPlaceholder', () => {
  it('renders a local image when the catalog supplies one', () => {
    render(
      <InspirationPlaceholder
        type="image"
        title="Jungle gateway"
        alt="A jungle gateway"
        previewSrc="/inspiration/images/jungle-gateway.webp"
        width={1200}
        height={900}
      />,
    )

    expect(screen.getByRole('img', { name: 'A jungle gateway' })).toHaveAttribute(
      'src',
      '/inspiration/images/jungle-gateway.webp',
    )
  })

  it('renders a muted looping video with its local poster', () => {
    const { container } = render(
      <InspirationPlaceholder
        type="video"
        title="Ocean current"
        alt="A turtle swimming through a reef"
        previewSrc="/inspiration/videos/ocean-current.mp4"
        posterSrc="/inspiration/posters/ocean-current.webp"
        width={1280}
        height={720}
      />,
    )

    const video = container.querySelector('video')
    expect(video).toHaveAttribute('src', '/inspiration/videos/ocean-current.mp4')
    expect(video).toHaveAttribute('poster', '/inspiration/posters/ocean-current.webp')
    expect(video).toHaveAttribute('loop')
    expect(video).toHaveAttribute('playsinline')
    expect(video).toHaveProperty('muted', true)
    expect(video?.className).toContain('bg-black')
    expect(container.firstChild).toHaveClass('bg-black')
  })
})
